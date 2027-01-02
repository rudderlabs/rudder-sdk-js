import type { IStore, IStoreManager } from '@rudderstack/analytics-js-common/types/Store';
import type { StorageType } from '@rudderstack/analytics-js-common/types/Storage';
import type { Nullable } from '@rudderstack/analytics-js-common/types/Nullable';
import type { ILogger } from '@rudderstack/analytics-js-common/types/Logger';
import type { BatchOpts, QueueOpts } from '@rudderstack/analytics-js-common/types/LoadOptions';
import type {
  IQueue,
  QueueItem,
  QueueItemData,
  QueueBatchItemsSizeCalculatorCallback,
  QueueProcessCallback,
  QueueItemType,
  QueueItemProcessResponse,
} from '../../types/plugins';
import { Schedule, ScheduleModes } from './Schedule';
import {
  RETRY_QUEUE_ENTRY_REMOVE_ERROR,
  RETRY_QUEUE_NAME_COLLISION_ERROR,
  RETRY_QUEUE_PROCESS_ERROR,
} from './logMessages';
import type { QueueTimeouts, QueueBackoff, InProgressQueueItem } from './types';
import {
  DEFAULT_MAX_ITEMS,
  DEFAULT_MAX_RETRY_ATTEMPTS,
  DEFAULT_MAX_BATCH_SIZE_BYTES,
  DEFAULT_MAX_BATCH_ITEMS,
  DEFAULT_MIN_RETRY_DELAY_MS,
  DEFAULT_MAX_RETRY_DELAY_MS,
  DEFAULT_BACKOFF_FACTOR,
  DEFAULT_BACKOFF_JITTER,
  DEFAULT_ACK_TIMER_MS,
  DEFAULT_RECLAIM_TIMER_MS,
  DEFAULT_RECLAIM_TIMEOUT_MS,
  DEFAULT_RECLAIM_WAIT_MS,
  RESTORE_WAIT_MS,
  DEFAULT_BATCH_FLUSH_INTERVAL_MS,
  MIN_TIMER_SCALE_FACTOR,
  MAX_TIMER_SCALE_FACTOR,
  SINGLE_QUEUE_ITEM_TYPE,
  BATCH_QUEUE_ITEM_TYPE,
} from './constants';
import {
  generateUUID,
  isDefined,
  isFunction,
  isNullOrUndefined,
  isObjectLiteralAndNotNull,
  LOCAL_STORAGE,
  onPageLeave,
  QueueStatuses,
} from '../../shared-chunks/common';
import { DEFAULT_RETRY_REASON } from '../constants';

const sortByTime = (a: QueueItem, b: QueueItem) => a.time - b.time;

// A batch must only contain items with the same identifier, attempt number and retry reason
const groupForBatching = (items: QueueItem[]): QueueItem[][] => {
  const groups = new Map<string, QueueItem[]>();
  items.forEach(queueItem => {
    const { identifier, attemptNumber, retryReason } = queueItem;
    const key = JSON.stringify([identifier, attemptNumber, retryReason]);
    const group = groups.get(key) ?? [];
    group.push(queueItem);
    groups.set(key, group);
  });
  return Array.from(groups.values());
};

// 'server-0' means that there was no response
const isAnsweredByServer = (retryReason?: string) => /^server-[1-9]/.test(retryReason as string);

// Whether the last attempt was one that a takeover made before the item was due
const wasEarly = ({ lastAttemptedAt, dueTime }: Pick<QueueItem, 'lastAttemptedAt' | 'dueTime'>) =>
  (lastAttemptedAt as number) < (dueTime as number);

const RETRY_QUEUE = 'RetryQueue';

// Ids of the queues currently running on this page, keyed by queue name.
// findOtherQueues matches donor queues on the name alone, so two running queues
// sharing one will reclaim each other's items.
const runningQueueIdsByName = new Map<string, Set<string>>();

class RetryQueue implements IQueue<QueueItemData> {
  name: string;
  id: string;
  processQueueCb: QueueProcessCallback<QueueItemData>;
  store!: IStore;
  handoverKey: string;
  storeManager: IStoreManager;
  maxItems: number;
  timeouts: QueueTimeouts;
  scheduleTimeoutActive: boolean;
  maxAttempts: number;
  backoff: QueueBackoff;
  schedule: Schedule;
  processId: string;
  sequentialDelivery: boolean;
  logger?: ILogger;
  batch: BatchOpts;
  flushBatchTaskId?: string;
  batchingInProgress?: boolean;
  batchSizeCalcCb?: QueueBatchItemsSizeCalculatorCallback<QueueItemData>;
  isPageAccessible: boolean;

