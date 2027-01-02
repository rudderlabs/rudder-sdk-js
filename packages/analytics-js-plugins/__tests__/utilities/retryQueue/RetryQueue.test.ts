/* eslint-disable import/no-extraneous-dependencies */
import { QueueStatuses } from '@rudderstack/analytics-js-common/constants/QueueStatuses';
import { defaultStoreManager } from '@rudderstack/analytics-js-common/__mocks__/StoreManager';
import { defaultLocalStorage } from '@rudderstack/analytics-js-common/__mocks__/Storage';
import { Store } from '@rudderstack/analytics-js-common/__mocks__/Store';
import { defaultLogger } from '@rudderstack/analytics-js-common/__mocks__/Logger';
import { defaultPluginsManager } from '@rudderstack/analytics-js-common/__mocks__/PluginsManager';
import { Schedule } from '../../../src/utilities/retryQueue/Schedule';
import { RetryQueue } from '../../../src/utilities/retryQueue/RetryQueue';
import { DEFAULT_BACKOFF_JITTER } from '../../../src/utilities/retryQueue/constants';
import type { DoneCallback, QueueItem, QueueItemData } from '../../../src/types/plugins';

const size = (queue: RetryQueue): { queue: number; inProgress: number } => ({
  queue: queue.store.get(QueueStatuses.QUEUE).length,
  inProgress: Object.keys(queue.store.get(QueueStatuses.IN_PROGRESS) || {}).length,
});