  /**
   * Constructs a RetryQueue backed by localStorage
   *
   * @param {String} name The name of the queue. Will be used to find abandoned queues and retry their items
   * @param {QueueOpts} [options] Optional argument to override `sequentialDelivery`, `maxItems`, `maxAttempts`, `minRetryDelay`, `maxRetryDelay`, `backoffFactor` and `backoffJitter`.
   * @param {QueueProcessCallback} queueProcessCb The function to call in order to process an item added to the queue
   * @param {IStoreManager} storeManager The store manager instance to use
   * @param {StorageType} [storageType] The storage type to use. Defaults to LOCAL_STORAGE
   * @param {ILogger} [logger] The logger to use
   * @param {QueueBatchItemsSizeCalculatorCallback} [queueBatchItemsSizeCalculatorCb] The callback to use to calculate the size of items in the batch queue
   */
  constructor(
    name: string,
    options: QueueOpts,
    queueProcessCb: QueueProcessCallback,
    storeManager: IStoreManager,
    storageType: StorageType = LOCAL_STORAGE,
    logger?: ILogger,
    queueBatchItemsSizeCalculatorCb?: QueueBatchItemsSizeCalculatorCallback,
  ) {
    this.storeManager = storeManager;
    this.logger = logger;
    this.name = name;
    this.id = generateUUID();
    this.handoverKey = `${name}.handover`;

    this.processQueueCb = queueProcessCb;
    this.batchSizeCalcCb = queueBatchItemsSizeCalculatorCb;

    this.maxItems = options.maxItems || DEFAULT_MAX_ITEMS;
    this.maxAttempts = options.maxAttempts ?? DEFAULT_MAX_RETRY_ATTEMPTS;
    this.sequentialDelivery = options.sequentialDelivery === true;

    this.batch = { enabled: false };
    this.configureBatchMode(options);

    // `??` keeps an explicit 0 but also keeps NaN, which would make every delay NaN
    const jitter = options.backoffJitter ?? DEFAULT_BACKOFF_JITTER;
    this.backoff = {
      minRetryDelay: options.minRetryDelay || DEFAULT_MIN_RETRY_DELAY_MS,
      maxRetryDelay: options.maxRetryDelay || DEFAULT_MAX_RETRY_DELAY_MS,
      factor: options.backoffFactor || DEFAULT_BACKOFF_FACTOR,
      // Clamp so delays stay positive and within maxRetryDelay
      jitter: Number.isNaN(jitter) ? DEFAULT_BACKOFF_JITTER : Math.min(Math.max(jitter, 0), 1),
    };

    // Limit the timer scale factor to the minimum value
    let timerScaleFactor = Math.max(
      options.timerScaleFactor ?? MIN_TIMER_SCALE_FACTOR,
      MIN_TIMER_SCALE_FACTOR,
    );

    // Limit the timer scale factor to the maximum value
    timerScaleFactor = Math.min(timerScaleFactor, MAX_TIMER_SCALE_FACTOR);

    // painstakingly tuned. that's why they're not "easily" configurable
    this.timeouts = {
      ackTimer: Math.round(timerScaleFactor * DEFAULT_ACK_TIMER_MS),
      reclaimTimer: Math.round(timerScaleFactor * DEFAULT_RECLAIM_TIMER_MS),
      reclaimTimeout: Math.round(timerScaleFactor * DEFAULT_RECLAIM_TIMEOUT_MS),
      reclaimWait: Math.round(timerScaleFactor * DEFAULT_RECLAIM_WAIT_MS),
    };

    this.schedule = new Schedule();
    this.processId = '0';

    this.setUpStore(storageType);

    // bind recurring tasks for ease of use
    this.ack = this.ack.bind(this);
    this.checkReclaim = this.checkReclaim.bind(this);
    this.processHead = this.processHead.bind(this);
    this.flushBatch = this.flushBatch.bind(this);

    this.isPageAccessible = true;

    // Flush the queue on page leave
    this.flushBatchOnPageLeave();

    if (storageType === LOCAL_STORAGE) {
      this.handOverOnPageLeave();
    }

    this.scheduleTimeoutActive = false;
  }

  /**
   * Sets up our empty queues
   */
  private setUpStore(type: StorageType) {
    this.store = this.storeManager.setStore({
      id: this.id,
      name: this.name,
      validKeys: QueueStatuses,
      type,
      errorHandler: this.storeManager.errorHandler,
      logger: this.storeManager.logger,
    });
    this.setDefaultQueueEntries();
  }

  private setDefaultQueueEntries() {
    this.setStorageEntry(QueueStatuses.IN_PROGRESS, {});
    this.setStorageEntry(QueueStatuses.QUEUE, []);
    this.setStorageEntry(QueueStatuses.BATCH_QUEUE, []);
  }

  configureBatchMode(options: QueueOpts) {
    this.batchingInProgress = false;

    if (!isObjectLiteralAndNotNull(options.batch)) {
      return;
    }

    const batchOptions = options.batch as BatchOpts;

    this.batch.enabled = batchOptions.enabled === true;
    if (this.batch.enabled) {
      // Set upper cap on the batch payload size
      this.batch.maxSize = Math.min(
        batchOptions.maxSize ?? DEFAULT_MAX_BATCH_SIZE_BYTES,
        DEFAULT_MAX_BATCH_SIZE_BYTES,
      );
      this.batch.maxItems = batchOptions.maxItems ?? DEFAULT_MAX_BATCH_ITEMS;
      this.batch.flushInterval = batchOptions.flushInterval ?? DEFAULT_BATCH_FLUSH_INTERVAL_MS;
    }
  }

  flushBatchOnPageLeave() {
    if (this.batch.enabled) {
      onPageLeave(this.flushBatch);
    }
  }

  /**
   * Leaves the id of this queue in sessionStorage, for the next page of the same browser tab.
   */
  private handOverOnPageLeave() {
    const win = globalThis as typeof window;
    let handedOver = false;

    onPageLeave(isAccessible => {
      if (isAccessible) {
        // Only hidden, or out of focus
        return;
      }

      try {
        // Nothing to hand over if the queue is not running, or is in memory because the storage was full
        handedOver = this.scheduleTimeoutActive && this.isInLocalStorage();
        if (handedOver) {
          // A tab that checked on this queue before must not hold up the next page
          this.store.remove(QueueStatuses.RECLAIM_END);
          win.sessionStorage.setItem(this.handoverKey, this.id);
        }
      } catch {
        // The next page takes over the queue after the usual wait
        handedOver = false;
      }
    });

    // When the browser restores this page from memory, another page may have taken the queue.
    // So, carry on with a new one, and take over what is left like any next page does
    const startAnew = () => {
      if (handedOver) {
        handedOver = false;
        this.isPageAccessible = true;
        this.stop();
        this.id = generateUUID();
        this.setUpStore(LOCAL_STORAGE);
        // Other pages find the events that are tracked before the start only with this
        this.setStorageEntry(QueueStatuses.ACK, this.schedule.now());
        // Chromium shows what the page in between has saved some milliseconds later, and its events go first
        win.setTimeout(() => this.start(), RESTORE_WAIT_MS);
      }
    };
    // Capture both events, to be ahead of the site's listeners that track events.
    // Chromium ignores that for `pageshow`, but fires `visibilitychange` first. Safari can still report the page as hidden then
    win.addEventListener('pageshow', startAnew, true);
    win.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'visible') {
          startAnew();
        }
      },
      true,
    );
  }

  /**
   * Returns whether this queue is in localStorage, and not elsewhere because the storage was full
   */
  private isInLocalStorage(): boolean {
    const ackKey = this.store.createValidKey(QueueStatuses.ACK) as string;
    return !isNullOrUndefined((globalThis as typeof window).localStorage.getItem(ackKey));
  }

  /**
   * Takes over the queue of the previous page of the same browser tab at once
   */
  private takeHandedOverQueue() {
    let id;
    try {
      const { sessionStorage } = globalThis as typeof window;
      // Firefox shows the next page what is saved on 'pagehide' only if the page has used sessionStorage before
      const savedId = sessionStorage.getItem(this.handoverKey);
      sessionStorage.removeItem(this.handoverKey);
      // Elsewhere, later pages would not find the events
      id = this.isInLocalStorage() && savedId;
    } catch {
      // Other pages take over the queue after the usual wait
    }

    const store = id && this.getOtherStore(id);
    if (
      store &&
      // Without these, another tab has taken the queue. Older SDK versions clear `queue` before `ack`
      !isNullOrUndefined(store.get(QueueStatuses.ACK)) &&
      !isNullOrUndefined(store.get(QueueStatuses.QUEUE)) &&
      // Another tab is about to take it, or an older SDK version just did
      isNullOrUndefined(store.get(QueueStatuses.RECLAIM_END))
    ) {
      this.reclaim(store, true);
    }
  }

  getStorageEntry(
    name: string,
  ): Nullable<QueueItem<QueueItemData>[] | Record<string, any> | number> {
    return this.store.get(name);
  }

  // TODO: fix the type of different queues to be the same if possible
  setStorageEntry(
    name: string,
    value?: Nullable<QueueItem<QueueItemData>[] | Record<string, any>> | number,
  ) {
    if (isNullOrUndefined(value)) {
      this.store.remove(name);
    } else {
      this.store.set(name, value);
    }
  }

  /**
   * Stops processing the queue
   */
  stop() {
    this.schedule.cancelAll();
    this.scheduleTimeoutActive = false;

    const runningQueueIds = runningQueueIdsByName.get(this.name);
    runningQueueIds?.delete(this.id);
    if (runningQueueIds?.size === 0) {
      runningQueueIdsByName.delete(this.name);
    }
  }

  /**
   * Starts processing the queue
   */
  start() {
    if (this.scheduleTimeoutActive) {
      this.stop();
    }

    const runningQueueIds = runningQueueIdsByName.get(this.name) ?? new Set<string>();
    if (runningQueueIds.size > 0 && !runningQueueIds.has(this.id)) {
      this.logger?.error(RETRY_QUEUE_NAME_COLLISION_ERROR(RETRY_QUEUE, this.name));
    }

    runningQueueIds.add(this.id);
    runningQueueIdsByName.set(this.name, runningQueueIds);

    this.scheduleTimeoutActive = true;
    this.scheduleFlushBatch();
    this.ack();
    this.takeHandedOverQueue();
    this.checkReclaim();
    this.processHead();
  }

  /**
   * Configures the timeout handler for flushing the batch queue
   */
  scheduleFlushBatch() {
    if (this.batch.enabled && this.batch?.flushInterval) {
      if (this.flushBatchTaskId) {
        this.schedule.cancel(this.flushBatchTaskId);
      }

      this.flushBatchTaskId = this.schedule.run(
        this.flushBatch,
        this.batch.flushInterval,
        ScheduleModes.ASAP,
      );
    }
  }

  /**
   * Flushes the batch queue
   */
  flushBatch(isAccessible = true) {
    if (!this.batchingInProgress) {
      this.isPageAccessible = isAccessible;
      this.batchingInProgress = true;
      let batchQueue =
        (this.getStorageEntry(QueueStatuses.BATCH_QUEUE) as Nullable<QueueItem[]>) ?? [];
      if (batchQueue.length > 0) {
        batchQueue = batchQueue.slice(-batchQueue.length);

        const batchEntries = this.genBatchEntries(batchQueue);

        this.setStorageEntry(QueueStatuses.BATCH_QUEUE, []);

        this.pushToMainQueue(batchEntries);
      }
      this.batchingInProgress = false;

      // Re-schedule the flush task
      this.scheduleFlushBatch();
    }
  }

  /**
   * Decides whether to retry. Overridable.
   *
   * @param {Object} item The item being processed
   * @param {Number} attemptNumber The attemptNumber (1 for first retry)
   * @return {Boolean} Whether to requeue the message
   */
  shouldRetry(item: QueueItemData, attemptNumber: number): boolean {
    return attemptNumber <= this.maxAttempts;
  }

  /**
   * Calculates the delay (in ms) for a retry attempt
   *
   * @param {Number} attemptNumber The attemptNumber (1 for first retry)
   * @return {Number} The delay in milliseconds to wait before attempting a retry
   */
  getDelay(attemptNumber: number): number {
    // Cap leaves headroom for +jitter so the jittered delay never exceeds maxRetryDelay
    const cap = Math.floor(this.backoff.maxRetryDelay / (1 + this.backoff.jitter));
    let ms = Math.min(
      // First retry waits the base delay
      Number(
        (this.backoff.minRetryDelay * this.backoff.factor ** (attemptNumber - 1)).toPrecision(1),
      ),
      cap,
    );

    if (this.backoff.jitter) {
      const rand = Math.random();
      const deviation = Math.floor(rand * this.backoff.jitter * ms);

      if (Math.floor(rand * 10) < 5) {
        ms -= deviation;
      } else {
        ms += deviation;
      }
    }

    return Math.min(ms, this.backoff.maxRetryDelay);
  }

  enqueue(entry: QueueItem<QueueItemData>) {
    let curEntries: QueueItem<QueueItemData>[];
    if (this.batch.enabled && entry.type === SINGLE_QUEUE_ITEM_TYPE) {
      curEntries = this.handleNewItemForBatch(entry);
    } else {
      curEntries = [entry];
    }

    // when batching is enabled, `curEntries` could be empty if the batch criteria is not met
    // With sequential delivery, the new item can still take the place of an older one
    if (curEntries.length > 0 || this.sequentialDelivery) {
      this.pushToMainQueue(curEntries);
    }
  }

  /**
   * Handles a new item added to the retry queue when batching is enabled
   * @param entry New item added to the retry queue
   * @returns Batch entries, one for each group of items. Empty if the batch criteria is not met
   */
  handleNewItemForBatch(entry: QueueItem<QueueItemData>) {
    const curEntries: QueueItem<QueueItemData>[] = [];
    let batchQueue =
      (this.getStorageEntry(QueueStatuses.BATCH_QUEUE) as Nullable<QueueItem[]>) ?? [];

    if (!this.batchingInProgress) {
      this.batchingInProgress = true;
      batchQueue = batchQueue.slice(-batchQueue.length);
      batchQueue.push(entry);

      const batchDispatchInfo = this.getBatchDispatchInfo(batchQueue);
      // if batch criteria is met, queue the batch events to the main queue and clear batch queue
      if (batchDispatchInfo.criteriaMet || batchDispatchInfo.criteriaExceeded) {
        const batches: QueueItem[][] = [];
        if (batchDispatchInfo.criteriaExceeded) {
          batches.push(batchQueue.slice(0, -1));
          batchQueue = [entry];
        }

        // After a split, the last item waits for more items unless it's over the size limit on its own
        if (batchDispatchInfo.criteriaMet || this.getBatchDispatchInfo(batchQueue).criteriaMet) {
          batches.push(batchQueue);
          batchQueue = [];
        }

        batches.forEach(batchItems => {
          curEntries.push(...this.genBatchEntries(batchItems));
        });

        // re-attach the timeout handler
        this.scheduleFlushBatch();
      }
      this.batchingInProgress = false;
    } else {
      batchQueue.push(entry);
    }

    // update the batch queue
    this.setStorageEntry(QueueStatuses.BATCH_QUEUE, batchQueue);
    return curEntries;
  }

  /**
   * Saves the queue in the given order, and processes it. For sequential delivery.
   * Drops the oldest waiting events over `maxItems`, including those inside batches.
   */
  private saveInOrder(queue: QueueItem[]) {
    const batchQueue = (this.getStorageEntry(QueueStatuses.BATCH_QUEUE) ?? []) as QueueItem[];
    const getSize = ({ item }: QueueItem) => (Array.isArray(item) ? item.length : 1);
    let excess =
      queue.reduce((total, entry) => total + getSize(entry), batchQueue.length) - this.maxItems;

    while (excess > 0 && queue.length > 0) {
      const oldest = queue[0] as QueueItem;
      const size = getSize(oldest);
      if (size > excess) {
        oldest.item = (oldest.item as QueueItemData[]).slice(excess);
      } else {
        queue.shift();
      }
      excess -= size;
    }

    if (excess > 0) {
      this.setStorageEntry(QueueStatuses.BATCH_QUEUE, batchQueue.slice(excess));
    }
    this.setStorageEntry(QueueStatuses.QUEUE, queue);

    if (this.scheduleTimeoutActive) {
      this.processHead();
    }
  }

  pushToMainQueue(curEntries: QueueItem<QueueItemData>[]) {
    let queue =
      (this.getStorageEntry(QueueStatuses.QUEUE) as Nullable<QueueItem<QueueItemData>[]>) ?? [];

    queue.push(...curEntries);

    if (this.sequentialDelivery) {
      this.saveInOrder(queue);
      return;
    }

    queue = queue.sort(sortByTime);

    let excess = queue.length - this.maxItems;
    if (excess > 0) {
      const now = this.schedule.now();
      let freeSlots = this.scheduleTimeoutActive
        ? this.maxItems - Object.keys(this.getStorageEntry(QueueStatuses.IN_PROGRESS) ?? {}).length
        : 0;
      queue = queue.filter(entry => {
        // The due entries come first. Those that get a free slot below need no place in the queue
        if (freeSlots > 0 && entry.time <= now) {
          freeSlots -= 1;
          excess -= 1;
          return true;
        }
        // Drop the oldest entries, but never the new ones
        if (excess > 0 && !curEntries.includes(entry)) {
          excess -= 1;
          return false;
        }
        return true;
      });
    }

    this.setStorageEntry(QueueStatuses.QUEUE, queue);

    if (this.scheduleTimeoutActive) {
      this.processHead();
    }
  }

  /**
   * Adds an item to the queue
   *
   * @param {Object} itemData The item to process
   * @param {String} [identifier] Items with different identifiers are not batched together
   */
  addItem(itemData: QueueItemData, identifier?: string) {
    this.enqueue({ ...this.genQueueItem(itemData), identifier });
  }

  /**
   * Generates a queue item
   * @param itemData Queue item data
   * @returns Queue item
   */
  genQueueItem(
    itemData: QueueItemData,
    type: QueueItemType = SINGLE_QUEUE_ITEM_TYPE,
    reclaimed?: boolean,
  ): QueueItem<QueueItemData> {
    return {
      item: itemData,
      attemptNumber: 0,
      time: this.schedule.now(),
      id: generateUUID(),
      type,
      ...(isDefined(reclaimed) ? { reclaimed } : {}),
    };
  }

  /**
   * Generates the batch entries for the items, one for each group of items that can share a batch
   * @param items Items to batch
   * @returns Batch entries
   */
  genBatchEntries(items: QueueItem[]): QueueItem<QueueItemData>[] {
    return groupForBatching(items).map(group => {
      // Failed items carry on with their attempts and keep their retry delay. The first item is the oldest
      const { attemptNumber, firstAttemptedAt, lastAttemptedAt, retryReason, dueTime } =
        group[0] as QueueItem;
      const batchEntry = {
        ...this.genQueueItem(
          group.map(queueItem => queueItem.item),
          BATCH_QUEUE_ITEM_TYPE,
          group.every(queueItem => queueItem.reclaimed) || undefined,
        ),
        attemptNumber,
        firstAttemptedAt,
        lastAttemptedAt,
        retryReason,
        dueTime,
      };
      if (attemptNumber > 0) {
        batchEntry.time = Math.max(...group.map(queueItem => queueItem.time));
      }
      return batchEntry;
    });
  }

  /**
   * Adds an item to the retry queue
   *
   * @param {Object} qItem The item to process
   */
  requeue(qItem: QueueItem<QueueItemData>) {
    const {
      attemptNumber,
      item,
      type,
      id,
      firstAttemptedAt,
      lastAttemptedAt,
      reclaimed,
      retryReason,
      identifier,
      originalTime,
      dueTime,
    } = qItem;
    const isUncounted = !isAnsweredByServer(retryReason) && wasEarly(qItem);
    // Increment the attempt number as we're about to retry
    const attemptNumberToUse = isUncounted ? attemptNumber : attemptNumber + 1;
    if (this.shouldRetry(item, attemptNumberToUse)) {
      let time = isUncounted
        ? (dueTime as number)
        : this.schedule.now() + this.getDelay(attemptNumberToUse);
      // An early attempt that got no response must not push back the retry it replaced
      if (isDefined(originalTime) && !isAnsweredByServer(retryReason)) {
        time = Math.min(time, originalTime as number);
      }

      const entry = {
        item,
        attemptNumber: attemptNumberToUse,
        time,
        id: id ?? generateUUID(),
        type,
        firstAttemptedAt,
        lastAttemptedAt,
        reclaimed,
        retryReason,
        identifier,
      };
      if (this.sequentialDelivery) {
        // It goes again before anything else, as it is
        this.saveInOrder([
          entry,
          ...((this.getStorageEntry(QueueStatuses.QUEUE) ?? []) as QueueItem[]),
        ]);
      } else {
        this.enqueue(entry);
      }
    } else {
      // Discard item
    }
  }

  /**
   * Returns the information about whether the batch criteria is met or exceeded
   * @param batchItems Prospective batch items
   * @returns Batch dispatch info
   */
  getBatchDispatchInfo(batchItems: QueueItem[]) {
    let lengthCriteriaMet = false;
    let lengthCriteriaExceeded = false;
    const configuredBatchMaxItems = this.batch?.maxItems as number;
    if (isDefined(configuredBatchMaxItems)) {
      lengthCriteriaMet = batchItems.length === configuredBatchMaxItems;
      lengthCriteriaExceeded = batchItems.length > configuredBatchMaxItems;
    }

    if (lengthCriteriaExceeded) {
      return {
        criteriaMet: false,
        criteriaExceeded: true,
      };
    }

    let sizeCriteriaMet = false;
    let sizeCriteriaExceeded = false;
    const configuredBatchMaxSize = this.batch?.maxSize as number;
    if (isDefined(configuredBatchMaxSize) && isDefined(this.batchSizeCalcCb)) {
      // Each group is sent separately, so the largest one counts
      const curBatchSize = Math.max(
        ...groupForBatching(batchItems).map(group =>
          (this.batchSizeCalcCb as QueueBatchItemsSizeCalculatorCallback)(
            group.map(queueItem => queueItem.item),
          ),
        ),
      );

      sizeCriteriaMet = curBatchSize === configuredBatchMaxSize;
      sizeCriteriaExceeded = curBatchSize > configuredBatchMaxSize;
    }

    // An event that is over the size limit on its own can't be split, so it's sent at once
    const canSplit = sizeCriteriaExceeded && batchItems.length > 1;

    return {
      criteriaMet: !canSplit && (lengthCriteriaMet || sizeCriteriaMet || sizeCriteriaExceeded),
      criteriaExceeded: canSplit,
    };
  }

  private getMaxInProgress() {
    return this.sequentialDelivery ? 1 : this.maxItems;
  }

  processHead() {
    // cancel the scheduled task if it exists
    this.schedule.cancel(this.processId);

    // Pop the head off the queue
    const queue =
      (this.getStorageEntry(QueueStatuses.QUEUE) as Nullable<QueueItem<QueueItemData>[]>) ?? [];
    const now = this.schedule.now();
    const toRun: InProgressQueueItem[] = [];
    const queueId = this.id;

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const processItemCallback =
      (el: QueueItem, id: string) => (err?: Error, res?: QueueItemProcessResponse) => {
        const inProgress =
          (this.getStorageEntry(QueueStatuses.IN_PROGRESS) as Nullable<Record<string, any>>) ?? {};
        const inProgressItem = inProgress[id];

        const firstAttemptedAt = inProgressItem?.firstAttemptedAt;
        const lastAttemptedAt = inProgressItem?.lastAttemptedAt;

        delete inProgress[id];

        this.setStorageEntry(QueueStatuses.IN_PROGRESS, inProgress);

        // An entry may be waiting for the slot that just got free
        this.scheduleProcessHead();

        // If this page has a new queue since then, the item was left in the old one
        if (err && queueId === this.id) {
          this.requeue({
            ...el,
            firstAttemptedAt,
            lastAttemptedAt,
            retryReason: res?.retryReason ?? DEFAULT_RETRY_REASON,
          });
        }
      };

    const enqueueItem = (el: QueueItem, id: string) => {
      toRun.push({
        id,
        item: el.item,
        done: processItemCallback(el, id),
        attemptNumber: el.attemptNumber,
        retryReason: el.retryReason,
      });
    };

    const inProgress =
      (this.getStorageEntry(QueueStatuses.IN_PROGRESS) as Nullable<Record<string, any>>) ?? {};
    let inProgressSize = Object.keys(inProgress).length;
    const maxInProgress = this.getMaxInProgress();

    // eslint-disable-next-line no-plusplus
    while (
      queue.length > 0 &&
      (queue[0] as QueueItem).time <= now &&
      inProgressSize++ < maxInProgress
    ) {
      const el = queue.shift();
      if (el) {
        const id = generateUUID();

        // Save this to the in progress map
        inProgress[id] = {
          item: el.item,
          attemptNumber: el.attemptNumber,
          time: this.schedule.now(),
          type: el.type,
          firstAttemptedAt: el.firstAttemptedAt,
          lastAttemptedAt: el.lastAttemptedAt,
          reclaimed: el.reclaimed,
          identifier: el.identifier,
          dueTime: el.dueTime,
        };

        enqueueItem(el, id);
      }
    }

    this.setStorageEntry(QueueStatuses.QUEUE, queue);
    this.setStorageEntry(QueueStatuses.IN_PROGRESS, inProgress);

    toRun.forEach(el => {
      // TODO: handle processQueueCb timeout
      try {
        const now = this.schedule.now();

        const inProgress =
          (this.getStorageEntry(QueueStatuses.IN_PROGRESS) as Nullable<Record<string, any>>) ?? {};
        const inProgressItem = inProgress[el.id];
        let firstAttemptedAt = now;
        let lastAttemptedAt = now;
        let reclaimed = false;

        if (inProgressItem) {
          firstAttemptedAt = inProgressItem.firstAttemptedAt ?? firstAttemptedAt;
          lastAttemptedAt = inProgressItem.lastAttemptedAt ?? lastAttemptedAt;

          // Indicates if the item has been reclaimed from local storage
          reclaimed = inProgressItem.reclaimed ?? reclaimed;

          // Update the first attempted at timestamp for the in progress item
          inProgressItem.firstAttemptedAt = firstAttemptedAt;
          // Update the last attempted at to current timestamp for the in progress item
          inProgressItem.lastAttemptedAt = now;

          inProgress[el.id] = inProgressItem;
          this.setStorageEntry(QueueStatuses.IN_PROGRESS, inProgress);
        }

        // A decimal integer representing the milliseconds since the first attempt
        const timeSinceFirstAttempt = now - firstAttemptedAt;

        // A decimal integer representing the milliseconds since the last attempt
        const timeSinceLastAttempt = now - lastAttemptedAt;

        const willBeRetried = this.shouldRetry(el.item, el.attemptNumber + 1);
        this.processQueueCb(el.item, el.done, {
          retryAttemptNumber: el.attemptNumber,
          maxRetryAttempts: this.maxAttempts,
          willBeRetried,
          timeSinceFirstAttempt,
          timeSinceLastAttempt,
          reclaimed,
          isPageAccessible: this.isPageAccessible,
          retryReason: el.retryReason ?? DEFAULT_RETRY_REASON,
        });
      } catch (err) {
        let errMsg = '';
        if (el.attemptNumber < this.maxAttempts) {
          errMsg = 'The item will be requeued.';
          if (el.attemptNumber > 0) {
            errMsg = `${errMsg} Retry attempt ${el.attemptNumber} of ${this.maxAttempts}.`;
          }

          // requeue the item to be retried
          el.done(err);
        } else {
          errMsg = `Retries exhausted (${this.maxAttempts}). The item will be dropped.`;

          // drop the event as we're unable to process it
          // after the max attempts are exhausted
          el.done();
        }

        this.logger?.error(RETRY_QUEUE_PROCESS_ERROR(RETRY_QUEUE, errMsg), err);
      }
    });

    this.scheduleProcessHead();
  }

  /**
   * Schedules the next run for when the first entry is due.
   * While every slot is taken, nothing is scheduled: the next request to finish does it.
   */
  scheduleProcessHead() {
    this.schedule.cancel(this.processId);

    const queue = (this.getStorageEntry(QueueStatuses.QUEUE) ?? []) as QueueItem[];
    const inProgress = this.getStorageEntry(QueueStatuses.IN_PROGRESS) ?? {};

    if (
      this.scheduleTimeoutActive &&
      queue.length > 0 &&
      Object.keys(inProgress).length < this.getMaxInProgress()
    ) {
      this.processId = this.schedule.run(
        this.processHead,
        (queue[0] as QueueItem).time - this.schedule.now(),
        ScheduleModes.ASAP,
      );
    }
  }

  /**
   * Makes the waiting entries whose last attempt got no response due now, and processes the queue.
   * Entries the server answered (e.g., 429 or 5xx) and those beyond the free slots keep their delay.
   * Does nothing if the queue is not started.
   */
  retryNow() {
    if (this.scheduleTimeoutActive) {
      const queue = (this.getStorageEntry(QueueStatuses.QUEUE) ?? []) as QueueItem[];
      const now = this.schedule.now();
      // Only bring forward the entries that can be sent now
      let freeSlots =
        this.getMaxInProgress() -
        Object.keys(this.getStorageEntry(QueueStatuses.IN_PROGRESS) ?? {}).length;
      // With sequential delivery, the others have to wait for the first one
      (this.sequentialDelivery ? queue.slice(0, 1) : queue).forEach(entry => {
        // The queue is sorted by time, so the entries that are already due take the slots first
        if (freeSlots > 0 && (entry.time <= now || !isAnsweredByServer(entry.retryReason))) {
          if (entry.time > now) {
            entry.originalTime = entry.time;
            entry.time = now;
          }
          freeSlots -= 1;
        }
      });
      if (!this.sequentialDelivery) {
        queue.sort(sortByTime);
      }
      this.setStorageEntry(QueueStatuses.QUEUE, queue);
      this.processHead();
    }
  }

  // Ack continuously to prevent other tabs from claiming our queue
  ack() {
    this.setStorageEntry(QueueStatuses.ACK, this.schedule.now());

    this.schedule.run(this.ack, this.timeouts.ackTimer, ScheduleModes.ASAP);
  }

  /**
   * Decides when to retry an item of another queue.
   * If the server answered the last attempt (e.g., 429 or 5xx), it waits for the rest of its delay.
   * Otherwise, it's retried at once. That attempt counts only if the item is already due.
   *
   * @param {Object} el The item
   * @param {Boolean} isCutOff Whether the other queue went away before its request finished
   * @param {Number} dueNow The time to give to the items that are retried at once
   */
  private getRetryOnTakeover(el: QueueItem, isCutOff: boolean, dueNow = this.schedule.now()) {
    const now = this.schedule.now();
    const isCounted = isCutOff && !wasEarly(el);
    const attemptNumber = isCounted ? el.attemptNumber + 1 : el.attemptNumber;
    const delay = this.getDelay(attemptNumber);
    const plannedTime = isCounted
      ? (el.lastAttemptedAt as number) + delay
      : (el.dueTime ?? el.originalTime ?? el.time);
    // If the last attempt is not in the past, the clock was moved back. So, wait for one delay at most
    const dueTime =
      (el.lastAttemptedAt as number) <= now ? plannedTime : Math.min(plannedTime, now + delay);

    // An item without `lastAttemptedAt` is due too
    if (attemptNumber === 0 || !(dueTime > now)) {
      return { attemptNumber, time: dueNow };
    }

    return !isCutOff && isAnsweredByServer(el.retryReason)
      ? { attemptNumber, time: dueTime }
      : { attemptNumber, time: dueNow, dueTime };
  }

  /**
   * Take over the items of another queue.
   *
   * Reads through the handle `findOtherQueues` discovered rather than building a
   * fresh one: a quota error during the handshake swaps that handle to the
   * in-memory engine, and a new localStorage store would find nothing.
   *
   * @param {IStore} other The store of the other queue
   * @param {Boolean} goesFirst Whether its items go before the ones already in our queue
   */
  reclaim(other: IStore, goesFirst = false) {
    const our = {
      queue: (this.getStorageEntry(QueueStatuses.QUEUE) ?? []) as QueueItem[],
    };
    const claimed: QueueItem[] = [];
    // The queue is sorted by time, so to go first the items must not be due after ours
    const time = Math.min(
      this.schedule.now(),
      ...(goesFirst ? our.queue.map(queueItem => queueItem.time) : []),
    );
    const their = {
      inProgress: other.get(QueueStatuses.IN_PROGRESS) ?? {},
      batchQueue: other.get(QueueStatuses.BATCH_QUEUE) ?? [],
      queue: (other.get(QueueStatuses.QUEUE) ?? []) as QueueItem[],
    };
    // Clear their queue in the same task that reads it, so that no other page can take it too.
    // Do it before the save below, as a full storage has no space for a second copy
    this.clearQueueEntries(other);

    const trackMessageIds: string[] = [];

    const addConcatQueue = (queue: QueueItem[] | Record<string, any> | null, isCutOff = false) => {
      const concatIterator = (el: QueueItem | Record<string, any>) => {
        const id = el.id ?? generateUUID();

        if (trackMessageIds.includes(id)) {
          // duplicated event
        } else if (isCutOff && !this.shouldRetry(el.item, el.attemptNumber)) {
          // It was the last attempt
        } else {
          // Hack to determine the item type by the contents of the entry
          // After some point, we can remove this hack as most of the stale data will have been processed
          // and the new entries will have the type field set
          const type = Array.isArray(el.item) ? BATCH_QUEUE_ITEM_TYPE : SINGLE_QUEUE_ITEM_TYPE;

          claimed.push({
            item: el.item,
            ...this.getRetryOnTakeover(el as QueueItem, isCutOff, time),
            id,
            type: el.type ?? type,
            firstAttemptedAt: el.firstAttemptedAt,
            lastAttemptedAt: el.lastAttemptedAt,
            retryReason: el.retryReason,
            identifier: el.identifier,
            // Mark the item as reclaimed from local storage
            reclaimed: true,
          });
          trackMessageIds.push(id);
        }
      };

      if (Array.isArray(queue)) {
        queue.forEach(concatIterator);
      } else if (queue) {
        Object.values(queue).forEach(concatIterator);
      }
    };

    // The in-progress items are the oldest, so they go first. As the queue is abandoned,
    // they have all failed
    addConcatQueue(their.inProgress, true);

    addConcatQueue(their.queue);

    // Process batch queue items. The batches they fill are added to our copy of the queue and
    // not enqueued, as the save below would overwrite them
    if (this.batch.enabled && !goesFirst) {
      their.batchQueue.forEach((el: QueueItem) => {
        const id = el.id ?? generateUUID();
        if (trackMessageIds.includes(id)) {
          // duplicated event
        } else {
          const batchEntries = this.handleNewItemForBatch({
            ...el,
            id,
            retryReason: el.retryReason,
            // Mark the item as reclaimed from local storage
            reclaimed: true,
            type: el.type ?? SINGLE_QUEUE_ITEM_TYPE,
            ...this.getRetryOnTakeover(el, false),
          });
          claimed.push(...batchEntries);
          trackMessageIds.push(id);
        }
      });
    } else {
      // if batching is not enabled in the current instance, or our batch must not mix with theirs,
      // add those items to the main queue directly
      addConcatQueue(
        this.batch.enabled ? this.genBatchEntries(their.batchQueue) : their.batchQueue,
      );
    }

    const queue = goesFirst ? [...claimed, ...our.queue] : [...our.queue, ...claimed];
    if (this.sequentialDelivery) {
      this.saveInOrder(queue);
      return;
    }

    this.setStorageEntry(QueueStatuses.QUEUE, queue.sort(sortByTime));

    // process the new items we claimed
    this.processHead();
  }

  clearQueueEntries(other: IStore) {
    Object.values(QueueStatuses).forEach(entry => this.removeStorageEntry(other, entry));
  }

  removeStorageEntry(store: IStore, entry: string, attempt = 1) {
    try {
      store.remove(entry);
    } catch (err) {
      const storageBusyErr = 'NS_ERROR_STORAGE_BUSY';
      const isLocalStorageBusy =
        (err as any).name === storageBusyErr ||
        (err as any).code === storageBusyErr ||
        (err as any).code === 0x80630001;

      if (isLocalStorageBusy && attempt < 2) {
        // Try clearing the same entry again with some delay
        (globalThis as typeof window).setTimeout(
          () => this.removeStorageEntry(store, entry, attempt + 1),
          40,
        );
      } else {
        this.logger?.error(RETRY_QUEUE_ENTRY_REMOVE_ERROR(RETRY_QUEUE, entry, attempt), err);
      }
    }
  }

  /**
   * Returns the store of another queue with the same name
   */
  private getOtherStore(id: string): IStore {
    return this.storeManager.setStore({
      id,
      name: this.name,
      validKeys: QueueStatuses,
      type: LOCAL_STORAGE,
      // This store stands in for another queue's entries. If its storage is
      // full it must keep them where they are: moving them to memory drops
      // the durable copy, and an abandoned handshake then loses them for good.
      noSwapOnQuota: true,
      errorHandler: this.storeManager.errorHandler,
      logger: this.storeManager.logger,
    });
  }

  checkReclaim() {
    // `ackTime` is what we wrote when we started. Any other value means that the owner is alive
    const createReclaimStartTask = (store: IStore, ackTime: number) => () => {
      if (store.get(QueueStatuses.ACK) !== ackTime) {
        return;
      }

      if (store.get(QueueStatuses.RECLAIM_END) !== this.id) {
        return;
      }

      if (store.get(QueueStatuses.RECLAIM_START) !== this.id) {
        return;
      }

      this.reclaim(store);
    };
    const createReclaimEndTask = (store: IStore, ackTime: number) => () => {
      if (store.get(QueueStatuses.ACK) !== ackTime) {
        return;
      }

      if (store.get(QueueStatuses.RECLAIM_START) !== this.id) {
        return;
      }

      store.set(QueueStatuses.RECLAIM_END, this.id);

      this.schedule.run(
        createReclaimStartTask(store, ackTime),
        this.timeouts.reclaimWait,
        ScheduleModes.ABANDON,
      );
    };
    const tryReclaim = (store: IStore) => {
      const ackTime = this.schedule.now();
      store.set(QueueStatuses.RECLAIM_START, this.id);
      store.set(QueueStatuses.ACK, ackTime);

      this.schedule.run(
        createReclaimEndTask(store, ackTime),
        this.timeouts.reclaimWait,
        ScheduleModes.ABANDON,
      );
    };
    const findOtherQueues = (name: string): IStore[] => {
      const res: IStore[] = [];
      const storageEngine = this.store.getOriginalEngine();
      let storageKeys = [];
      // 'keys' API is not supported by all the core SDK versions
      // Hence, we need this backward compatibility check
      if (isFunction(storageEngine.keys)) {
        storageKeys = storageEngine.keys();
      } else {
        for (let i = 0; i < storageEngine.length; i++) {
          const key = storageEngine.key(i);
          if (key) {
            storageKeys.push(key);
          }
        }
      }

      storageKeys.forEach((k: string) => {
        const keyParts: string[] = k ? k.split('.') : [];

        if (
          keyParts.length >= 3 &&
          keyParts[0] === name &&
          keyParts[1] !== this.id &&
          keyParts[2] === QueueStatuses.ACK
        ) {
          res.push(this.getOtherStore(keyParts[1] as string));
        }
      });

      return res;
    };

    findOtherQueues(this.name).forEach(store => {
      if (this.schedule.now() - store.get(QueueStatuses.ACK) < this.timeouts.reclaimTimeout) {
        return;
      }

      tryReclaim(store);
    });

    this.schedule.run(this.checkReclaim, this.timeouts.reclaimTimer, ScheduleModes.RESCHEDULE);
  }

  clear() {
    this.schedule.cancelAll();
    this.setDefaultQueueEntries();
  }
}

export { RetryQueue };