describe('Queue', () => {
  let queue: RetryQueue;
  let schedule: Schedule;

  beforeAll(() => {
    jest.useFakeTimers();
  });

  beforeEach(() => {
    defaultLocalStorage.clear();
    schedule = new Schedule();
    schedule.now = () => +new window.Date();

    // Have the default function be a spied success
    queue = new RetryQueue(
      'test',
      {
        timerScaleFactor: 2, // scales the timers by 2x. Not a necessity, but added this option to test the timer scaling
      },
      jest.fn().mockImplementation((item, done, info) => done()),
      defaultStoreManager,
      undefined,
      defaultLogger,
    );
    queue.schedule = schedule;
  });

  afterEach(() => {
    queue.stop();
    jest.setSystemTime(0);
    jest.clearAllTimers();
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  it('should add an item to the queue', () => {
    queue.addItem('a');

    expect(queue.getStorageEntry('queue')).toEqual([
      {
        item: 'a',
        attemptNumber: 0,
        time: expect.any(Number),
        id: expect.any(String),
        type: 'Single',
      },
    ]);
  });

  it('should preserve retry reason when requeueing items', () => {
    // Create a queue that simulates retry with a specific reason
    const retryQueue = new RetryQueue(
      'test-retry-reason',
      {},
      jest.fn().mockImplementation((item, done) => {
        // Simulate failure to test retry behavior
        done(new Error('Test error'), { retryReason: 'server-501' });
      }),
      defaultStoreManager,
      undefined,
      defaultLogger,
    );
    retryQueue.schedule = schedule;

    retryQueue.addItem('test-item');
    retryQueue.start();

    // Check the requeued item has the retry reason
    const requeuedItems = retryQueue.getStorageEntry('queue') as QueueItem<QueueItemData>[];

    expect(requeuedItems).toHaveLength(1);
    expect(requeuedItems[0]).toMatchObject({
      item: 'test-item',
      attemptNumber: 1,
      retryReason: 'server-501',
    });
  });

  it('should pass the reason of the last failure to the retry', () => {
    const processQueueCb = jest
      .fn()
      .mockImplementationOnce((item, done) =>
        done(new Error('503'), { retryReason: 'server-503' }),
      );
    const retryQueue = new RetryQueue(
      'test-retry-reason',
      {},
      processQueueCb,
      defaultStoreManager,
      undefined,
      defaultLogger,
    );
    retryQueue.schedule = schedule;

    retryQueue.addItem('test-item');
    retryQueue.start();
    jest.advanceTimersByTime(retryQueue.getDelay(1) * 2);

    expect(processQueueCb).toHaveBeenCalledTimes(2);
    expect(processQueueCb.mock.calls[1][2]).toMatchObject({
      retryAttemptNumber: 1,
      retryReason: 'server-503',
    });
    // Another tab that takes over this unfinished retry must not send the reason of an older failure
    expect(Object.values(retryQueue.getStorageEntry('inProgress') as any)).toEqual([
      expect.not.objectContaining({ retryReason: expect.anything() }),
    ]);
    retryQueue.stop();
  });

  it('should add an item to the batch queue in batch mode', () => {
    const batchQueue = new RetryQueue(
      'test',
      { batch: { maxItems: 10, enabled: true } },
      jest.fn(),
      defaultStoreManager,
    );

    batchQueue.addItem('a');

    expect(batchQueue.getStorageEntry('batchQueue')).toEqual([
      {
        item: 'a',
        attemptNumber: 0,
        time: expect.any(Number),
        id: expect.any(String),
        type: 'Single',
      },
    ]);

    expect(batchQueue.getStorageEntry('queue')).toEqual([]);
  });

  it('should dispatch batch items to main queue when length criteria is met', () => {
    const batchQueue = new RetryQueue(
      'test',
      { batch: { enabled: true, maxItems: 2 } },
      jest.fn(),
      defaultStoreManager,
    );

    batchQueue.addItem('a');
    batchQueue.addItem('b');

    expect(batchQueue.getStorageEntry('batchQueue')).toEqual([]);

    expect(batchQueue.getStorageEntry('queue')).toEqual([
      {
        item: ['a', 'b'],
        attemptNumber: 0,
        time: expect.any(Number),
        id: expect.any(String),
        type: 'Batch',
      },
    ]);
  });

  it('should dispatch batch items to main queue when size criteria is met', () => {
    const batchQueue = new RetryQueue(
      'test',
      { batch: { enabled: true, maxSize: 2 } },
      jest.fn(),
      defaultStoreManager,
      undefined,
      undefined,
      (items: []) => items.length,
    );

    batchQueue.addItem('a');
    batchQueue.addItem('b');

    expect(batchQueue.getStorageEntry('batchQueue')).toEqual([]);

    expect(batchQueue.getStorageEntry('queue')).toEqual([
      {
        item: ['a', 'b'],
        attemptNumber: 0,
        time: expect.any(Number),
        id: expect.any(String),
        type: 'Batch',
      },
    ]);
  });

  it('should dispatch batch items to the main queue when size criteria is exceeded', () => {
    const batchQueue = new RetryQueue(
      'test',
      { batch: { enabled: true, maxSize: 5 } },
      jest.fn(),
      defaultStoreManager,
      undefined,
      undefined,
      (items: []) => items.length * 2,
    );

    batchQueue.addItem('a');
    batchQueue.addItem('b');
    batchQueue.addItem('c');

    expect(batchQueue.getStorageEntry('batchQueue')).toEqual([
      {
        item: 'c',
        attemptNumber: 0,
        time: expect.any(Number),
        id: expect.any(String),
        type: 'Single',
      },
    ]);

    expect(batchQueue.getStorageEntry('queue')).toEqual([
      {
        item: ['a', 'b'],
        attemptNumber: 0,
        time: expect.any(Number),
        id: expect.any(String),
        type: 'Batch',
      },
    ]);
  });

  it('should dispatch the buffered batch before the retained oversized event', () => {
    const maxSize = 1024;
    const processQueueCb = jest.fn().mockImplementation((item, done) => done());
    queue = new RetryQueue(
      'test',
      { batch: { enabled: true, maxSize } },
      processQueueCb,
      defaultStoreManager,
      undefined,
      undefined,
      items => JSON.stringify(items).length,
    );
    queue.schedule = schedule;
    queue.start();

    const first = { event: { type: 'track', event: 'test', properties: { test: 'value' } } };
    const second = { event: { ...first.event, event: 'test2' } };
    const oversized = {
      event: { ...first.event, properties: { test: 'x'.repeat(maxSize + 1) } },
    };

    queue.addItem(first);
    queue.addItem(second);
    queue.addItem(oversized);

    expect(processQueueCb.mock.calls.map(([items]) => items)).toEqual([
      [first, second],
      [oversized],
    ]);
    expect(queue.getStorageEntry(QueueStatuses.BATCH_QUEUE)).toEqual([]);
  });

  it('should not drop the buffered batch when an oversized event splits it at maxItems 1', () => {
    const pendingCallbacks: DoneCallback[] = [];
    const processQueueCb = jest.fn((item, done) => pendingCallbacks.push(done));
    queue = new RetryQueue(
      'test',
      { maxItems: 1, batch: { enabled: true, maxItems: 3, maxSize: 10 } },
      processQueueCb,
      defaultStoreManager,
      undefined,
      undefined,
      items => items.join('').length,
    );
    queue.schedule = schedule;
    queue.start();

    // The only request slot is taken
    queue.addItem('in-flight-1');
    const oversized = 'x'.repeat(11);
    queue.addItem('a');
    queue.addItem(oversized);

    for (let n = 0; n < 3; n += 1) {
      pendingCallbacks.splice(0).forEach(done => done());
      jest.advanceTimersByTime(100);
    }

    expect(processQueueCb.mock.calls.map(([items]) => items)).toEqual([
      ['in-flight-1'],
      ['a'],
      [oversized],
    ]);
  });

  it('should not drop the second batch of a split when the first one has to be retried', () => {
    const pendingCallbacks: DoneCallback[] = [];
    const processQueueCb = jest.fn((item, done) => pendingCallbacks.push(done));
    queue = new RetryQueue(
      'test',
      { maxItems: 1, batch: { enabled: true, maxItems: 2, maxSize: 10 } },
      processQueueCb,
      defaultStoreManager,
      undefined,
      undefined,
      items => items.join('').length,
    );
    queue.schedule = schedule;
    queue.start();

    queue.addItem('aaaaaa');
    queue.addItem('bbbbbb');
    queue.flushBatch();
    pendingCallbacks.shift()!(new Error('failed'), { retryReason: 'server-503' });
    jest.advanceTimersByTime(100);
    pendingCallbacks.shift()?.();
    jest.advanceTimersByTime(queue.getDelay(1) * 2);

    expect(processQueueCb.mock.calls.map(([items]) => items)).toEqual([
      ['aaaaaa'],
      ['bbbbbb'],
      ['aaaaaa'],
    ]);
  });

  it('should flush queued batch events', () => {
    const batchQueue = new RetryQueue(
      'test',
      { batch: { enabled: true, maxSize: 2 } },
      jest.fn(),
      defaultStoreManager,
      undefined,
      undefined,
      (items: []) => items.length,
    );

    batchQueue.addItem('a');

    batchQueue.flushBatch();

    expect(batchQueue.getStorageEntry('batchQueue')).toEqual([]);

    expect(batchQueue.getStorageEntry('queue')).toEqual([
      {
        item: ['a'],
        attemptNumber: 0,
        time: expect.any(Number),
        id: expect.any(String),
        type: 'Batch',
      },
    ]);
  });

  it('should not flush queued batch events if another flush is in progress', () => {
    const batchQueue = new RetryQueue(
      'test',
      { batch: { enabled: true, maxSize: 2 } },
      jest.fn(),
      defaultStoreManager,
      undefined,
      undefined,
      (items: []) => items.length,
    );

    batchQueue.batchingInProgress = true;

    batchQueue.addItem('a');

    batchQueue.flushBatch();

    expect(batchQueue.getStorageEntry('batchQueue')).toEqual([
      {
        item: 'a',
        attemptNumber: 0,
        time: expect.any(Number),
        id: expect.any(String),
        type: 'Single',
      },
    ]);

    expect(batchQueue.getStorageEntry('queue')).toEqual([]);
  });

  describe('batching with identifiers', () => {
    const createBatchQueue = (processQueueCb = jest.fn(), maxItems?: number) => {
      const batchQueue = new RetryQueue(
        'test',
        { maxItems, batch: { enabled: true, maxItems: 3, maxSize: 10 } },
        processQueueCb,
        defaultStoreManager,
        undefined,
        undefined,
        items => items.join('').length,
      );
      batchQueue.schedule = schedule;
      return batchQueue;
    };

    const getItems = (batchQueue: RetryQueue, name: string) =>
      (batchQueue.getStorageEntry(name) as QueueItem<QueueItemData>[]).map(({ item }) => item);

    it('should split the items by identifier when the batch criteria is met', () => {
      const batchQueue = createBatchQueue();

      batchQueue.addItem('a', 'visitor-1');
      batchQueue.addItem('b', 'visitor-2');
      expect(getItems(batchQueue, 'queue')).toEqual([]);

      batchQueue.addItem('c', 'visitor-1');

      expect(getItems(batchQueue, 'queue')).toEqual([['a', 'c'], ['b']]);
      expect(getItems(batchQueue, 'batchQueue')).toEqual([]);
    });

    it('should apply the size limit to the items of each identifier', () => {
      const batchQueue = createBatchQueue();

      batchQueue.addItem('aaaaaa', 'visitor-1');
      batchQueue.addItem('bbbbbb', 'visitor-2');
      expect(getItems(batchQueue, 'queue')).toEqual([]);

      batchQueue.addItem('cccc', 'visitor-2');
      expect(getItems(batchQueue, 'queue')).toEqual([['aaaaaa'], ['bbbbbb', 'cccc']]);

      batchQueue.addItem('dddddd', 'visitor-1');
      batchQueue.addItem('eeeeee', 'visitor-1');
      expect(getItems(batchQueue, 'queue')).toEqual([['aaaaaa'], ['bbbbbb', 'cccc'], ['dddddd']]);
      expect(getItems(batchQueue, 'batchQueue')).toEqual(['eeeeee']);
    });

    it('should keep the attempts of failed items when a batch is split', () => {
      const batchQueue = createBatchQueue();
      const failedItem = (item: string, attemptNumber: number) => ({
        ...batchQueue.genQueueItem(item),
        attemptNumber,
        retryReason: 'server-503',
      });

      batchQueue.enqueue(failedItem('aaaaaa', 3));
      batchQueue.enqueue(failedItem('bbbbbbbbbbbb', 2));

      expect(batchQueue.getStorageEntry('queue')).toEqual([
        expect.objectContaining({
          item: ['aaaaaa'],
          attemptNumber: 3,
          retryReason: 'server-503',
        }),
        expect.objectContaining({
          item: ['bbbbbbbbbbbb'],
          attemptNumber: 2,
          retryReason: 'server-503',
        }),
      ]);
    });

    it('should not count failed and new items towards the same size limit', () => {
      const batchQueue = createBatchQueue();

      batchQueue.enqueue({ ...batchQueue.genQueueItem('aaaaaa'), attemptNumber: 1 });
      batchQueue.addItem('bbbbbb');

      expect(getItems(batchQueue, 'queue')).toEqual([]);
      expect(getItems(batchQueue, 'batchQueue')).toEqual(['aaaaaa', 'bbbbbb']);
    });

    it('should not drop the batch of an identifier when a flush sends several at maxItems 1', () => {
      const batchQueue = createBatchQueue(jest.fn(), 1);

      batchQueue.addItem('a', 'visitor-1');
      batchQueue.addItem('b', 'visitor-2');
      batchQueue.flushBatch();

      expect(getItems(batchQueue, 'queue')).toEqual([['a'], ['b']]);
    });

    it('should not drop a waiting retry when a batch is split between identifiers', () => {
      const processQueueCb = jest.fn((item, done) =>
        done(item[0] === 'fails' ? new Error('failed') : undefined),
      );
      const batchQueue = createBatchQueue(processQueueCb, 2);
      batchQueue.start();
      batchQueue.addItem('fails', 'visitor-1');
      batchQueue.flushBatch();
      expect(getItems(batchQueue, 'queue')).toEqual([['fails']]);

      batchQueue.addItem('a', 'visitor-1');
      batchQueue.addItem('b', 'visitor-2');
      batchQueue.flushBatch();
      batchQueue.stop();

      expect(processQueueCb.mock.calls.map(([items]) => items)).toEqual([['fails'], ['a'], ['b']]);
      expect(getItems(batchQueue, 'queue')).toEqual([['fails']]);
    });

    it.each([
      [3, ['w1', 'w2', 'w3']],
      [2, ['w1', 'w2', 'w3']],
      [1, [['b'.repeat(12)], 'w2', 'w3']],
      [0, [['aaaaaa'], ['b'.repeat(12)], 'w3']],
    ])(
      'should keep both parts of a split when the waiting list is full and %i slots are free',
      (freeSlots, waiting) => {
        const processQueueCb = jest.fn();
        const batchQueue = createBatchQueue(processQueueCb, 3);
        batchQueue.start();
        for (let i = freeSlots; i < 3; i += 1) {
          batchQueue.addItem('busy');
          batchQueue.flushBatch();
        }
        batchQueue.setStorageEntry(
          'queue',
          ['w1', 'w2', 'w3'].map((item, i) => ({
            ...batchQueue.genQueueItem(item),
            time: schedule.now() + 500 + i,
          })),
        );
        processQueueCb.mockClear();

        batchQueue.addItem('aaaaaa');
        batchQueue.addItem('b'.repeat(12));
        batchQueue.stop();

        expect(processQueueCb.mock.calls.map(([items]) => items)).toEqual(
          [['aaaaaa'], ['b'.repeat(12)]].slice(0, freeSlots),
        );
        expect(getItems(batchQueue, 'queue')).toEqual(waiting);
      },
    );

    it('should mark only the batches with all reclaimed items as reclaimed', () => {
      const batchQueue = createBatchQueue();

      batchQueue.enqueue({
        ...batchQueue.genQueueItem('a'),
        identifier: 'visitor-1',
        reclaimed: true,
      });
      batchQueue.addItem('b', 'visitor-2');
      batchQueue.addItem('c', 'visitor-2');

      expect(batchQueue.getStorageEntry('queue')).toEqual([
        expect.objectContaining({ item: ['a'], reclaimed: true }),
        expect.not.objectContaining({ reclaimed: true }),
      ]);
    });

    it('should not mix identifiers when failed items are batched again during a flush', () => {
      // Single items fail synchronously, so they're batched again while the flush is in progress
      const processQueueCb = jest.fn((item, done) =>
        done(Array.isArray(item) ? null : new Error('failed')),
      );
      const batchQueue = createBatchQueue(processQueueCb);
      batchQueue.start();
      batchQueue.addItem('d', 'visitor-2');
      batchQueue.setStorageEntry('queue', [
        { ...batchQueue.genQueueItem('a'), identifier: 'visitor-1' },
        { ...batchQueue.genQueueItem('b'), identifier: 'visitor-1' },
        { ...batchQueue.genQueueItem('c'), identifier: 'visitor-2' },
      ]);

      batchQueue.flushBatch();
      batchQueue.flushBatch();
      jest.advanceTimersByTime(batchQueue.getDelay(1));
      batchQueue.stop();

      const batches = processQueueCb.mock.calls.map(([item]) => item).filter(Array.isArray);
      expect(batches).toHaveLength(3);
      expect(batches).toEqual(expect.arrayContaining([['a', 'b'], ['c'], ['d']]));
      expect(getItems(batchQueue, 'queue')).toEqual([]);
      expect(getItems(batchQueue, 'batchQueue')).toEqual([]);
    });

    it('should not batch items with and without an identifier together', () => {
      const batchQueue = createBatchQueue();

      batchQueue.addItem('a');
      batchQueue.addItem('b', 'visitor-1');
      batchQueue.addItem('c');

      expect(getItems(batchQueue, 'queue')).toEqual([['a', 'c'], ['b']]);
    });

    it('should retain the identifier when an in-progress item is taken over and retried', () => {
      // The donor never finishes processing its item
      queue.processQueueCb = jest.fn();
      queue.addItem('a', 'visitor-1');
      queue.start();
      queue.stop();

      const batchQueue = createBatchQueue(jest.fn((item, done) => done(new Error('failed'))));
      jest.advanceTimersByTime(batchQueue.timeouts.reclaimTimeout);
      batchQueue.start();
      jest.advanceTimersByTime(
        batchQueue.timeouts.reclaimTimer + batchQueue.timeouts.reclaimWait * 2,
      );
      batchQueue.stop();

      // The failed item is batched again along with its identifier
      expect(batchQueue.getStorageEntry('batchQueue')).toEqual([
        expect.objectContaining({ item: 'a', reclaimed: true, identifier: 'visitor-1' }),
      ]);
    });
  });

  it('should run a task', () => {
    queue.start();

    queue.addItem('a');

    expect(queue.processQueueCb).toHaveBeenCalledWith('a', expect.any(Function), {
      retryAttemptNumber: 0,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: false,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
  });

  it('should retry a task if it fails', () => {
    queue.start();

    // Fail the first time, succeed the last time
    const mockProcessItemCb = jest
      .fn()
      .mockImplementationOnce((_, cb, info) => cb(new Error('no')))
      .mockImplementationOnce((_, cb, info) => cb(new Error('no')))
      .mockImplementationOnce((_, cb, info) => cb());
    queue.processQueueCb = mockProcessItemCb;

    queue.addItem('a');

    expect(queue.processQueueCb).toHaveBeenCalledTimes(1);
    expect(queue.processQueueCb).toHaveBeenCalledWith('a', expect.any(Function), {
      retryAttemptNumber: 0,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: 0,
      timeSinceLastAttempt: 0,
      reclaimed: false,
      isPageAccessible: true,
      retryReason: 'client-network',
    });

    // Delay for the first retry
    mockProcessItemCb.mockClear();
    let nextTickDelay = queue.getDelay(1);
    jest.advanceTimersByTime(nextTickDelay);

    expect(queue.processQueueCb).toHaveBeenCalledTimes(1);
    expect(queue.processQueueCb).toHaveBeenCalledWith('a', expect.any(Function), {
      retryAttemptNumber: 1,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: 1000,
      timeSinceLastAttempt: 1000,
      retryReason: 'client-network',
      reclaimed: false,
      isPageAccessible: true,
    });

    // Delay for the second retry
    mockProcessItemCb.mockClear();
    nextTickDelay = queue.getDelay(2);
    jest.advanceTimersByTime(nextTickDelay);

    expect(queue.processQueueCb).toHaveBeenCalledTimes(1);
    expect(queue.processQueueCb).toHaveBeenCalledWith('a', expect.any(Function), {
      retryAttemptNumber: 2,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: 3000,
      timeSinceLastAttempt: 2000,
      reclaimed: false,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
  });

  it('should retry queue item if process function throws an error', () => {
    queue.start();

    const mockProcessItemCb = jest
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('error 1');
      })
      .mockImplementationOnce(() => {
        throw new Error('error 2');
      })
      .mockImplementationOnce(() => {
        throw new Error('error 3');
      });
    queue.processQueueCb = mockProcessItemCb;
    queue.maxAttempts = 2;

    queue.addItem('a');

    expect(mockProcessItemCb).toHaveBeenCalledTimes(1);
    expect(mockProcessItemCb).toHaveBeenCalledWith('a', expect.any(Function), {
      retryAttemptNumber: 0,
      maxRetryAttempts: 2,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: false,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
    expect(defaultLogger.error).toHaveBeenCalledTimes(1);
    expect(defaultLogger.error).toHaveBeenCalledWith(
      'RetryQueue:: An unknown error occurred while processing the queue item. The item will be requeued.',
      new Error('error 1'),
    );

    // Delay for the first retry
    mockProcessItemCb.mockClear();
    defaultLogger.error.mockClear();
    jest.advanceTimersByTime(queue.getDelay(1));

    expect(mockProcessItemCb).toHaveBeenCalledTimes(1);
    expect(mockProcessItemCb).toHaveBeenCalledWith('a', expect.any(Function), {
      retryAttemptNumber: 1,
      maxRetryAttempts: 2,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: false,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
    expect(defaultLogger.error).toHaveBeenCalledTimes(1);
    expect(defaultLogger.error).toHaveBeenCalledWith(
      'RetryQueue:: An unknown error occurred while processing the queue item. The item will be requeued. Retry attempt 1 of 2.',
      new Error('error 2'),
    );

    // Delay for the second retry
    mockProcessItemCb.mockClear();
    defaultLogger.error.mockClear();
    jest.advanceTimersByTime(queue.getDelay(2));

    expect(mockProcessItemCb).toHaveBeenCalledTimes(1);
    expect(mockProcessItemCb).toHaveBeenCalledWith('a', expect.any(Function), {
      retryAttemptNumber: 2,
      maxRetryAttempts: 2,
      willBeRetried: false, // because maxAttempts is 2
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: false,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
    expect(defaultLogger.error).toHaveBeenCalledTimes(1);
    expect(defaultLogger.error).toHaveBeenCalledWith(
      'RetryQueue:: An unknown error occurred while processing the queue item. Retries exhausted (2). The item will be dropped.',
      new Error('error 3'),
    );

    // No retries left as all attempts have been made
    expect(queue.getStorageEntry('queue')).toEqual([]);
    expect(queue.getStorageEntry('batchQueue')).toEqual([]);
    expect(queue.getStorageEntry('inProgress')).toEqual({});
  });

  it('should delay retries', () => {
    const mockProcessItemCb = jest.fn((_, cb, info) => cb());
    queue.processQueueCb = mockProcessItemCb;
    queue.start();

    queue.requeue({
      item: 'b',
      attemptNumber: 0,
      type: 'Single',
    } as unknown as QueueItem<QueueItemData>);
    queue.addItem('a');

    expect(queue.processQueueCb).toHaveBeenCalledTimes(1);
    expect(queue.processQueueCb).toHaveBeenCalledWith('a', expect.any(Function), {
      retryAttemptNumber: 0,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: false,
      isPageAccessible: true,
      retryReason: 'client-network',
    });

    // Delay for the retry
    mockProcessItemCb.mockReset();
    const nextTickDelay = queue.getDelay(1);
    jest.advanceTimersByTime(nextTickDelay);

    expect(queue.processQueueCb).toHaveBeenCalledTimes(1);
    expect(queue.processQueueCb).toHaveBeenCalledWith('b', expect.any(Function), {
      retryAttemptNumber: 1,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: false,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
  });

  it('should keep jittered delays within maxRetryDelay', () => {
    const jitterQueue = new RetryQueue(
      'test-jitter',
      { minRetryDelay: 1000, maxRetryDelay: 360000, backoffFactor: 2, backoffJitter: 0.2 },
      jest.fn(),
      defaultStoreManager,
      undefined,
      defaultLogger,
    );
    const randomSpy = jest.spyOn(Math, 'random');

    // Capped base delay is 360000 / 1.2 so that +20% jitter still fits under the max
    randomSpy.mockReturnValue(0);
    expect(jitterQueue.getDelay(20)).toBe(300000);

    randomSpy.mockReturnValue(0.4);
    expect(jitterQueue.getDelay(20)).toBe(300000 - 24000);

    randomSpy.mockReturnValue(0.9);
    expect(jitterQueue.getDelay(20)).toBe(300000 + 54000);

    randomSpy.mockReturnValue(0.9999);
    expect(jitterQueue.getDelay(20)).toBeLessThanOrEqual(360000);

    randomSpy.mockRestore();
    jitterQueue.stop();
  });

  it('should keep delays within maxRetryDelay for negative jitter', () => {
    const negativeJitterQueue = new RetryQueue(
      'test-negative-jitter',
      { minRetryDelay: 1000, maxRetryDelay: 360000, backoffFactor: 2, backoffJitter: -0.2 },
      jest.fn(),
      defaultStoreManager,
      undefined,
      defaultLogger,
    );
    const randomSpy = jest.spyOn(Math, 'random').mockReturnValue(0.4);

    expect(negativeJitterQueue.getDelay(20)).toBe(360000);

    randomSpy.mockRestore();
    negativeJitterQueue.stop();
  });

  it('should clamp unsafe jitter values to [0, 1]', () => {
    const createQueue = (backoffJitter: number) =>
      new RetryQueue(
        'test-unsafe-jitter',
        { minRetryDelay: 1000, maxRetryDelay: 360000, backoffFactor: 2, backoffJitter },
        jest.fn(),
        defaultStoreManager,
        undefined,
        defaultLogger,
      );
    const randomSpy = jest.spyOn(Math, 'random').mockReturnValue(0.4);

    const negativeQueue = createQueue(-1.5);
    expect(negativeQueue.backoff.jitter).toBe(0);
    expect(negativeQueue.getDelay(1)).toBe(1000);

    randomSpy.mockReturnValue(0.9);
    const largeQueue = createQueue(2);
    expect(largeQueue.backoff.jitter).toBe(1);
    expect(largeQueue.getDelay(20)).toBe(180000 + 162000);

    randomSpy.mockRestore();
    negativeQueue.stop();
    largeQueue.stop();
  });

  it('should honour an explicit jitter of 0 regardless of the default', () => {
    jest.isolateModules(() => {
      jest.doMock('../../../src/utilities/retryQueue/constants', () => ({
        ...jest.requireActual('../../../src/utilities/retryQueue/constants'),
        DEFAULT_BACKOFF_JITTER: 0.5,
      }));
      const {
        RetryQueue: IsolatedRetryQueue,
      } = require('../../../src/utilities/retryQueue/RetryQueue');
      const zeroJitterQueue = new IsolatedRetryQueue(
        'test-zero-jitter',
        { backoffJitter: 0 },
        jest.fn(),
        defaultStoreManager,
        undefined,
        defaultLogger,
      );

      expect(zeroJitterQueue.backoff.jitter).toBe(0);

      zeroJitterQueue.stop();
    });
  });

  it('should fall back to the default jitter when jitter is NaN', () => {
    const nanJitterQueue = new RetryQueue(
      'test-nan-jitter',
      { backoffJitter: NaN },
      jest.fn(),
      defaultStoreManager,
      undefined,
      defaultLogger,
    );

    expect(nanJitterQueue.backoff.jitter).toBe(DEFAULT_BACKOFF_JITTER);
    expect(Number.isNaN(nanJitterQueue.getDelay(1))).toBe(false);

    nanJitterQueue.stop();
  });

  it('should use the base delay for the first retry', () => {
    const baseDelayQueue = new RetryQueue(
      'test-base-delay',
      { minRetryDelay: 1000, maxRetryDelay: 360000, backoffFactor: 2 },
      jest.fn(),
      defaultStoreManager,
      undefined,
      defaultLogger,
    );

    expect(baseDelayQueue.getDelay(1)).toBe(1000);
    expect(baseDelayQueue.getDelay(2)).toBe(2000);

    baseDelayQueue.stop();
  });

  it('should cap delays at maxRetryDelay without jitter', () => {
    const noJitterQueue = new RetryQueue(
      'test-no-jitter',
      { minRetryDelay: 1000, maxRetryDelay: 360000, backoffFactor: 2 },
      jest.fn(),
      defaultStoreManager,
      undefined,
      defaultLogger,
    );

    expect(noJitterQueue.getDelay(20)).toBe(360000);

    noJitterQueue.stop();
  });

  it('should not retry when maxAttempts is 0', () => {
    const noRetryQueue = new RetryQueue(
      'test-no-retry',
      { maxAttempts: 0 },
      jest.fn(),
      defaultStoreManager,
      undefined,
      defaultLogger,
    );

    expect(noRetryQueue.maxAttempts).toBe(0);
    expect(noRetryQueue.shouldRetry('a', 1)).toBe(false);

    noRetryQueue.stop();
  });

  it('should respect shouldRetry', () => {
    queue.shouldRetry = (_, attemptNumber) => attemptNumber <= 2;

    const mockProcessItemCb = jest.fn((_, cb, info) => cb(new Error('no')));

    // Fail
    queue.processQueueCb = mockProcessItemCb;
    queue.start();

    // over maxattempts
    queue.requeue({
      item: 'b',
      attemptNumber: 2,
      type: 'Single',
    } as unknown as QueueItem<QueueItemData>);
    jest.advanceTimersByTime(queue.getDelay(3));
    expect(queue.processQueueCb).toHaveBeenCalledTimes(0);

    mockProcessItemCb.mockReset();
    queue.requeue({
      item: ['a', 'b'],
      attemptNumber: 1,
      type: 'Batch',
    } as unknown as QueueItem<QueueItemData>);
    jest.advanceTimersByTime(queue.getDelay(2));
    expect(queue.processQueueCb).toHaveBeenCalledTimes(1);

    mockProcessItemCb.mockReset();
    queue.requeue({
      item: 'b',
      attemptNumber: 2,
      type: 'Single',
    } as unknown as QueueItem<QueueItemData>);
    jest.advanceTimersByTime(queue.getDelay(1));
    expect(queue.processQueueCb).toHaveBeenCalledTimes(0);
  });

  it('should respect maxItems', () => {
    expect(queue.batch.enabled).toBe(false);

    queue.maxItems = 100;

    for (let i = 0; i < 105; i += 1) {
      jest.advanceTimersByTime(1);
      queue.addItem(i);
    }

    const storedQueue = queue.store.get(QueueStatuses.QUEUE);
    expect(storedQueue.length).toEqual(100);
    expect(storedQueue[0].item).toEqual(5);
    expect(storedQueue[99].item).toEqual(104);
  });

  it('should respect maxItems configuration value 1', () => {
    queue.maxItems = 1;

    for (let i = 0; i < 105; i += 1) {
      jest.advanceTimersByTime(1);
      queue.addItem(i);
    }

    const storedQueue = queue.store.get(QueueStatuses.QUEUE);
    expect(storedQueue.length).toEqual(1);
    expect(storedQueue[0].item).toEqual(104);
  });

  it('should take over a queued task if a queue is abandoned', () => {
    // a wild queue of interest appears
    const foundQueue = new Store(
      {
        name: 'test',
        id: 'fake-id',
        validKeys: QueueStatuses,
        errorHandler: defaultStoreManager.errorHandler,
        logger: defaultStoreManager.logger,
      },
      defaultLocalStorage,
      defaultPluginsManager,
    );
    foundQueue.set(foundQueue.validKeys.ACK as string, 0); // fake timers starts at time 0
    foundQueue.set(foundQueue.validKeys.QUEUE as string, [
      {
        item: 'a',
        time: 0,
        attemptNumber: 1,
        type: 'Single',
        retryReason: 'server-503',
      },
      {
        item: ['b', 'c'],
        time: 0,
        attemptNumber: 0,
        type: 'Batch',
      },
      {
        item: ['d', 'e'],
        time: 0,
        attemptNumber: 0,
      },
      {
        item: 'f',
        time: 0,
        attemptNumber: 0,
      },
    ]);

    // wait for the queue to expire
    jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);

    queue.start();

    // wait long enough for the other queue to expire and be reclaimed
    jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);

    expect(queue.processQueueCb).toHaveBeenCalledTimes(4);
    expect(queue.processQueueCb).toHaveBeenNthCalledWith(1, 'a', expect.any(Function), {
      retryAttemptNumber: 1,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'server-503',
    });
    expect(queue.processQueueCb).toHaveBeenNthCalledWith(2, ['b', 'c'], expect.any(Function), {
      retryAttemptNumber: 0,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
    expect(queue.processQueueCb).toHaveBeenNthCalledWith(3, ['d', 'e'], expect.any(Function), {
      retryAttemptNumber: 0,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
    expect(queue.processQueueCb).toHaveBeenNthCalledWith(4, 'f', expect.any(Function), {
      retryAttemptNumber: 0,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
  });

  describe('checking whether the owner of a queue is alive', () => {
    let donor: Store;

    beforeEach(() => {
      donor = new Store(
        {
          name: 'test',
          id: 'donor',
          validKeys: QueueStatuses,
          errorHandler: defaultStoreManager.errorHandler,
          logger: defaultStoreManager.logger,
        },
        defaultLocalStorage,
        defaultPluginsManager,
      );
      donor.set(QueueStatuses.ACK, schedule.now());
      donor.set(QueueStatuses.QUEUE, [
        { item: 'donor-item', time: 0, attemptNumber: 0, type: 'Single' },
      ]);
    });

    it('should take over a queue after 3 seconds of silence, but not before', () => {
      const freshQueue = new RetryQueue('test', {}, jest.fn(), defaultStoreManager);
      freshQueue.schedule = schedule;

      jest.advanceTimersByTime(2999);
      freshQueue.start();
      expect(donor.get(QueueStatuses.RECLAIM_START)).toBeNull();
      freshQueue.stop();

      jest.advanceTimersByTime(1);
      freshQueue.start();
      expect(donor.get(QueueStatuses.RECLAIM_START)).toBe(freshQueue.id);

      jest.advanceTimersByTime(1000);
      expect(freshQueue.processQueueCb).toHaveBeenCalledWith(
        'donor-item',
        expect.any(Function),
        expect.objectContaining({ reclaimed: true }),
      );
      freshQueue.stop();
    });

    it.each([
      ['first', 0.5],
      ['second', 1.5],
    ])('should stop when the owner reports before the %s check', (_, waits) => {
      jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);
      queue.start();
      jest.advanceTimersByTime(queue.timeouts.reclaimWait * waits);
      expect(donor.get(QueueStatuses.RECLAIM_START)).toBe(queue.id);

      // The owner, which can be an older version of the SDK, only updates its ack
      donor.set(QueueStatuses.ACK, schedule.now());
      jest.advanceTimersByTime(queue.timeouts.reclaimWait * 2);

      expect(queue.processQueueCb).not.toHaveBeenCalled();
      expect(donor.get(QueueStatuses.QUEUE)).toHaveLength(1);
    });

    it('should take over the queue later if the owner goes silent again', () => {
      jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);
      queue.start();
      jest.advanceTimersByTime(queue.timeouts.reclaimWait * 1.5);
      donor.set(QueueStatuses.ACK, schedule.now());

      jest.advanceTimersByTime(
        queue.timeouts.reclaimTimeout +
          queue.timeouts.reclaimTimer +
          queue.timeouts.reclaimWait * 2,
      );

      expect(queue.processQueueCb).toHaveBeenCalledTimes(1);
    });
  });

  describe('when to retry the items of another queue', () => {
    const DELAY = 100000;
    const NOW = 10 * DELAY;
    let attempt: jest.Mock;
    let failWith: (retryReason: string) => void;

    const takeOver = (entries: Record<string, unknown>) => {
      const donor = new Store(
        {
          name: 'test',
          id: 'donor',
          validKeys: QueueStatuses,
          errorHandler: defaultStoreManager.errorHandler,
          logger: defaultStoreManager.logger,
        },
        defaultLocalStorage,
        defaultPluginsManager,
      );
      Object.entries(entries).forEach(([key, value]) => donor.set(key, value));
      queue.reclaim(donor);
    };
    const takeOverWaiting = (entry: Partial<QueueItem>) =>
      takeOver({ queue: [{ item: 'a', type: 'Single', id: 'a', ...entry }] });
    const takeOverInProgress = (entry: Partial<QueueItem>) =>
      takeOver({ inProgress: { id: { item: 'a', type: 'Single', ...entry } } });
    const getAttemptNumbers = () => attempt.mock.calls.map(([, , info]) => info.retryAttemptNumber);
    const getWaiting = () => (queue.getStorageEntry('queue') as QueueItem[])[0];

    beforeEach(() => {
      jest.setSystemTime(NOW);
      attempt = jest.fn((_, done) => {
        failWith = retryReason => done(new Error('failed'), { retryReason });
      });
      queue.processQueueCb = attempt;
      queue.maxAttempts = 30;
      queue.backoff = { minRetryDelay: DELAY, maxRetryDelay: DELAY, factor: 1, jitter: 0 };
      queue.start();
    });

    it.each(['server-429', 'server-503'])(
      'should wait for the rest of the delay if the server answered (%s)',
      retryReason => {
        // 70 of the 100 seconds have passed
        takeOverWaiting({ attemptNumber: 3, time: NOW + 30000, retryReason });

        jest.advanceTimersByTime(29999);
        expect(attempt).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(getAttemptNumbers()).toEqual([3]);

        failWith('server-0');
        expect(getWaiting()).toMatchObject({ attemptNumber: 4, time: NOW + 30000 + DELAY });
      },
    );

    it('should retry at once if the server answered and the delay has passed', () => {
      takeOverWaiting({ attemptNumber: 3, time: NOW - 1, retryReason: 'server-503' });

      expect(getAttemptNumbers()).toEqual([3]);
    });

    it.each([NOW + 49 * DELAY, undefined])(
      'should not wait longer than one delay if the clock was moved back (last attempt at %s)',
      lastAttemptedAt => {
        takeOverWaiting({
          attemptNumber: 3,
          time: NOW + 50 * DELAY,
          lastAttemptedAt,
          retryReason: 'server-503',
        });

        jest.advanceTimersByTime(DELAY - 1);
        expect(attempt).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(attempt).toHaveBeenCalledTimes(1);
      },
    );

    it('should not send earlier than planned because of the jitter', () => {
      queue.backoff.jitter = 0.2;
      const random = jest.spyOn(Math, 'random').mockReturnValue(0.49);
      takeOverWaiting({
        attemptNumber: 3,
        time: NOW + DELAY,
        lastAttemptedAt: NOW,
        retryReason: 'server-503',
      });
      random.mockRestore();

      jest.advanceTimersByTime(DELAY - 1);
      expect(attempt).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(attempt).toHaveBeenCalledTimes(1);
    });

    it('should not count an early attempt of the items that fill a batch', () => {
      queue.configureBatchMode({ batch: { enabled: true, maxItems: 1 } });
      takeOver({
        batchQueue: [{ item: 'a', type: 'Single', id: 'a', attemptNumber: 3, time: NOW + 30000 }],
      });
      expect(getAttemptNumbers()).toEqual([3]);

      failWith('server-0');
      expect(getWaiting()).toMatchObject({ item: ['a'], attemptNumber: 3, time: NOW + 30000 });
    });

    it.each(['server-0', 'client-timeout', undefined])(
      'should retry at once if there was no answer, without counting an attempt before the planned time (%s)',
      retryReason => {
        takeOverWaiting({ attemptNumber: 3, time: NOW + 30000, retryReason });
        expect(getAttemptNumbers()).toEqual([3]);

        failWith('server-0');
        expect(getWaiting()).toMatchObject({ attemptNumber: 3, time: NOW + 30000 });

        // The one at the planned time counts
        jest.advanceTimersByTime(30000);
        expect(getAttemptNumbers()).toEqual([3, 3]);
        failWith('server-0');
        expect(getWaiting()).toMatchObject({ attemptNumber: 4, time: NOW + 30000 + DELAY });
      },
    );

    it('should count an attempt after the planned time', () => {
      takeOverWaiting({ attemptNumber: 3, time: NOW - 1, retryReason: 'server-0' });
      failWith('server-0');

      expect(getWaiting()).toMatchObject({ attemptNumber: 4, time: NOW + DELAY });
    });

    it('should count an attempt before the planned time if the server answers it', () => {
      takeOverWaiting({ attemptNumber: 3, time: NOW + 30000, retryReason: 'server-0' });
      failWith('server-503');

      expect(getWaiting()).toMatchObject({ attemptNumber: 4, time: NOW + DELAY });
    });

    it('should not count an attempt that was already due when the browser came back online', () => {
      takeOverWaiting({
        attemptNumber: 3,
        time: NOW - 5000,
        originalTime: NOW + 30000,
        retryReason: 'server-0',
      });
      failWith('server-0');

      expect(getWaiting()).toMatchObject({ attemptNumber: 3, time: NOW + 30000 });
    });

    it('should count a request that was cut off, and retry it at once', () => {
      takeOverInProgress({
        attemptNumber: 2,
        lastAttemptedAt: NOW - 1000,
        retryReason: 'server-503',
      });
      expect(getAttemptNumbers()).toEqual([3]);

      failWith('server-0');
      expect(getWaiting()).toMatchObject({ attemptNumber: 3, time: NOW - 1000 + DELAY });
    });

    it('should not count the early attempts that are cut off, over several pages', () => {
      takeOverInProgress({ attemptNumber: 2, lastAttemptedAt: NOW - 1000 });

      [1, 2, 3].forEach(() => {
        jest.advanceTimersByTime(2000);
        const inProgress = queue.getStorageEntry('inProgress') as Record<string, QueueItem>;
        queue.setStorageEntry('inProgress', {});
        takeOver({ inProgress });
      });
      expect(getAttemptNumbers()).toEqual([3, 3, 3, 3]);

      failWith('server-0');
      expect(getWaiting()).toMatchObject({ attemptNumber: 3, time: NOW - 1000 + DELAY });
    });

    it('should count an attempt that was cut off after the planned time', () => {
      takeOverInProgress({ attemptNumber: 3, dueTime: NOW - 2000, lastAttemptedAt: NOW - 1000 });

      expect(getAttemptNumbers()).toEqual([4]);
    });

    it('should count each attempt when there is no time of the last one', () => {
      takeOverInProgress({ attemptNumber: 2 });
      expect(getAttemptNumbers()).toEqual([3]);

      failWith('server-0');
      expect(getWaiting()).toMatchObject({ attemptNumber: 4, time: NOW + DELAY });
    });

    it('should stop retrying a request that is always cut off', () => {
      takeOverInProgress({ attemptNumber: 30, lastAttemptedAt: NOW - DELAY });
      expect(getAttemptNumbers()).toEqual([31]);

      const inProgress = queue.getStorageEntry('inProgress') as Record<string, QueueItem>;
      queue.setStorageEntry('inProgress', {});
      takeOver({ inProgress });

      expect(attempt).toHaveBeenCalledTimes(1);
      expect(size(queue)).toEqual({ queue: 0, inProgress: 0 });
    });

    it('should send the items that never failed at once', () => {
      takeOverWaiting({ attemptNumber: 0, time: NOW + 50 * DELAY });
      failWith('server-0');

      expect(getAttemptNumbers()).toEqual([0]);
      expect(getWaiting()).toMatchObject({ attemptNumber: 1, time: NOW + DELAY });
    });

    it('should keep the delay of the failed items in the unfinished batch', () => {
      queue.configureBatchMode({ batch: { enabled: true, maxItems: 1 } });
      takeOver({
        batchQueue: [
          { item: 'a', id: 'a', attemptNumber: 3, time: NOW + 30000, retryReason: 'server-503' },
        ],
      });
      expect(attempt).not.toHaveBeenCalled();

      jest.advanceTimersByTime(30000);
      expect(getAttemptNumbers()).toEqual([3]);
    });
  });

  describe('handing the queue over to the next page of the same browser tab', () => {
    const handoverKey = 'test.handover';
    const pages: RetryQueue[] = [];
    // Its requests stay in flight, unless told otherwise
    const createPage = (options = {}, storageType?: 'memoryStorage' | 'sessionStorage') => {
      const page = new RetryQueue(
        'test',
        options,
        jest.fn(),
        defaultStoreManager,
        storageType,
        defaultLogger,
      );
      page.schedule = schedule;
      pages.push(page);
      return page;
    };
    const setVisibility = (visibilityState: DocumentVisibilityState) => {
      Object.defineProperty(document, 'visibilityState', {
        value: visibilityState,
        configurable: true,
      });
    };
    const hidePage = () => {
      setVisibility('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    };
    // A visible page that goes away is hidden after 'pagehide'
    const unloadPage = () => {
      window.dispatchEvent(new Event('pagehide'));
      hidePage();
    };
    const leave = (page: RetryQueue) => {
      unloadPage();
      page.stop();
    };
    const sentBy = (page: RetryQueue) =>
      (page.processQueueCb as jest.Mock).mock.calls.map(([item]) => item);
    const waitingIn = (page: RetryQueue) =>
      (page.getStorageEntry('queue') as QueueItem[]).map(({ item }) => item);

    beforeEach(() => {
      window.sessionStorage.clear();
      setVisibility('visible');
      // The pages of earlier tests are still listening. Let them notice the next leave too
      window.dispatchEvent(new Event('focus'));
    });

    afterEach(() => {
      setVisibility('visible');
      pages.splice(0).forEach(page => page.stop());
    });

    it('should take over the queue at once, before the events tracked while loading', () => {
      const firstPage = createPage({ maxItems: 1 });
      firstPage.start();
      firstPage.addItem('a');
      firstPage.addItem('b');
      leave(firstPage);

      const nextPage = createPage();
      nextPage.addItem('c');
      jest.advanceTimersByTime(5);
      nextPage.start();

      expect(sentBy(nextPage).sort()).toEqual(['a', 'b', 'c']);
      expect(sentBy(nextPage)[2]).toBe('c');
      expect((nextPage.processQueueCb as jest.Mock).mock.calls[0][2].reclaimed).toBe(true);
      expect((nextPage.processQueueCb as jest.Mock).mock.calls[2][2].reclaimed).toBe(false);
      expect(window.sessionStorage.getItem(handoverKey)).toBeNull();

      jest.advanceTimersByTime(100);
      expect(firstPage.getStorageEntry('queue')).toBeNull();
      expect(firstPage.getStorageEntry('ack')).toBeNull();
    });

    it('should close the unfinished batch of the previous page, and not mix it with its own', () => {
      const options = { batch: { enabled: true, maxItems: 3, flushInterval: 60000 } };
      const firstPage = createPage(options);
      firstPage.start();
      firstPage.addItem('a');
      firstPage.addItem('b');
      leave(firstPage);

      const nextPage = createPage(options);
      nextPage.addItem('c');
      nextPage.start();

      expect(sentBy(nextPage)).toEqual([['a', 'b']]);
      expect(nextPage.getStorageEntry('batchQueue')).toEqual([
        expect.objectContaining({ item: 'c' }),
      ]);
    });

    it.each([
      ['the page is only hidden', hidePage],
      ['the window loses focus', () => window.dispatchEvent(new Event('blur'))],
    ])('should not hand over the queue when %s', (_, act) => {
      createPage().start();
      act();

      expect(window.sessionStorage.getItem(handoverKey)).toBeNull();
    });

    it.each([
      ['hidden', hidePage],
      ['out of focus', () => window.dispatchEvent(new Event('blur'))],
    ])('should hand over the queue when a page that is %s goes away', (_, act) => {
      const page = createPage();
      page.start();
      act();
      jest.advanceTimersByTime(1);
      unloadPage();

      expect(window.sessionStorage.getItem(handoverKey)).toBe(page.id);
    });

    it('should not hand over a queue that is in memory', () => {
      createPage({}, 'memoryStorage').start();
      unloadPage();

      expect(window.sessionStorage.getItem(handoverKey)).toBeNull();
    });

    it('should not hand over a queue that moved to memory because the storage was full', () => {
      const page = createPage();
      page.start();
      (page.store as Store).swapQueueStoreToInMemoryEngine();
      defaultLocalStorage.clear();
      unloadPage();

      expect(window.sessionStorage.getItem(handoverKey)).toBeNull();
    });

    it('should do nothing when another tab has taken over the queue', () => {
      const firstPage = createPage();
      firstPage.start();
      firstPage.addItem('a');
      leave(firstPage);
      defaultLocalStorage.removeItem(`test.${firstPage.id}.${QueueStatuses.ACK}`);

      const nextPage = createPage();
      nextPage.start();

      expect(sentBy(nextPage)).toEqual([]);
    });

    it('should not send the events twice when a duplicated tab has the same saved ID', () => {
      const firstPage = createPage({ maxItems: 1 });
      firstPage.start();
      firstPage.addItem('a');
      firstPage.addItem('b');
      leave(firstPage);

      const nextPage = createPage();
      nextPage.start();
      window.sessionStorage.setItem(handoverKey, firstPage.id);
      const duplicatedTab = createPage();
      duplicatedTab.start();

      expect(sentBy(nextPage).sort()).toEqual(['a', 'b']);
      expect(sentBy(duplicatedTab)).toEqual([]);
    });

    it('should not send the events twice when another tab has just taken over the queue', () => {
      const firstPage = createPage({ maxItems: 1 });
      firstPage.start();
      firstPage.addItem('a');
      leave(firstPage);

      window.sessionStorage.clear();
      const otherTab = createPage();
      jest.advanceTimersByTime(otherTab.timeouts.reclaimTimeout);
      otherTab.start();
      jest.advanceTimersByTime(otherTab.timeouts.reclaimWait * 2);
      expect(sentBy(otherTab)).toEqual(['a']);

      window.sessionStorage.setItem(handoverKey, firstPage.id);
      const nextPage = createPage();
      nextPage.start();
      expect(sentBy(nextPage)).toEqual([]);
    });

    it('should keep the events in the storage when it has no space for a second copy', () => {
      const firstPage = createPage();
      firstPage.start();
      firstPage.setStorageEntry('queue', [
        {
          item: 'x'.repeat(24000),
          id: 'a',
          type: 'Single',
          attemptNumber: 1,
          time: schedule.now() + 60000,
          retryReason: 'server-429',
        },
      ] as QueueItem[]);
      leave(firstPage);

      const setItem = defaultLocalStorage.setItem.bind(defaultLocalStorage);
      const getUsed = () =>
        defaultLocalStorage
          .keys()
          .reduce((sum, key) => sum + key.length + (localStorage.getItem(key) ?? '').length, 0);
      const limit = getUsed() + 1000;
      const storageSpy = jest
        .spyOn(defaultLocalStorage, 'setItem')
        .mockImplementation((key, value) => {
          if (getUsed() + JSON.stringify(value).length > limit) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
          setItem(key, value);
        });

      try {
        const nextPage = createPage();
        nextPage.start();
        jest.advanceTimersByTime(100);

        expect(defaultLocalStorage.getItem(`test.${nextPage.id}.queue`)).toEqual([
          expect.objectContaining({ id: 'a' }),
        ]);
      } finally {
        storageSpy.mockRestore();
      }
    });

    it.each([
      ['take over the queue in the first check of another tab', 'reclaimStart', 0.5, true],
      ['leave the queue to another tab in its last check', 'reclaimEnd', 1.5, false],
    ])('should %s', (_, mark, waits, isTaken) => {
      const firstPage = createPage({ maxItems: 1 });
      firstPage.start();
      firstPage.addItem('a');
      leave(firstPage);

      // sessionStorage is not shared between tabs
      window.sessionStorage.clear();
      const otherTab = createPage();
      jest.advanceTimersByTime(otherTab.timeouts.reclaimTimeout);
      otherTab.start();
      jest.advanceTimersByTime(otherTab.timeouts.reclaimWait * waits);
      expect(defaultLocalStorage.getItem(`test.${firstPage.id}.${mark}`)).toBe(otherTab.id);

      window.sessionStorage.setItem(handoverKey, firstPage.id);
      const nextPage = createPage();
      nextPage.start();
      jest.advanceTimersByTime(otherTab.timeouts.reclaimWait * 2);

      expect(sentBy(nextPage)).toEqual(isTaken ? ['a'] : []);
      expect(sentBy(otherTab)).toEqual(isTaken ? [] : ['a']);
    });

    it('should not be held up by a tab that checked on the queue before the page was left', () => {
      const firstPage = createPage({ maxItems: 1 });
      firstPage.start();
      firstPage.addItem('a');
      firstPage.setStorageEntry('reclaimEnd', 'other-tab');
      leave(firstPage);

      const nextPage = createPage();
      nextPage.start();
      expect(sentBy(nextPage)).toEqual(['a']);
    });

    it('should not take over a queue that an older SDK version is still clearing', () => {
      const firstPage = createPage({ maxItems: 1 });
      firstPage.start();
      firstPage.addItem('a');
      leave(firstPage);
      ['inProgress', 'queue'].forEach(entry =>
        defaultLocalStorage.removeItem(`test.${firstPage.id}.${entry}`),
      );
      defaultLocalStorage.setItem(`test.${firstPage.id}.batchQueue`, [{ item: 'b', id: 'b' }]);

      const nextPage = createPage();
      nextPage.start();
      expect(sentBy(nextPage)).toEqual([]);
    });

    it('should wait as usual when its own queue is in memory because the storage is full', () => {
      const firstPage = createPage({ maxItems: 1 });
      firstPage.start();
      firstPage.addItem('a');
      leave(firstPage);

      const storageSpy = jest.spyOn(defaultLocalStorage, 'setItem').mockImplementation(() => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      });
      try {
        const nextPage = createPage();
        nextPage.start();
        expect(sentBy(nextPage)).toEqual([]);
        expect(defaultLocalStorage.getItem(`test.${firstPage.id}.inProgress`)).not.toBeNull();
      } finally {
        storageSpy.mockRestore();
      }
    });

    it('should leave the queue in localStorage when its own queue is in sessionStorage', () => {
      const firstPage = createPage({ maxItems: 1 });
      firstPage.start();
      firstPage.addItem('a');
      leave(firstPage);

      const nextPage = createPage({}, 'sessionStorage');
      nextPage.start();
      expect(sentBy(nextPage)).toEqual([]);
      expect(defaultLocalStorage.getItem(`test.${firstPage.id}.inProgress`)).not.toBeNull();
    });

    it('should wait as usual when sessionStorage is not available', () => {
      const storageSpy = jest.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
        throw new DOMException('Blocked', 'SecurityError');
      });

      try {
        const firstPage = createPage();
        firstPage.start();
        firstPage.addItem('a');
        leave(firstPage);

        const nextPage = createPage();
        nextPage.start();
        expect(sentBy(nextPage)).toEqual([]);

        const { reclaimTimeout, reclaimTimer, reclaimWait } = nextPage.timeouts;
        jest.advanceTimersByTime(reclaimTimeout + reclaimTimer + reclaimWait * 2);
        expect(sentBy(nextPage)).toEqual(['a']);
      } finally {
        storageSpy.mockRestore();
      }
    });

    describe('when the browser restores the page from memory', () => {
      const restore = () => {
        setVisibility('visible');
        window.dispatchEvent(new Event('pageshow'));
      };

      it('should carry on with a new queue, and take over the one it left', () => {
        const page = createPage({ maxItems: 1 });
        page.start();
        page.addItem('a');
        page.addItem('b');
        const { id } = page;
        unloadPage();

        restore();
        page.addItem('c');
        jest.advanceTimersByTime(100);

        expect(page.id).not.toBe(id);
        expect(sentBy(page)).toHaveLength(2);
        expect(waitingIn(page)).toHaveLength(2);
        expect(waitingIn(page)[1]).toBe('c');
      });

      it('should send the events of the page in between first, even if they show up late', () => {
        const page = createPage({ maxItems: 1 });
        page.start();
        unloadPage();
        window.sessionStorage.removeItem(handoverKey);
        const pageInBetween = createPage();
        pageInBetween.start();
        pageInBetween.addItem('b');
        leave(pageInBetween);
        const id = window.sessionStorage.getItem(handoverKey) as string;
        window.sessionStorage.removeItem(handoverKey);

        restore();
        page.addItem('a');
        jest.advanceTimersByTime(50);
        window.sessionStorage.setItem(handoverKey, id);
        jest.advanceTimersByTime(50);

        expect(sentBy(page)).toEqual(['b']);
        expect(waitingIn(page)).toEqual(['a']);
      });

      it('should start anew before the listeners of the site, even if the page is still hidden', () => {
        let page: RetryQueue;
        const siteListener = () => page.addItem('b');
        window.addEventListener('pageshow', siteListener);
        try {
          page = createPage();
          page.start();
          const { id } = page;
          unloadPage();

          window.dispatchEvent(new Event('pageshow'));
          expect(page.id).not.toBe(id);
          expect(sentBy(page)).toEqual([]);

          jest.advanceTimersByTime(100);
          expect(sentBy(page)).toEqual(['b']);
        } finally {
          window.removeEventListener('pageshow', siteListener);
        }
      });

      it('should send the events it takes over as an accessible page again', () => {
        const page = createPage({ batch: { enabled: true } });
        page.start();
        page.addItem('a');
        unloadPage();

        restore();
        jest.advanceTimersByTime(100);

        const infos = (page.processQueueCb as jest.Mock).mock.calls.map(
          ([, , { isPageAccessible }]) => isPageAccessible,
        );
        expect(infos).toEqual([false, true]);
      });

      it('should keep the events for other pages when it goes away again at once', () => {
        const page = createPage();
        page.start();
        unloadPage();
        window.sessionStorage.removeItem(handoverKey);

        restore();
        page.addItem('a');
        expect(sentBy(page)).toEqual([]);
        leave(page);
        jest.clearAllTimers();

        const otherPage = createPage();
        otherPage.start();
        jest.advanceTimersByTime(15000);
        expect(sentBy(otherPage)).toEqual(['a']);
      });

      it('should not retry a request of the queue that another page has taken over', () => {
        const page = createPage();
        page.start();
        page.addItem('a');
        const done = (page.processQueueCb as jest.Mock).mock.calls[0][1] as DoneCallback;
        unloadPage();
        window.sessionStorage.removeItem(handoverKey);

        restore();
        jest.advanceTimersByTime(100);
        done(new Error('aborted'));

        expect(waitingIn(page)).toEqual([]);
      });

      it('should not start a queue that was not running', () => {
        const page = createPage();
        page.addItem('a');
        const { id } = page;
        unloadPage();

        restore();
        jest.advanceTimersByTime(100);

        expect(page.id).toBe(id);
        expect(sentBy(page)).toEqual([]);
      });
    });
  });

  describe('sequential delivery', () => {
    const DELAY = 1000;
    let requests: {
      items: QueueItemData;
      done: DoneCallback;
      info: { retryAttemptNumber: number };
    }[];

    const createQueue = (options = {}) => {
      requests = [];
      const sequentialQueue = new RetryQueue(
        'test-sequential',
        { sequentialDelivery: true, minRetryDelay: DELAY, backoffJitter: 0, ...options },
        jest.fn((items, done, info) => requests.push({ items, done, info })),
        defaultStoreManager,
        undefined,
        defaultLogger,
      );
      sequentialQueue.schedule = schedule;
      return sequentialQueue;
    };
    const add = (target: RetryQueue, items: string[]) =>
      items.forEach(item => target.addItem(item));
    const getSent = () => requests.map(({ items }) => items);
    const getLast = () => requests[requests.length - 1]!;
    const succeed = () => {
      getLast().done();
      jest.advanceTimersByTime(0);
    };
    const fail = (retryReason = 'server-503') => {
      getLast().done(new Error('failed'), { retryReason });
      jest.advanceTimersByTime(0);
    };
    const getItems = (target: RetryQueue, key = 'queue') =>
      (target.getStorageEntry(key) as QueueItem[]).map(({ item }) => item);
    const createDonor = (entries: Record<string, unknown>) => {
      const donor = new Store(
        {
          name: 'test-sequential',
          id: 'donor',
          validKeys: QueueStatuses,
          errorHandler: defaultStoreManager.errorHandler,
          logger: defaultStoreManager.logger,
        },
        defaultLocalStorage,
        defaultPluginsManager,
      );
      Object.entries(entries).forEach(([key, value]) => donor.set(key, value));
      return donor;
    };

    let sequentialQueue: RetryQueue;

    afterEach(() => {
      sequentialQueue.stop();
      (globalThis as typeof window).sessionStorage.clear();
    });

    it('should send one request at a time, in order', () => {
      sequentialQueue = createQueue();
      sequentialQueue.start();
      add(sequentialQueue, ['a', 'b', 'c']);
      jest.advanceTimersByTime(60000);
      expect(getSent()).toEqual(['a']);

      succeed();
      expect(getSent()).toEqual(['a', 'b']);
      succeed();
      expect(getSent()).toEqual(['a', 'b', 'c']);
    });

    it('should retry a failed item before the next ones, also when it is due later than them', () => {
      sequentialQueue = createQueue();
      sequentialQueue.start();
      add(sequentialQueue, ['a', 'b']);
      fail();
      add(sequentialQueue, ['c']);

      jest.advanceTimersByTime(DELAY - 1);
      expect(getSent()).toEqual(['a']);
      expect(getItems(sequentialQueue)).toEqual(['a', 'b', 'c']);
      jest.advanceTimersByTime(1);
      expect(getSent()).toEqual(['a', 'a']);
      succeed();
      succeed();
      expect(getSent()).toEqual(['a', 'a', 'b', 'c']);
    });

    it('should go on with the next item after the last attempt', () => {
      sequentialQueue = createQueue({ maxAttempts: 0 });
      sequentialQueue.start();
      add(sequentialQueue, ['a', 'b']);
      fail();

      expect(getSent()).toEqual(['a', 'b']);
    });

    it('should retry a failed batch unchanged', () => {
      sequentialQueue = createQueue({ batch: { enabled: true, maxItems: 2 } });
      sequentialQueue.start();
      add(sequentialQueue, ['a', 'b', 'c', 'd', 'e']);
      fail();
      jest.advanceTimersByTime(DELAY);
      succeed();

      expect(getSent()).toEqual([
        ['a', 'b'],
        ['a', 'b'],
        ['c', 'd'],
      ]);
      expect(getItems(sequentialQueue, 'batchQueue')).toEqual(['e']);
    });

    it('should not batch a single item that failed', () => {
      sequentialQueue = createQueue({ batch: { enabled: true, maxItems: 2 } });
      sequentialQueue.start();
      add(sequentialQueue, ['b']);
      sequentialQueue.reclaim(
        createDonor({ queue: [{ item: 'a', attemptNumber: 0, id: 'a' }] }),
        true,
      );
      fail();

      expect(getItems(sequentialQueue)).toEqual(['a']);
      expect(getItems(sequentialQueue, 'batchQueue')).toEqual(['b']);
    });

    describe('when the browser is back online', () => {
      it('should retry the first item at once if its last attempt got no response', () => {
        sequentialQueue = createQueue();
        sequentialQueue.start();
        add(sequentialQueue, ['a', 'b']);
        fail('server-0');
        sequentialQueue.retryNow();

        expect(getSent()).toEqual(['a', 'a']);
      });

      it('should wait if the server answered the first item, whatever is behind it', () => {
        sequentialQueue = createQueue();
        sequentialQueue.reclaim(
          createDonor({
            queue: [
              {
                item: 'a',
                attemptNumber: 1,
                time: schedule.now() + DELAY,
                lastAttemptedAt: schedule.now(),
                id: 'a',
                retryReason: 'server-503',
              },
              {
                item: 'b',
                attemptNumber: 1,
                time: schedule.now() + DELAY,
                lastAttemptedAt: schedule.now(),
                id: 'b',
                retryReason: 'server-0',
              },
            ],
          }),
        );
        sequentialQueue.start();
        sequentialQueue.retryNow();
        expect(getSent()).toEqual([]);
        expect(getItems(sequentialQueue)).toEqual(['a', 'b']);

        jest.advanceTimersByTime(DELAY);
        succeed();
        expect(getSent()).toEqual(['a', 'b']);
      });
    });

    describe('when it takes over another queue', () => {
      const entries = {
        inProgress: { id: { item: 'a', attemptNumber: 0, time: 0, lastAttemptedAt: 0 } },
        queue: [{ item: 'b', attemptNumber: 0, time: 0, id: 'b' }],
        batchQueue: [{ item: 'c', attemptNumber: 0, time: 0, id: 'c' }],
        ack: 0,
      };

      it('should put the items of the previous page of the same tab before its own', () => {
        sequentialQueue = createQueue();
        createDonor(entries);
        (globalThis as typeof window).sessionStorage.setItem('test-sequential.handover', 'donor');
        add(sequentialQueue, ['d']);
        sequentialQueue.start();
        [1, 2, 3].forEach(succeed);

        expect(getSent()).toEqual(['a', 'b', 'c', 'd']);
      });

      it('should put the items of any other tab after its own, even if they are older', () => {
        jest.setSystemTime(5000);
        sequentialQueue = createQueue();
        add(sequentialQueue, ['d', 'e']);
        sequentialQueue.start();
        sequentialQueue.reclaim(createDonor(entries));
        fail();
        jest.advanceTimersByTime(DELAY);
        [1, 2, 3, 4].forEach(succeed);

        expect(getSent()).toEqual(['d', 'd', 'e', 'a', 'b', 'c']);
      });

      it('should make its own events wait for a retry that the server answered', () => {
        sequentialQueue = createQueue();
        createDonor({
          queue: [
            {
              item: 'a',
              attemptNumber: 1,
              time: schedule.now() + DELAY,
              lastAttemptedAt: schedule.now(),
              id: 'a',
              retryReason: 'server-503',
            },
          ],
          ack: 0,
        });
        (globalThis as typeof window).sessionStorage.setItem('test-sequential.handover', 'donor');
        sequentialQueue.start();
        add(sequentialQueue, ['b']);
        jest.advanceTimersByTime(DELAY - 1);
        expect(getSent()).toEqual([]);

        jest.advanceTimersByTime(1);
        succeed();
        expect(getSent()).toEqual(['a', 'b']);
      });
    });

    describe('when there are more waiting events than maxItems', () => {
      it('should drop the oldest ones', () => {
        sequentialQueue = createQueue({ maxItems: 2 });
        sequentialQueue.start();
        add(sequentialQueue, ['a', 'b', 'c', 'd']);

        expect(getSent()).toEqual(['a']);
        expect(getItems(sequentialQueue)).toEqual(['c', 'd']);
      });

      it('should drop a failed item if newer ones fill the queue, and go on with the next one', () => {
        sequentialQueue = createQueue({ maxItems: 2 });
        sequentialQueue.start();
        add(sequentialQueue, ['a', 'b', 'c']);
        fail();

        expect(getSent()).toEqual(['a', 'b']);
        expect(getItems(sequentialQueue)).toEqual(['c']);
      });

      it('should count the events inside batches', () => {
        sequentialQueue = createQueue({ maxItems: 5, batch: { enabled: true, maxItems: 3 } });
        add(sequentialQueue, ['a', 'b', 'c', 'd', 'e', 'f', 'g']);

        expect(getItems(sequentialQueue)).toEqual([['c'], ['d', 'e', 'f']]);
        expect(getItems(sequentialQueue, 'batchQueue')).toEqual(['g']);
      });

      it('should drop from the unfinished batch when nothing else is waiting', () => {
        sequentialQueue = createQueue({ maxItems: 2, batch: { enabled: true, maxItems: 10 } });
        add(sequentialQueue, ['a', 'b', 'c']);

        expect(getItems(sequentialQueue, 'batchQueue')).toEqual(['b', 'c']);
      });

      it('should drop the oldest ones after a takeover', () => {
        sequentialQueue = createQueue({ maxItems: 2 });
        sequentialQueue.start();
        add(sequentialQueue, ['in flight', 'c']);
        sequentialQueue.reclaim(
          createDonor({
            queue: ['a', 'b'].map(item => ({ item, attemptNumber: 0, time: 0, id: item })),
          }),
          true,
        );

        expect(getItems(sequentialQueue)).toEqual(['b', 'c']);
      });
    });
  });

  it('should log an error when another running queue already uses the same name', () => {
    // Two running queues sharing a name reclaim each other's items. See SDK-5473.
    const loggerErrorSpy = jest.spyOn(defaultLogger, 'error').mockImplementation();

    queue.start();

    const collidingQueue = new RetryQueue(
      'test',
      {},
      jest.fn(),
      defaultStoreManager,
      undefined,
      defaultLogger,
    );

    try {
      collidingQueue.start();

      expect(loggerErrorSpy).toHaveBeenCalledWith(expect.stringContaining('test'));
    } finally {
      collidingQueue.stop();
      loggerErrorSpy.mockRestore();
    }
  });

  it('should keep the name registered while another queue still holds it', () => {
    const loggerErrorSpy = jest.spyOn(defaultLogger, 'error').mockImplementation();

    queue.start();

    const secondQueue = new RetryQueue(
      'test',
      {},
      jest.fn(),
      defaultStoreManager,
      undefined,
      defaultLogger,
    );

    try {
      secondQueue.start();
      // The blocked queue releasing the name must not hand it to a third queue
      // while the original is still running.
      secondQueue.stop();
      loggerErrorSpy.mockClear();

      const thirdQueue = new RetryQueue(
        'test',
        {},
        jest.fn(),
        defaultStoreManager,
        undefined,
        defaultLogger,
      );
      thirdQueue.start();

      expect(loggerErrorSpy).toHaveBeenCalledWith(expect.stringContaining('test'));
      thirdQueue.stop();
    } finally {
      loggerErrorSpy.mockRestore();
    }
  });

  it('should leave a donor queue alone when its reclaim marker cannot be written', () => {
    // If the donor's storage is full, the marker write fails. Starting the handshake
    // anyway risks losing the donor's entries when the scheduled task is abandoned,
    // so the attempt is skipped and the entries stay discoverable. See SDK-5473.
    const donorId = 'full-donor';
    const donor = new Store(
      {
        name: 'test',
        id: donorId,
        validKeys: QueueStatuses,
        errorHandler: defaultStoreManager.errorHandler,
        logger: defaultStoreManager.logger,
      },
      defaultLocalStorage,
      defaultPluginsManager,
    );
    donor.set(donor.validKeys.ACK as string, 0); // fake timers start at time 0
    donor.set(donor.validKeys.QUEUE as string, [
      { item: 'donor-item', time: 0, attemptNumber: 0, type: 'Single' },
    ]);

    // The donor's storage is full, so writing the marker throws. Without an opt-out
    // the donor's handle would fall back to memory and drop its durable copy, which
    // a later scan can no longer find.
    const originalSetItem = defaultLocalStorage.setItem;
    defaultLocalStorage.setItem = (key: string, value: any) => {
      if (key.endsWith(`${donorId}.${QueueStatuses.RECLAIM_START}`)) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      return originalSetItem.call(defaultLocalStorage, key, value);
    };

    // Capture the handle findOtherQueues builds for the donor.
    const originalSetStore = defaultStoreManager.setStore;
    const donorHandles: Store[] = [];
    defaultStoreManager.setStore = (config: any) => {
      const created = originalSetStore(config) as Store;
      if (config.id === donorId) {
        donorHandles.push(created);
      }
      return created;
    };

    try {
      jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);
      queue.start();
      jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);

      expect(donorHandles.length).toBeGreaterThan(0);
      expect((donorHandles[0] as Store).engine).toStrictEqual(defaultLocalStorage);
      expect(queue.processQueueCb).not.toHaveBeenCalled();
      expect(defaultLocalStorage.getItem(`test.${donorId}.${QueueStatuses.QUEUE}`)).not.toBeNull();
    } finally {
      defaultStoreManager.setStore = originalSetStore;
      defaultLocalStorage.setItem = originalSetItem;
    }
  });

  it('should reclaim from the handle it discovered after that handle swaps engines', () => {
    // A localStorage quota error during the reclaim handshake swaps the donor's
    // handle to the in-memory engine and drops its durable copy. Reclaim must read
    // that handle rather than building a fresh localStorage store, which would find
    // nothing and silently lose the donor's events. See SDK-5473.
    const donorId = 'swapped-donor';
    const donor = new Store(
      {
        name: 'test',
        id: donorId,
        validKeys: QueueStatuses,
        errorHandler: defaultStoreManager.errorHandler,
        logger: defaultStoreManager.logger,
      },
      defaultLocalStorage,
      defaultPluginsManager,
    );
    donor.set(donor.validKeys.ACK as string, 0); // fake timers start at time 0
    donor.set(donor.validKeys.QUEUE as string, [
      {
        item: 'donor-item',
        time: 0,
        attemptNumber: 0,
        type: 'Single',
      },
    ]);

    // tryReclaim's first write to the donor's handle is where the quota error lands
    // in production. Emulate Store.set's quota path there: swap the handle to the
    // in-memory engine and drop its durable copy.
    const originalSetStore = defaultStoreManager.setStore;
    let swapped = false;
    defaultStoreManager.setStore = (config: any) => {
      const created = originalSetStore(config) as Store;

      if (config.id === donorId && !swapped) {
        const originalSet = created.set;
        created.set = (key: string, value: any) => {
          if (!swapped) {
            swapped = true;
            created.swapQueueStoreToInMemoryEngine();
            Object.values(QueueStatuses).forEach(statusKey => {
              defaultLocalStorage.removeItem(`test.${donorId}.${statusKey}`);
            });
          }
          originalSet(key, value);
        };
      }

      return created;
    };

    try {
      jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);
      queue.start();
      jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);

      expect(swapped).toBe(true);
      expect(queue.processQueueCb).toHaveBeenCalledWith(
        'donor-item',
        expect.any(Function),
        expect.objectContaining({ reclaimed: true }),
      );
    } finally {
      defaultStoreManager.setStore = originalSetStore;
    }
  });

  it('should take over an in-progress task if a queue is abandoned', () => {
    // set up a fake queue
    const foundQueue = new Store(
      {
        name: 'test',
        id: 'fake-id',
        validKeys: QueueStatuses,
        errorHandler: defaultStoreManager.errorHandler,
        logger: defaultStoreManager.logger,
      },
      defaultLocalStorage,
      defaultPluginsManager,
    );
    foundQueue.set(foundQueue.validKeys.ACK as string, -15000);
    foundQueue.set(foundQueue.validKeys.IN_PROGRESS as string, {
      'task-id-1': {
        item: 'a',
        time: 0,
        attemptNumber: 0,
        type: 'Single',
      },
      'task-id-2': {
        item: ['b', 'c'],
        time: 0,
        attemptNumber: 0,
        type: 'Batch',
      },
      'task-id-3': {
        item: ['d', 'e'],
        time: 0,
        attemptNumber: 0,
      },
      'task-id-4': {
        item: 'f',
        time: 0,
        attemptNumber: 0,
      },
    });

    // wait for the queue to expire
    jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);

    queue.start();

    // wait long enough for the other queue to expire and be reclaimed
    jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);

    expect(queue.processQueueCb).toHaveBeenCalledTimes(4);
    expect(queue.processQueueCb).toHaveBeenNthCalledWith(1, 'a', expect.any(Function), {
      retryAttemptNumber: 1,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
    expect(queue.processQueueCb).toHaveBeenNthCalledWith(2, ['b', 'c'], expect.any(Function), {
      retryAttemptNumber: 1,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
    expect(queue.processQueueCb).toHaveBeenNthCalledWith(3, ['d', 'e'], expect.any(Function), {
      retryAttemptNumber: 1,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
    expect(queue.processQueueCb).toHaveBeenNthCalledWith(4, 'f', expect.any(Function), {
      retryAttemptNumber: 1,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
  });

  it('should take over a batch queued task if a queue is abandoned', () => {
    const batchQueue = new RetryQueue(
      'test',
      { batch: { maxItems: 2, enabled: true } },
      jest.fn(),
      defaultStoreManager,
    );

    // a wild queue of interest appears
    const foundQueue = new Store(
      {
        name: 'test',
        id: 'fake-id',
        validKeys: QueueStatuses,
        errorHandler: defaultStoreManager.errorHandler,
        logger: defaultStoreManager.logger,
      },
      defaultLocalStorage,
      defaultPluginsManager,
    );
    foundQueue.set(foundQueue.validKeys.ACK as string, 0); // fake timers starts at time 0
    foundQueue.set(foundQueue.validKeys.BATCH_QUEUE as string, [
      {
        item: 'a',
        time: 0,
        attemptNumber: 0,
        type: 'Single',
      },
      {
        item: 'b',
        time: 0,
        attemptNumber: 0,
      },
    ]);

    // wait for the queue to expire
    jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);

    batchQueue.start();

    // wait long enough for the other queue to expire and be reclaimed
    jest.advanceTimersByTime(
      batchQueue.timeouts.reclaimTimer + batchQueue.timeouts.reclaimWait * 2,
    );

    expect(batchQueue.processQueueCb).toHaveBeenCalledWith(['a', 'b'], expect.any(Function), {
      retryAttemptNumber: 0,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
  });

  it('should take over a batch queued task to main queue if a queue is abandoned', () => {
    // a wild queue of interest appears
    const foundQueue = new Store(
      {
        name: 'test',
        id: 'fake-id',
        validKeys: QueueStatuses,
        errorHandler: defaultStoreManager.errorHandler,
        logger: defaultStoreManager.logger,
      },
      defaultLocalStorage,
      defaultPluginsManager,
    );
    foundQueue.set(foundQueue.validKeys.ACK as string, 0); // fake timers starts at time 0
    foundQueue.set(foundQueue.validKeys.BATCH_QUEUE as string, [
      {
        item: 'a',
        time: 0,
        attemptNumber: 0,
        type: 'Single',
      },
      {
        item: 'b',
        time: 0,
        attemptNumber: 0,
      },
    ]);

    // wait for the queue to expire
    jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);

    queue.start();

    // wait long enough for the other queue to expire and be reclaimed
    jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);

    expect(queue.processQueueCb).toHaveBeenNthCalledWith(1, 'a', expect.any(Function), {
      retryAttemptNumber: 0,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
    expect(queue.processQueueCb).toHaveBeenNthCalledWith(2, 'b', expect.any(Function), {
      retryAttemptNumber: 0,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
  });

  it('should deduplicate ids when reclaiming abandoned queue tasks', () => {
    // set up a fake queue
    const foundQueue = new Store(
      {
        name: 'test',
        id: 'fake-id',
        validKeys: QueueStatuses,
        errorHandler: defaultStoreManager.errorHandler,
        logger: defaultStoreManager.logger,
      },
      defaultLocalStorage,
      defaultPluginsManager,
    );
    foundQueue.set(foundQueue.validKeys.ACK as string, -15000);
    foundQueue.set(foundQueue.validKeys.QUEUE as string, [
      {
        item: 'a',
        time: 0,
        attemptNumber: 0,
        id: '123',
      },
      {
        item: 'a',
        time: 0,
        attemptNumber: 0,
        id: '123',
      },
    ]);

    // wait for the queue to expire
    jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);

    queue.start();

    // wait long enough for the other queue to expire and be reclaimed
    jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);

    expect(queue.processQueueCb).toHaveBeenCalledTimes(1);
    expect(queue.processQueueCb).toHaveBeenCalledWith('a', expect.any(Function), {
      retryAttemptNumber: 0,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
  });

  it('should deduplicate ids when reclaiming abandoned in-progress tasks', () => {
    // set up a fake queue
    const foundQueue = new Store(
      {
        name: 'test',
        id: 'fake-id',
        validKeys: QueueStatuses,
        errorHandler: defaultStoreManager.errorHandler,
        logger: defaultStoreManager.logger,
      },
      defaultLocalStorage,
      defaultPluginsManager,
    );
    foundQueue.set(foundQueue.validKeys.ACK as string, -15000);
    foundQueue.set(foundQueue.validKeys.IN_PROGRESS as string, {
      'task-id-0': {
        item: 'a',
        time: 0,
        attemptNumber: 0,
        id: '123',
      },
      'task-id-1': {
        item: 'a',
        time: 0,
        attemptNumber: 0,
        id: '123',
      },
    });

    // wait for the queue to expire
    jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);

    queue.start();

    // wait long enough for the other queue to expire and be reclaimed
    jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);

    expect(queue.processQueueCb).toHaveBeenCalledTimes(1);
    expect(queue.processQueueCb).toHaveBeenCalledWith('a', expect.any(Function), {
      retryAttemptNumber: 1,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
  });

  it('should deduplicate ids when reclaiming abandoned batch queue tasks', () => {
    // set up a fake queue
    const foundQueue = new Store(
      {
        name: 'test',
        id: 'fake-id',
        validKeys: QueueStatuses,
        errorHandler: defaultStoreManager.errorHandler,
        logger: defaultStoreManager.logger,
      },
      defaultLocalStorage,
      defaultPluginsManager,
    );
    foundQueue.set(foundQueue.validKeys.ACK as string, -15000);
    foundQueue.set(foundQueue.validKeys.BATCH_QUEUE as string, [
      {
        item: 'a',
        time: 0,
        attemptNumber: 0,
        id: '123',
      },
      {
        item: 'b',
        time: 0,
        attemptNumber: 0,
        id: '123',
      },
    ]);

    // wait for the queue to expire
    jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);

    queue.start();

    // wait long enough for the other queue to expire and be reclaimed
    jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);

    expect(queue.processQueueCb).toHaveBeenCalledTimes(1);
    expect(queue.processQueueCb).toHaveBeenCalledWith('a', expect.any(Function), {
      retryAttemptNumber: 0,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
  });

  it('should deduplicate ids when reclaiming abandoned batch, in-progress and queue tasks', () => {
    // set up a fake queue
    const foundQueue = new Store(
      {
        name: 'test',
        id: 'fake-id',
        validKeys: QueueStatuses,
        errorHandler: defaultStoreManager.errorHandler,
        logger: defaultStoreManager.logger,
      },
      defaultLocalStorage,
      defaultPluginsManager,
    );
    foundQueue.set(foundQueue.validKeys.ACK as string, -15000);
    foundQueue.set(foundQueue.validKeys.IN_PROGRESS as string, {
      'task-id-0': {
        item: 'a',
        time: 0,
        attemptNumber: 0,
        id: '123',
      },
      'task-id-1': {
        item: 'b',
        time: 0,
        attemptNumber: 0,
        id: '456',
      },
    });

    foundQueue.set(foundQueue.validKeys.QUEUE as string, [
      {
        item: 'a',
        time: 0,
        attemptNumber: 0,
        id: '123',
      },
      {
        item: 'b',
        time: 0,
        attemptNumber: 0,
        id: '456',
      },
    ]);

    foundQueue.set(foundQueue.validKeys.BATCH_QUEUE as string, [
      {
        item: 'c',
        time: 0,
        attemptNumber: 0,
        id: '789',
      },
      {
        item: 'a',
        time: 0,
        attemptNumber: 0,
        id: '123',
      },
    ]);

    // wait for the queue to expire
    jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);

    queue.start();

    // wait long enough for the other queue to expire and be reclaimed
    jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);

    expect(queue.processQueueCb).toHaveBeenCalledTimes(3);
    expect(queue.processQueueCb).toHaveBeenCalledWith('c', expect.any(Function), {
      retryAttemptNumber: 0,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
    expect(queue.processQueueCb).toHaveBeenCalledWith('a', expect.any(Function), {
      // The in-progress copy is kept, as that request may have been sent
      retryAttemptNumber: 1,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
    expect(queue.processQueueCb).toHaveBeenCalledWith('b', expect.any(Function), {
      retryAttemptNumber: 1,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
  });

  it('should not deduplicate tasks when ids are not set during reclaim', () => {
    // set up a fake queue
    const foundQueue = new Store(
      {
        name: 'test',
        id: 'fake-id',
        validKeys: QueueStatuses,
        errorHandler: defaultStoreManager.errorHandler,
        logger: defaultStoreManager.logger,
      },
      defaultLocalStorage,
      defaultPluginsManager,
    );
    foundQueue.set(foundQueue.validKeys.ACK as string, -15000);
    foundQueue.set(foundQueue.validKeys.IN_PROGRESS as string, {
      'task-id-0': {
        item: 'a',
        time: 0,
        attemptNumber: 0,
      },
      'task-id-1': {
        item: 'a',
        time: 0,
        attemptNumber: 0,
      },
    });

    foundQueue.set(foundQueue.validKeys.QUEUE as string, [
      {
        item: 'a',
        time: 0,
        attemptNumber: 0,
      },
      {
        item: 'a',
        time: 0,
        attemptNumber: 0,
      },
    ]);

    // wait for the queue to expire
    jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);

    queue.start();

    // wait long enough for the other queue to expire and be reclaimed
    jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);

    expect(queue.processQueueCb).toHaveBeenCalledTimes(4);
    expect(queue.processQueueCb).toHaveBeenCalledWith('a', expect.any(Function), {
      retryAttemptNumber: 0,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
  });

  it('should take over multiple tasks if a queue is abandoned', () => {
    // set up a fake queue
    const foundQueue = new Store(
      {
        name: 'test',
        id: 'fake-id',
        validKeys: QueueStatuses,
        errorHandler: defaultStoreManager.errorHandler,
        logger: defaultStoreManager.logger,
      },
      defaultLocalStorage,
      defaultPluginsManager,
    );
    foundQueue.set(foundQueue.validKeys.ACK as string, -15000);
    foundQueue.set(foundQueue.validKeys.QUEUE as string, [
      {
        item: 'a',
        time: 0,
        attemptNumber: 0,
      },
    ]);
    foundQueue.set(foundQueue.validKeys.IN_PROGRESS as string, {
      'task-id': {
        item: 'b',
        time: 1,
        attemptNumber: 0,
      },
    });
    foundQueue.set(foundQueue.validKeys.BATCH_QUEUE as string, {
      'task-id2': {
        item: 'c',
        time: 1,
        attemptNumber: 0,
      },
    });

    // wait for the queue to expire
    jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);

    queue.start();

    // wait long enough for the other queue to expire and be reclaimed
    jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);

    expect(queue.processQueueCb).toHaveBeenCalledTimes(3);
    expect(queue.processQueueCb).toHaveBeenNthCalledWith(2, 'a', expect.any(Function), {
      retryAttemptNumber: 0,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
    expect(queue.processQueueCb).toHaveBeenNthCalledWith(1, 'b', expect.any(Function), {
      retryAttemptNumber: 1,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
    expect(queue.processQueueCb).toHaveBeenNthCalledWith(3, 'c', expect.any(Function), {
      retryAttemptNumber: 0,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
    });
  });

  describe('when a batch fills up during the reclaim', () => {
    const batchEntry = (item: string[], id: string) => ({
      item,
      time: 0,
      attemptNumber: 0,
      type: 'Batch',
      id,
    });
    const singleEntry = (item: string, id = item) => ({
      item,
      time: 0,
      attemptNumber: 0,
      type: 'Single',
      id,
    });

    const abandonQueue = (entries: Record<string, any>) => {
      const abandoned = new Store(
        {
          name: 'test',
          id: 'fake-id',
          validKeys: QueueStatuses,
          errorHandler: defaultStoreManager.errorHandler,
          logger: defaultStoreManager.logger,
        },
        defaultLocalStorage,
        defaultPluginsManager,
      );
      abandoned.set(QueueStatuses.ACK, -15000);
      Object.keys(entries).forEach(key => abandoned.set(key, entries[key]));
    };

    const startBatchingQueue = (processQueueCb: jest.Mock, maxItems?: number, maxSize?: number) => {
      queue = new RetryQueue(
        'test',
        { maxItems, batch: { enabled: true, maxItems: 2, maxSize } },
        processQueueCb,
        defaultStoreManager,
        undefined,
        defaultLogger,
        items => items.join('').length,
      );
      queue.schedule = schedule;
      queue.start();
    };

    const waitForReclaim = () =>
      jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);

    const getAttempts = () =>
      (queue.processQueueCb as jest.Mock).mock.calls.map(([item, , info]) => [
        item,
        info.retryAttemptNumber,
      ]);

    it('should not lose a batch that has to wait', () => {
      const pendingCallbacks: (() => void)[] = [];
      startBatchingQueue(
        jest.fn((item, done) => pendingCallbacks.push(done)),
        1, // only one request can be in progress
      );
      queue.addItem('own-1');
      queue.addItem('own-2');
      abandonQueue({ [QueueStatuses.BATCH_QUEUE]: [singleEntry('a'), singleEntry('b')] });
      waitForReclaim();
      expect(getAttempts()).toEqual([[['own-1', 'own-2'], 0]]);

      pendingCallbacks.forEach(done => done());
      jest.advanceTimersByTime(100);

      expect(getAttempts()).toEqual([
        [['own-1', 'own-2'], 0],
        [['a', 'b'], 0],
      ]);
    });

    it('should not lose either batch when an oversized item splits the unfinished batch', () => {
      const pendingCallbacks: (() => void)[] = [];
      startBatchingQueue(
        jest.fn((item, done) => pendingCallbacks.push(done)),
        1, // only one request can be in progress
        10,
      );
      queue.addItem('own-1');
      queue.addItem('own-2');
      const oversized = 'x'.repeat(11);
      abandonQueue({ [QueueStatuses.BATCH_QUEUE]: [singleEntry('a'), singleEntry(oversized)] });
      waitForReclaim();
      for (let n = 0; n < 3; n += 1) {
        pendingCallbacks.splice(0).forEach(done => done());
        jest.advanceTimersByTime(100);
      }

      expect(getAttempts()).toEqual([
        [['own-1', 'own-2'], 0],
        [['a'], 0],
        [[oversized], 0],
      ]);
      expect(queue.getStorageEntry(QueueStatuses.BATCH_QUEUE)).toEqual([]);
    });

    it('should not lose the retry of a batch that fails right away', () => {
      startBatchingQueue(
        jest.fn((item, done, info) =>
          done(info.retryAttemptNumber === 0 ? new Error('failed') : undefined),
        ),
      );
      abandonQueue({ [QueueStatuses.BATCH_QUEUE]: [singleEntry('a'), singleEntry('b')] });
      waitForReclaim();
      jest.advanceTimersByTime(queue.getDelay(1) + 100);

      expect(getAttempts()).toEqual([
        [['a', 'b'], 0],
        [['a', 'b'], 1],
      ]);
    });

    it('should carry on with the attempts of the single items that fail after the reclaim', () => {
      startBatchingQueue(
        jest.fn((item, done) =>
          done(Array.isArray(item) ? undefined : new Error('failed'), {
            retryReason: 'server-503',
          }),
        ),
      );
      abandonQueue({
        [QueueStatuses.QUEUE]: [
          {
            ...singleEntry('a'),
            attemptNumber: 3,
            firstAttemptedAt: -9000,
            lastAttemptedAt: -5000,
          },
        ],
      });
      waitForReclaim();
      const failedAt = schedule.now();
      queue.stop();

      // The failed item is not put in the same batch as a new one
      queue.addItem('b');

      expect(queue.getStorageEntry(QueueStatuses.QUEUE)).toEqual([
        {
          item: ['b'],
          attemptNumber: 0,
          time: failedAt,
          id: expect.any(String),
          type: 'Batch',
        },
        {
          item: ['a'],
          attemptNumber: 4,
          time: failedAt + queue.getDelay(4),
          id: expect.any(String),
          type: 'Batch',
          firstAttemptedAt: -9000,
          lastAttemptedAt: failedAt,
          reclaimed: true,
          retryReason: 'server-503',
        },
      ]);

      queue.start();
      jest.advanceTimersByTime(queue.getDelay(4) - 1);
      expect(getAttempts()).toEqual([
        ['a', 3],
        [['b'], 0],
      ]);

      jest.advanceTimersByTime(1);
      expect(getAttempts()).toEqual([
        ['a', 3],
        [['b'], 0],
        [['a'], 4],
      ]);
      expect((queue.processQueueCb as jest.Mock).mock.calls[2][2].retryReason).toBe('server-503');
    });

    it('should carry on with the attempts when the batch is flushed before it is full', () => {
      startBatchingQueue(
        jest.fn((item, done) => done(Array.isArray(item) ? undefined : new Error('failed'))),
      );
      abandonQueue({ [QueueStatuses.QUEUE]: [{ ...singleEntry('a'), attemptNumber: 3 }] });
      waitForReclaim();

      queue.flushBatch();
      expect(getAttempts()).toEqual([['a', 3]]);

      jest.advanceTimersByTime(queue.getDelay(4));
      expect(getAttempts()).toEqual([
        ['a', 3],
        [['a'], 4],
      ]);
      expect((queue.processQueueCb as jest.Mock).mock.calls[1][2].reclaimed).toBe(true);
    });

    it('should not batch items that failed for different reasons together', () => {
      startBatchingQueue(
        jest.fn((item, done) =>
          done(new Error('failed'), { retryReason: item === 'a' ? 'server-503' : 'server-0' }),
        ),
      );
      abandonQueue({ [QueueStatuses.QUEUE]: [singleEntry('a'), singleEntry('b')] });
      waitForReclaim();

      expect(queue.getStorageEntry(QueueStatuses.QUEUE)).toEqual([
        expect.objectContaining({ item: ['a'], attemptNumber: 1, retryReason: 'server-503' }),
        expect.objectContaining({ item: ['b'], attemptNumber: 1, retryReason: 'server-0' }),
      ]);
    });

    it('should not send its own due item twice', () => {
      startBatchingQueue(jest.fn((item, done) => done()));
      abandonQueue({ [QueueStatuses.BATCH_QUEUE]: [singleEntry('a'), singleEntry('b')] });
      jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2 - 1);

      // A retry falls due, but the reclaim runs before the late timer that would send it
      queue.setStorageEntry(QueueStatuses.QUEUE, [batchEntry(['own-1', 'own-2'], 'own-batch')]);
      jest.advanceTimersByTime(100);

      expect(getAttempts()).toEqual([
        [['own-1', 'own-2'], 0],
        [['a', 'b'], 0],
      ]);
    });

    it('should send the in-progress, queued and batch queue items in that order when they exceed maxItems', () => {
      startBatchingQueue(
        jest.fn((item, done) => done()),
        2,
      );
      abandonQueue({
        [QueueStatuses.BATCH_QUEUE]: [singleEntry('i'), singleEntry('j')],
        [QueueStatuses.QUEUE]: [
          batchEntry(['e', 'f'], 'batch-3'),
          batchEntry(['g', 'h'], 'batch-4'),
        ],
        [QueueStatuses.IN_PROGRESS]: {
          'task-0': batchEntry(['a', 'b'], 'batch-1'),
          'task-1': batchEntry(['c', 'd'], 'batch-2'),
        },
      });
      waitForReclaim();
      jest.advanceTimersByTime(100);

      expect(getAttempts()).toEqual([
        [['a', 'b'], 1],
        [['c', 'd'], 1],
        [['e', 'f'], 0],
        [['g', 'h'], 0],
        [['i', 'j'], 0],
      ]);
    });

    it('should split the unfinished batch items of a reclaimed queue by identifier', () => {
      startBatchingQueue(
        jest.fn((item, done) => done()),
        2,
      );
      const visitor = (item: string, identifier: string) => ({ ...singleEntry(item), identifier });
      abandonQueue({
        [QueueStatuses.BATCH_QUEUE]: [visitor('i', 'v1'), visitor('j', 'v2'), visitor('k', 'v1')],
        [QueueStatuses.QUEUE]: [
          batchEntry(['e', 'f'], 'batch-3'),
          batchEntry(['g', 'h'], 'batch-4'),
        ],
        [QueueStatuses.IN_PROGRESS]: {
          'task-0': batchEntry(['a', 'b'], 'batch-1'),
          'task-1': batchEntry(['c', 'd'], 'batch-2'),
        },
      });
      waitForReclaim();
      jest.advanceTimersByTime(100);
      const sentBeforeFlush = [
        [['a', 'b'], 1],
        [['c', 'd'], 1],
        [['e', 'f'], 0],
        [['g', 'h'], 0],
        [['i'], 0],
        [['j'], 0],
      ];
      expect(getAttempts()).toEqual(sentBeforeFlush);
      expect(queue.getStorageEntry(QueueStatuses.BATCH_QUEUE)).toEqual([
        expect.objectContaining({ item: 'k', identifier: 'v1' }),
      ]);
      queue.flushBatch();
      expect(getAttempts()).toEqual([...sentBeforeFlush, [['k'], 0]]);
      expect(queue.getStorageEntry(QueueStatuses.QUEUE)).toEqual([]);
    });

    it('should keep the batch of another identifier formed while reclaiming', () => {
      const pending: (() => void)[] = [];
      startBatchingQueue(
        jest.fn((item, done) => pending.push(done)),
        1,
      );
      queue.addItem('own-1', 'v1');
      queue.addItem('own-2', 'v1');
      queue.addItem('own-3', 'v1');
      abandonQueue({
        [QueueStatuses.BATCH_QUEUE]: [{ ...singleEntry('a'), identifier: 'v2' }],
      });
      waitForReclaim();
      for (let n = 0; n < 5; n += 1) {
        pending.splice(0).forEach(done => done());
        jest.advanceTimersByTime(100);
      }
      expect(getAttempts()).toEqual([
        [['own-1', 'own-2'], 0],
        [['own-3'], 0],
        [['a'], 0],
      ]);
    });
  });

  describe('while using in memory engine', () => {
    beforeEach(() => {
      queue.store.swapQueueStoreToInMemoryEngine();
    });

    it('should take over a queued task if a queue is abandoned', () => {
      // a wild queue of interest appears
      const foundQueue = new Store(
        {
          name: 'test',
          id: 'fake-id',
          validKeys: QueueStatuses,
          errorHandler: defaultStoreManager.errorHandler,
          logger: defaultStoreManager.logger,
        },
        defaultLocalStorage,
        defaultPluginsManager,
      );
      foundQueue.set(foundQueue.validKeys.ACK as string, 0); // fake timers starts at time 0
      foundQueue.set(foundQueue.validKeys.QUEUE as string, [
        {
          item: 'a',
          time: 0,
          attemptNumber: 0,
        },
      ]);

      // wait for the queue to expire
      jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);

      queue.start();

      // wait long enough for the other queue to expire and be reclaimed
      jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);

      expect(queue.processQueueCb).toHaveBeenCalledTimes(1);
      expect(queue.processQueueCb).toHaveBeenCalledWith('a', expect.any(Function), {
        retryAttemptNumber: 0,
        maxRetryAttempts: Infinity,
        willBeRetried: true,
        timeSinceFirstAttempt: expect.any(Number),
        timeSinceLastAttempt: expect.any(Number),
        reclaimed: true,
        isPageAccessible: true,
        retryReason: 'client-network',
      });
    });

    it('should take over an in-progress task if a queue is abandoned', () => {
      // set up a fake queue
      const foundQueue = new Store(
        {
          name: 'test',
          id: 'fake-id',
          validKeys: QueueStatuses,
          errorHandler: defaultStoreManager.errorHandler,
          logger: defaultStoreManager.logger,
        },
        defaultLocalStorage,
        defaultPluginsManager,
      );
      foundQueue.set(foundQueue.validKeys.ACK as string, -15000);
      foundQueue.set(foundQueue.validKeys.IN_PROGRESS as string, {
        'task-id': {
          item: 'a',
          time: 0,
          attemptNumber: 0,
        },
      });

      // wait for the queue to expire
      jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);

      queue.start();

      // wait long enough for the other queue to expire and be reclaimed
      jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);

      expect(queue.processQueueCb).toHaveBeenCalledTimes(1);
      expect(queue.processQueueCb).toHaveBeenCalledWith('a', expect.any(Function), {
        retryAttemptNumber: 1,
        maxRetryAttempts: Infinity,
        willBeRetried: true,
        timeSinceFirstAttempt: expect.any(Number),
        timeSinceLastAttempt: expect.any(Number),
        reclaimed: true,
        isPageAccessible: true,
        retryReason: 'client-network',
      });
    });

    it('should take over multiple tasks if a queue is abandoned', () => {
      // set up a fake queue
      const foundQueue = new Store(
        {
          name: 'test',
          id: 'fake-id',
          validKeys: QueueStatuses,
          errorHandler: defaultStoreManager.errorHandler,
          logger: defaultStoreManager.logger,
        },
        defaultLocalStorage,
        defaultPluginsManager,
      );
      foundQueue.set(foundQueue.validKeys.ACK as string, -15000);
      foundQueue.set(foundQueue.validKeys.QUEUE as string, [
        {
          item: 'a',
          time: 0,
          attemptNumber: 0,
        },
      ]);
      foundQueue.set(foundQueue.validKeys.IN_PROGRESS as string, {
        'task-id': {
          item: 'b',
          time: 1,
          attemptNumber: 0,
        },
      });

      // wait for the queue to expire
      jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);

      queue.start();

      // wait long enough for the other queue to expire and be reclaimed
      jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);

      expect(queue.processQueueCb).toHaveBeenCalledTimes(2);
      expect(queue.processQueueCb).toHaveBeenCalledWith('a', expect.any(Function), {
        retryAttemptNumber: 0,
        maxRetryAttempts: Infinity,
        willBeRetried: true,
        timeSinceFirstAttempt: expect.any(Number),
        timeSinceLastAttempt: expect.any(Number),
        reclaimed: true,
        isPageAccessible: true,
        retryReason: 'client-network',
      });
      expect(queue.processQueueCb).toHaveBeenCalledWith('b', expect.any(Function), {
        retryAttemptNumber: 1,
        maxRetryAttempts: Infinity,
        willBeRetried: true,
        timeSinceFirstAttempt: expect.any(Number),
        timeSinceLastAttempt: expect.any(Number),
        reclaimed: true,
        isPageAccessible: true,
        retryReason: 'client-network',
      });
    });
  });

  it('should respect maxAttempts when rejected', () => {
    const calls = new Array(100);

    queue.maxItems = calls.length;
    queue.maxAttempts = 2;

    queue.processQueueCb = (item, done) => {
      if (!calls[(item as Record<string, any>).index]) {
        calls[(item as Record<string, any>).index] = 1;
      } else {
        calls[(item as Record<string, any>).index]++;
      }

      done(new Error());
    };

    for (let i = 0; i < calls.length; i += 1) {
      queue.addItem({ index: i });
    }

    queue.start();

    jest.advanceTimersByTime(queue.getDelay(1) + queue.getDelay(2));
    calls.forEach(call => {
      expect(call === queue.maxAttempts + 1).toBeTruthy();
    });
  });

  it('should limit inProgress using maxItems', () => {
    const waiting: (() => void)[] = [];
    let i;

    queue.maxItems = 100;
    queue.maxAttempts = 2;
    queue.processQueueCb = (_, done) => {
      waiting.push(done);
    };

    // add maxItems * 2 items
    for (i = 0; i < queue.maxItems * 2; i++) {
      queue.addItem({ index: i });
    }

    // the queue should be full
    expect(size(queue).queue).toEqual(queue.maxItems);

    queue.start();
    // the queue is now empty and everything is in progress
    expect(size(queue).queue).toEqual(0);
    expect(size(queue).inProgress).toEqual(queue.maxItems);

    // while the items are in progress let's add maxItems times two items
    for (i = 0; i < queue.maxItems * 2; i += 1) {
      queue.addItem({ index: i });
    }

    // inProgress and queue should be full
    expect(size(queue).queue).toEqual(queue.maxItems);
    expect(size(queue).inProgress).toEqual(queue.maxItems);
    expect(waiting.length).toEqual(queue.maxItems);

    // resolved all waiting items
    while (waiting.length > 0) {
      waiting.pop()?.();
    }

    // inProgress should now be empty
    expect(size(queue).queue).toEqual(queue.maxItems);
    expect(size(queue).inProgress).toEqual(0);

    // wait for the queue to be processed
    jest.advanceTimersByTime(queue.getDelay(0));

    // items should now be in progress
    expect(size(queue).queue).toEqual(0);
    expect(size(queue).inProgress).toEqual(queue.maxItems);
  });

  describe('retryNow', () => {
    const fail = (_: QueueItemData, done: DoneCallback) => done(new Error('offline'));
    const succeed = (_: QueueItemData, done: DoneCallback) => done(null);
    const getQueued = () => queue.getStorageEntry('queue') as QueueItem<QueueItemData>[];
    const getSentItems = (cb: jest.Mock) => cb.mock.calls.map(([item]) => item);

    it('should send every waiting entry at once, in the queue order, with unchanged attempt numbers', () => {
      queue.backoff.jitter = 0;
      queue.processQueueCb = jest.fn(fail);
      queue.start();

      queue.addItem('a');
      // 'a' fails again, so it now waits longer than 'b' and 'c'
      jest.advanceTimersByTime(queue.getDelay(1));
      queue.addItem('b');
      jest.advanceTimersByTime(1);
      queue.addItem('c');
      expect(getQueued().map(({ item, attemptNumber }) => [item, attemptNumber])).toEqual([
        ['b', 1],
        ['c', 1],
        ['a', 2],
      ]);

      const processQueueCb = jest.fn(succeed);
      queue.processQueueCb = processQueueCb;
      queue.retryNow();

      expect(
        processQueueCb.mock.calls.map(([item, , info]: any[]) => [item, info.retryAttemptNumber]),
      ).toEqual([
        ['b', 1],
        ['c', 1],
        ['a', 2],
      ]);
      expect(size(queue)).toEqual({ queue: 0, inProgress: 0 });

      // The timer set for the old delay must not send anything again
      jest.advanceTimersByTime(queue.getDelay(2));
      expect(processQueueCb).toHaveBeenCalledTimes(3);
    });

    it.each([undefined, 'client-network', 'client-timeout', 'server-0'])(
      'should send an entry whose last attempt got no response (%s)',
      retryReason => {
        const processQueueCb = jest.fn(succeed);
        queue.processQueueCb = processQueueCb;
        queue.start();
        queue.enqueue({ ...queue.genQueueItem('a'), time: schedule.now() + 5000, retryReason });

        queue.retryNow();

        expect(getSentItems(processQueueCb)).toEqual(['a']);
      },
    );

    it.each(['server-429', 'server-500', 'server-503'])(
      'should keep the delay of an entry the server answered (%s)',
      retryReason => {
        const processQueueCb = jest.fn(succeed);
        queue.processQueueCb = processQueueCb;
        queue.start();
        queue.enqueue({
          ...queue.genQueueItem('server'),
          time: schedule.now() + 5000,
          retryReason,
        });
        ['b', 'c'].forEach((item, idx) =>
          queue.enqueue({ ...queue.genQueueItem(item), time: schedule.now() + 6000 + idx }),
        );

        queue.retryNow();
        expect(getSentItems(processQueueCb)).toEqual(['b', 'c']);

        jest.advanceTimersByTime(4999);
        expect(processQueueCb).toHaveBeenCalledTimes(2);
        jest.advanceTimersByTime(1);
        expect(getSentItems(processQueueCb)).toEqual(['b', 'c', 'server']);
      },
    );

    it('should not reorder the entries that are already due', () => {
      const processQueueCb = jest.fn(succeed);
      queue.processQueueCb = processQueueCb;
      queue.start();
      const now = schedule.now();
      queue.setStorageEntry('queue', [
        { ...queue.genQueueItem('a'), time: now - 2 },
        { ...queue.genQueueItem('b'), time: now - 1, retryReason: 'server-503' },
        { ...queue.genQueueItem('c'), time: now + 5000 },
      ]);

      queue.retryNow();

      expect(getSentItems(processQueueCb)).toEqual(['a', 'b', 'c']);
    });

    it('should not send duplicates or exceed maxItems when called repeatedly', () => {
      queue.maxItems = 2;
      const processQueueCb = jest.fn();
      queue.processQueueCb = processQueueCb;
      queue.start();
      queue.addItem('in flight');
      ['a', 'b'].forEach(item =>
        queue.enqueue({ ...queue.genQueueItem(item), time: schedule.now() + 5000 }),
      );

      queue.retryNow();
      queue.retryNow();
      queue.retryNow();

      expect(getSentItems(processQueueCb)).toEqual(['in flight', 'a']);
      expect(size(queue)).toEqual({ queue: 1, inProgress: 2 });
    });

    it('should send the entries taken over from a closed tab, in order, unless the server answered them', () => {
      queue.backoff.jitter = 0;
      const closedTab = new Store(
        {
          name: 'test',
          id: 'closed-tab',
          validKeys: QueueStatuses,
          errorHandler: defaultStoreManager.errorHandler,
          logger: defaultStoreManager.logger,
        },
        defaultLocalStorage,
        defaultPluginsManager,
      );
      const time = schedule.now() + 60 * 60 * 1000;
      closedTab.set(QueueStatuses.ACK, 0);
      closedTab.set(QueueStatuses.IN_PROGRESS, {
        id: { item: 'in flight', attemptNumber: 0, time: 0 },
      });
      closedTab.set(QueueStatuses.QUEUE, [
        { item: 'a', attemptNumber: 1, time, retryReason: 'server-0' },
        { item: 'server', attemptNumber: 1, time, retryReason: 'server-0' },
        { item: 'b', attemptNumber: 1, time, retryReason: 'server-0' },
      ]);
      const offlineCb = jest.fn((item, done) =>
        done(new Error('failed'), { retryReason: item === 'server' ? 'server-503' : 'server-0' }),
      );
      queue.processQueueCb = offlineCb;
      queue.backoff.minRetryDelay = 60000;
      queue.backoff.maxRetryDelay = 60000;
      jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);
      queue.start();
      jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);
      expect(getSentItems(offlineCb)).toEqual(['in flight', 'a', 'server', 'b']);

      const processQueueCb = jest.fn(succeed);
      queue.processQueueCb = processQueueCb;
      queue.retryNow();

      expect(
        processQueueCb.mock.calls.map(([item, , info]: any[]) => [
          item,
          info.retryAttemptNumber,
          info.reclaimed,
        ]),
      ).toEqual([
        ['in flight', 2, true],
        // The attempts at the takeover were made before these two were due, so they don't count
        ['a', 1, true],
        ['b', 1, true],
      ]);
      expect(getQueued().map(({ item }) => item)).toEqual(['server']);
    });

    describe('with a limited number of request slots', () => {
      const wait = (...items: string[]) =>
        items.forEach((item, idx) =>
          queue.enqueue({ ...queue.genQueueItem(item), time: schedule.now() + 5000 + idx }),
        );
      const getWaiting = () => getQueued().map(({ item, time }) => [item, time - schedule.now()]);

      it('should not run in a loop or change any delay while every slot is taken', () => {
        queue.maxItems = 2;
        const processQueueCb = jest.fn();
        queue.processQueueCb = processQueueCb;
        queue.start();
        queue.addItem('in flight 1');
        queue.addItem('in flight 2');
        wait('a', 'b');
        const processHead = jest.spyOn(queue, 'processHead');
        const setStorageEntry = jest.spyOn(queue, 'setStorageEntry');

        queue.retryNow();
        expect(getWaiting()).toEqual([
          ['a', 5000],
          ['b', 5001],
        ]);
        setStorageEntry.mockClear();
        // Long enough for 'a' and 'b' to become due
        jest.advanceTimersByTime(6000);

        expect(processHead).toHaveBeenCalledTimes(1);
        expect(setStorageEntry.mock.calls.filter(([name]) => name !== 'ack')).toEqual([]);
        expect(getSentItems(processQueueCb)).toEqual(['in flight 1', 'in flight 2']);
      });

      it('should count the entries that are already due against the free slots', () => {
        queue.maxItems = 3;
        const processQueueCb = jest.fn();
        queue.processQueueCb = processQueueCb;
        queue.start();
        const now = schedule.now();
        queue.setStorageEntry('queue', [
          { ...queue.genQueueItem('due 1'), time: now - 1, retryReason: 'server-503' },
          { ...queue.genQueueItem('due 2'), time: now },
          { ...queue.genQueueItem('server'), time: now + 4000, retryReason: 'server-503' },
          { ...queue.genQueueItem('a'), time: now + 5000 },
          { ...queue.genQueueItem('b'), time: now + 6000 },
        ]);
        const processHead = jest.spyOn(queue, 'processHead');

        queue.retryNow();
        jest.advanceTimersByTime(1000);

        expect(getSentItems(processQueueCb)).toEqual(['due 1', 'due 2', 'a']);
        expect(getWaiting()).toEqual([
          ['server', 3000],
          ['b', 5000],
        ]);
        expect(processHead).toHaveBeenCalledTimes(1);
      });

      it('should send every waiting entry when there are more free slots', () => {
        queue.maxItems = 4;
        const processQueueCb = jest.fn();
        queue.processQueueCb = processQueueCb;
        queue.start();
        queue.addItem('in flight');
        wait('a', 'b');

        queue.retryNow();

        expect(getSentItems(processQueueCb)).toEqual(['in flight', 'a', 'b']);
        expect(size(queue)).toEqual({ queue: 0, inProgress: 3 });
      });
    });

    it('should not send anything after the queue is stopped', () => {
      const processQueueCb = jest.fn(fail);
      queue.processQueueCb = processQueueCb;
      queue.start();
      queue.addItem('a');
      queue.stop();
      const entries = getQueued();

      queue.retryNow();

      expect(processQueueCb).toHaveBeenCalledTimes(1);
      expect(getQueued()).toEqual(entries);
    });

    describe('when the early attempt fails', () => {
      const RETRY_DELAY = 60000;
      let failWith: (retryReason?: string) => void;
      let processQueueCb: jest.Mock;
      const getDelays = () => getQueued().map(({ time }) => time - schedule.now());

      beforeEach(() => {
        processQueueCb = jest.fn((_, done) => {
          failWith = retryReason =>
            done(new Error('failed'), retryReason ? { retryReason } : undefined);
        });
        queue.processQueueCb = processQueueCb;
        // Every normal delay is RETRY_DELAY
        queue.backoff = {
          minRetryDelay: RETRY_DELAY,
          maxRetryDelay: RETRY_DELAY,
          factor: 1,
          jitter: 0,
        };
        queue.start();
        queue.enqueue({
          ...queue.genQueueItem('a'),
          attemptNumber: 1,
          time: schedule.now() + 5000,
        });
      });

      it.each([undefined, 'client-network', 'client-timeout', 'server-0'])(
        'should keep the original retry time if there is no response again (%s)',
        retryReason => {
          queue.retryNow();
          jest.advanceTimersByTime(1000);
          failWith(retryReason);

          expect(getDelays()).toEqual([4000]);
          expect(getQueued()[0]?.attemptNumber).toBe(2);

          // Only the early attempt gets the original time
          jest.advanceTimersByTime(4000);
          expect(processQueueCb).toHaveBeenCalledTimes(2);
          failWith(retryReason);
          expect(getDelays()).toEqual([RETRY_DELAY]);
        },
      );

      it('should retry right away, once, if the original retry time has passed', () => {
        queue.retryNow();
        jest.advanceTimersByTime(30000);
        failWith('client-timeout');

        expect(processQueueCb).toHaveBeenCalledTimes(2);
        failWith('client-timeout');
        expect(processQueueCb).toHaveBeenCalledTimes(2);
        expect(getDelays()).toEqual([RETRY_DELAY]);
      });

      it('should use the new retry time if it is earlier than the original one', () => {
        queue.backoff.minRetryDelay = 2000;
        queue.retryNow();
        failWith();

        expect(getDelays()).toEqual([2000]);
      });

      it('should keep the original retry time over several early attempts', () => {
        [1000, 1000, 1000].forEach(ms => {
          queue.retryNow();
          queue.retryNow();
          jest.advanceTimersByTime(ms);
          failWith();
        });

        expect(processQueueCb).toHaveBeenCalledTimes(3);
        expect(getDelays()).toEqual([2000]);
      });

      it.each(['server-429', 'server-503'])(
        'should use the usual delay if the server answers (%s)',
        retryReason => {
          queue.retryNow();
          failWith(retryReason);

          expect(getDelays()).toEqual([RETRY_DELAY]);
        },
      );

      it('should use the usual delay for an entry that was already due', () => {
        queue.setStorageEntry('queue', [
          { ...(getQueued()[0] as QueueItem), time: schedule.now() },
        ]);
        queue.retryNow();
        failWith();

        expect(getDelays()).toEqual([RETRY_DELAY]);
      });
    });

    it('should drop the entry when the attempt fails and no retries are left', () => {
      queue.maxAttempts = 1;
      queue.processQueueCb = fail;
      queue.start();
      queue.addItem('a');

      queue.retryNow();

      expect(size(queue)).toEqual({ queue: 0, inProgress: 0 });
    });

    it('should not send or change anything until the queue is started', () => {
      const processQueueCb = jest.fn(succeed);
      queue.processQueueCb = processQueueCb;
      const delayedEntry = { ...queue.genQueueItem('delayed'), time: schedule.now() + 5000 };
      queue.enqueue(delayedEntry);
      queue.addItem('due');
      const entries = getQueued();

      queue.retryNow();

      expect(processQueueCb).not.toHaveBeenCalled();
      expect(getQueued()).toEqual(entries);

      queue.start();
      expect(getSentItems(processQueueCb)).toEqual(['due']);
      jest.advanceTimersByTime(5000);
      expect(getSentItems(processQueueCb)).toEqual(['due', 'delayed']);
    });

    it('should leave the requests in flight alone', () => {
      const processQueueCb = jest.fn();
      queue.processQueueCb = processQueueCb;
      queue.start();
      queue.addItem('in flight');
      const inProgress = queue.getStorageEntry('inProgress');

      queue.retryNow();

      expect(processQueueCb).toHaveBeenCalledTimes(1);
      expect(queue.getStorageEntry('inProgress')).toEqual(inProgress);
    });

    it('should not be triggered by the online event for queues that do not opt in', () => {
      const processQueueCb = jest.fn(fail);
      queue.processQueueCb = processQueueCb;
      queue.start();
      queue.addItem('a');

      globalThis.dispatchEvent(new Event('online'));

      expect(processQueueCb).toHaveBeenCalledTimes(1);
    });
  });

  describe('when every request slot is taken', () => {
    let finish: Record<string, DoneCallback>;
    let processQueueCb: jest.Mock;
    const getSentItems = () => processQueueCb.mock.calls.map(([item]) => item);
    const wait = (item: string, delay = 0) =>
      queue.enqueue({ ...queue.genQueueItem(item), time: schedule.now() + delay });

    beforeEach(() => {
      finish = {};
      processQueueCb = jest.fn((item, done) => {
        finish[item] = done;
      });
      queue.processQueueCb = processQueueCb;
      queue.maxItems = 2;
      queue.start();
      queue.addItem('a');
      queue.addItem('b');
    });

    it.each([
      ['already due', 0],
      ['due later', 500],
    ])('should not run or write to the storage while an entry waits (%s)', (_, delay) => {
      wait('c', delay);
      const processHead = jest.spyOn(queue, 'processHead');
      const setStorageEntry = jest.spyOn(queue, 'setStorageEntry');

      jest.advanceTimersByTime(1000);

      expect(processHead).not.toHaveBeenCalled();
      expect(setStorageEntry).not.toHaveBeenCalled();

      finish.a!(null);
      jest.advanceTimersByTime(0);
      expect(getSentItems()).toEqual(['a', 'b', 'c']);
    });

    it('should send the waiting entry when a request fails and will be retried', () => {
      wait('c');

      finish.a!(new Error('failed'));
      jest.advanceTimersByTime(0);

      expect(getSentItems()).toEqual(['a', 'b', 'c']);
      expect(size(queue)).toEqual({ queue: 1, inProgress: 2 });
    });

    it('should send the waiting entry when a request fails and no retries are left', () => {
      queue.maxAttempts = 0;
      wait('c');

      finish.a!(new Error('failed'));
      jest.advanceTimersByTime(0);

      expect(getSentItems()).toEqual(['a', 'b', 'c']);
      expect(size(queue)).toEqual({ queue: 0, inProgress: 2 });
    });

    it('should send the waiting entry when the process function throws', () => {
      wait('c');
      wait('d');
      processQueueCb.mockImplementationOnce(() => {
        throw new Error('failed');
      });

      finish.a!(null);
      jest.advanceTimersByTime(1);

      expect(getSentItems()).toEqual(['a', 'b', 'c', 'd']);
    });

    it('should keep the delay of an entry that is not due when a slot frees up', () => {
      wait('c', 500);

      finish.a!(null);
      jest.advanceTimersByTime(499);
      expect(getSentItems()).toEqual(['a', 'b']);
      jest.advanceTimersByTime(1);
      expect(getSentItems()).toEqual(['a', 'b', 'c']);
    });

    it('should not send the waiting entry after the queue is stopped, until it is started again', () => {
      wait('c');
      queue.stop();

      finish.a!(null);
      jest.advanceTimersByTime(1000);
      expect(getSentItems()).toEqual(['a', 'b']);

      queue.start();
      expect(getSentItems()).toEqual(['a', 'b', 'c']);
    });

    it('should send the entries taken over from a closed tab, in order, as the slots free up', () => {
      const closedTab = new Store(
        {
          name: 'test',
          id: 'closed-tab',
          validKeys: QueueStatuses,
          errorHandler: defaultStoreManager.errorHandler,
          logger: defaultStoreManager.logger,
        },
        defaultLocalStorage,
        defaultPluginsManager,
      );
      closedTab.set(QueueStatuses.IN_PROGRESS, { id: { item: 'c', attemptNumber: 0, time: 0 } });
      closedTab.set(QueueStatuses.QUEUE, [{ item: 'd', attemptNumber: 0, time: 0 }]);

      queue.reclaim(closedTab);
      expect(getSentItems()).toEqual(['a', 'b']);

      finish.a!(null);
      jest.advanceTimersByTime(0);
      expect(getSentItems()).toEqual(['a', 'b', 'c']);

      finish.b!(null);
      jest.advanceTimersByTime(1);
      expect(getSentItems()).toEqual(['a', 'b', 'c', 'd']);
    });

    it('should not process an entry inside another one when they finish synchronously', () => {
      const steps: string[] = [];
      wait('c');
      wait('d');
      processQueueCb.mockImplementation((item, done) => {
        steps.push(`${item} start`);
        done(null);
        steps.push(`${item} end`);
      });

      finish.a!(null);
      jest.advanceTimersByTime(1);

      expect(steps).toEqual(['c start', 'c end', 'd start', 'd end']);
    });
  });

  describe.each([1, 3])('when the waiting list is full, with maxItems %i', maxItems => {
    const names = (prefix: string) => Array.from({ length: maxItems }, (_, i) => `${prefix}${i}`);
    const getSentItems = () => (queue.processQueueCb as jest.Mock).mock.calls.map(([item]) => item);
    const getWaitingItems = () =>
      (queue.getStorageEntry(QueueStatuses.QUEUE) as QueueItem[]).map(({ item }) => item);
    let finish: Record<string, DoneCallback>;

    beforeEach(() => {
      finish = {};
      queue.processQueueCb = jest.fn((item, done) => {
        finish[item as string] = done;
      });
      queue.maxItems = maxItems;
      queue.start();
      names('sent').forEach(item => queue.addItem(item));
    });

    const fillWaitingList = (delay = 0) =>
      names('waiting').forEach((item, i) =>
        queue.enqueue({ ...queue.genQueueItem(item), time: schedule.now() + delay + i }),
      );

    it('should send the oldest waiting entry, not drop it, when a request fails', () => {
      fillWaitingList();

      finish.sent0!(new Error('failed'));

      expect(getSentItems()).toEqual([...names('sent'), 'waiting0']);
      expect(getWaitingItems()).toEqual([...names('waiting').slice(1), 'sent0']);
    });

    it('should send the oldest waiting entry, not drop it, when an item is added as a slot frees up', () => {
      fillWaitingList();
      jest.setSystemTime(schedule.now() + maxItems);

      finish.sent0!(null);
      queue.addItem('new');

      expect(getSentItems()).toEqual([...names('sent'), 'waiting0']);
      expect(getWaitingItems()).toEqual([...names('waiting').slice(1), 'new']);
    });

    it('should not drop an entry that is not due when the added item can be sent', () => {
      fillWaitingList(500);

      finish.sent0!(null);
      queue.addItem('new');

      expect(getSentItems()).toEqual([...names('sent'), 'new']);
      expect(getWaitingItems()).toEqual(names('waiting'));
    });

    it('should drop the oldest waiting entry, not the added item, when no slot is free', () => {
      fillWaitingList(500);

      queue.addItem('new');

      expect(getSentItems()).toEqual(names('sent'));
      expect(getWaitingItems()).toEqual(['new', ...names('waiting').slice(1)]);
    });

    it('should drop the oldest waiting entry when a request fails and no waiting entry is due', () => {
      fillWaitingList(500);

      finish.sent0!(new Error('failed'));

      expect(getSentItems()).toEqual(names('sent'));
      expect(getWaitingItems()).toEqual([...names('waiting').slice(1), 'sent0']);
    });
  });

  it('should configure batch mode as per options', () => {
    let batchQueue = new RetryQueue(
      'batchQueue',
      {
        // @ts-expect-error testing invalid options
        batch: {},
      },
      () => {},
      defaultStoreManager,
    );

    expect(batchQueue.batch).toEqual({ enabled: false });

    batchQueue = new RetryQueue(
      'batchQueue',
      {
        batch: {
          enabled: true,
          maxSize: 1024,
          // @ts-expect-error testing invalid options
          maxItems: '1',
        },
      },
      () => {},
      defaultStoreManager,
    );

    expect(batchQueue.batch).toEqual({
      enabled: true,
      maxSize: 1024,
      maxItems: '1',
      flushInterval: 60000,
    });

    batchQueue = new RetryQueue(
      'batchQueue',
      {
        batch: {
          enabled: true,
          // @ts-expect-error testing invalid options
          maxSize: '3',
          maxItems: 20,
        },
      },
      () => {},
      defaultStoreManager,
    );

    expect(batchQueue.batch).toEqual({
      enabled: true,
      maxSize: 3,
      maxItems: 20,
      flushInterval: 60000,
    });

    batchQueue = new RetryQueue(
      'batchQueue',
      {
        batch: {
          enabled: true,
          maxItems: 30,
        },
      },
      () => {},
      defaultStoreManager,
    );

    expect(batchQueue.batch).toEqual({
      enabled: true,
      maxItems: 30,
      maxSize: 524288,
      flushInterval: 60000,
    });

    batchQueue = new RetryQueue(
      'batchQueue',
      {
        batch: {
          enabled: true,
          maxSize: 1000,
        },
      },
      () => {},
      defaultStoreManager,
    );

    expect(batchQueue.batch).toEqual({
      enabled: true,
      maxSize: 1000,
      flushInterval: 60000,
      maxItems: 100,
    });

    batchQueue = new RetryQueue(
      'batchQueue',
      {
        batch: {
          enabled: true,
          maxItems: 30,
          maxSize: 1000,
        },
      },
      () => {},
      defaultStoreManager,
    );

    expect(batchQueue.batch).toEqual({
      enabled: true,
      maxItems: 30,
      maxSize: 1000,
      flushInterval: 60000,
    });
  });

  describe('clear', () => {
    it('should reset all the queue entries upon invoking clear method', () => {
      queue.processQueueCb = (_, done) => {
        // always fail
        done(true);
      };

      queue.addItem('a');
      queue.addItem('b');
      queue.addItem('c');

      expect(queue.getStorageEntry('queue')).toEqual([
        {
          item: 'a',
          attemptNumber: 0,
          time: expect.any(Number),
          id: expect.any(String),
          type: 'Single',
        },
        {
          item: 'b',
          attemptNumber: 0,
          time: expect.any(Number),
          id: expect.any(String),
          type: 'Single',
        },
        {
          item: 'c',
          attemptNumber: 0,
          time: expect.any(Number),
          id: expect.any(String),
          type: 'Single',
        },
      ]);

      queue.start();

      queue.clear();

      expect(queue.getStorageEntry('queue')).toEqual([]);
      expect(queue.getStorageEntry('inProgress')).toEqual({});
      expect(queue.getStorageEntry('batchQueue')).toEqual([]);
    });
  });
});

describe('end-to-end', () => {
  let queue: RetryQueue;
  beforeEach(() => {
    queue = new RetryQueue(
      'e2e_test',
      {},
      (_, cb) => {
        cb();
      },
      defaultStoreManager,
    );
  });

  afterEach(() => {
    queue.stop();
  });

  it('should run end-to-end', done => {
    queue.processQueueCb = (item, cb) => {
      cb();
      done();
    };
    queue.start();
    queue.addItem({ a: 'b' });
  });

  it('should run end-to-end async', done => {
    queue.processQueueCb = (item, cb) => {
      setTimeout(() => {
        cb();
        done();
      }, 1000);
    };

    queue.start();
    queue.addItem({ a: 'b' });
  });
});
