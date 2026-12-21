/* eslint-disable import/no-extraneous-dependencies */
import { QueueStatuses } from '@rudderstack/analytics-js-common/constants/QueueStatuses';
import { defaultStoreManager } from '@rudderstack/analytics-js-common/__mocks__/StoreManager';
import { defaultLocalStorage } from '@rudderstack/analytics-js-common/__mocks__/Storage';
import { Store } from '@rudderstack/analytics-js-common/__mocks__/Store';
import { defaultLogger } from '@rudderstack/analytics-js-common/__mocks__/Logger';
import { defaultPluginsManager } from '@rudderstack/analytics-js-common/__mocks__/PluginsManager';
import { Schedule } from '../../../src/utilities/retryQueue/Schedule';
import { RetryQueue } from '../../../src/utilities/retryQueue/RetryQueue';
import {
  DEFAULT_BACKOFF_JITTER,
  DEFAULT_UNACKED_QUEUE_TIMEOUT_MS,
} from '../../../src/utilities/retryQueue/constants';
import type { QueueItem, QueueItemData } from '../../../src/types/plugins';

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
        attemptNumber: 0,
        type: 'Single',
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
      retryAttemptNumber: 0,
      maxRetryAttempts: Infinity,
      willBeRetried: true,
      timeSinceFirstAttempt: expect.any(Number),
      timeSinceLastAttempt: expect.any(Number),
      reclaimed: true,
      isPageAccessible: true,
      retryReason: 'client-network',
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

  describe('pre-consent', () => {
    const getOtherQueueStore = (id: string) =>
      new Store(
        {
          name: 'test',
          id,
          validKeys: QueueStatuses,
          errorHandler: defaultStoreManager.errorHandler,
          logger: defaultStoreManager.logger,
        },
        defaultLocalStorage,
        defaultPluginsManager,
      );

    const getQueueItem = (item: any, time = 0) => ({
      item,
      time,
      attemptNumber: 0,
      type: 'Single',
    });

    const waitForReclaim = () =>
      jest.advanceTimersByTime(queue.timeouts.reclaimTimer + queue.timeouts.reclaimWait * 2);

    it('should mark the queue as pre-consent and hold its items while buffering', () => {
      queue.bufferPreConsent();
      queue.addItem('a');

      jest.advanceTimersByTime(queue.timeouts.ackTimer * 3);

      expect(queue.getStorageEntry(QueueStatuses.PRE_CONSENT_ACK)).toBe(schedule.now());
      expect(queue.getStorageEntry(QueueStatuses.ACK)).toBeNull();
      expect(queue.scheduleTimeoutActive).toBe(false);
      expect(queue.processQueueCb).not.toHaveBeenCalled();
    });

    it('should replace the pre-consent mark with an ack and process the items once started', () => {
      queue.bufferPreConsent();
      queue.addItem('a');

      queue.start();

      expect(queue.getStorageEntry(QueueStatuses.PRE_CONSENT_ACK)).toBeNull();
      expect(queue.getStorageEntry(QueueStatuses.ACK)).toBe(schedule.now());
      expect(queue.processQueueCb).toHaveBeenCalledWith(
        'a',
        expect.any(Function),
        expect.any(Object),
      );
    });

    it('should leave the pre-consent queue of another open page alone', () => {
      const other = getOtherQueueStore('other-id');
      jest.advanceTimersByTime(queue.timeouts.reclaimTimeout * 2);
      other.set(QueueStatuses.PRE_CONSENT_ACK, schedule.now());
      other.set(QueueStatuses.QUEUE, [getQueueItem('a')]);

      queue.start();
      waitForReclaim();

      expect(queue.processQueueCb).not.toHaveBeenCalled();
      expect(other.get(QueueStatuses.QUEUE)).toEqual([getQueueItem('a')]);
    });

    it('should update and send the items of an abandoned pre-consent queue after consent', () => {
      const other = getOtherQueueStore('other-id');
      other.set(QueueStatuses.PRE_CONSENT_ACK, 0);
      other.set(QueueStatuses.QUEUE, [getQueueItem('a')]);
      queue.preConsentItemsUpdater = jest.fn((queueItems: QueueItem[]) => {
        queueItems.forEach(queueItem => {
          // eslint-disable-next-line no-param-reassign
          queueItem.item = `${queueItem.item}-updated`;
        });
      });
      jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);

      queue.start();

      // Older SDKs reclaim only queues with an ack, so the handshake must not add one
      expect(other.get(QueueStatuses.ACK)).toBeNull();
      expect(other.get(QueueStatuses.PRE_CONSENT_ACK)).toBe(schedule.now());

      waitForReclaim();
      jest.advanceTimersByTime(100);

      expect(queue.processQueueCb).toHaveBeenCalledTimes(1);
      expect(queue.processQueueCb).toHaveBeenCalledWith(
        'a-updated',
        expect.any(Function),
        expect.objectContaining({ reclaimed: true }),
      );
      expect(other.get(QueueStatuses.QUEUE)).toBeNull();
      expect(other.get(QueueStatuses.PRE_CONSENT_ACK)).toBeNull();
    });

    it('should drop the items of an abandoned pre-consent queue if the last consent discarded them', () => {
      const abandoned = getOtherQueueStore('abandoned-id');
      abandoned.set(QueueStatuses.PRE_CONSENT_ACK, 0);
      abandoned.set(QueueStatuses.QUEUE, [getQueueItem('a')]);

      // An earlier page discards its pre-consent events on consent
      const earlierPageQueue = new RetryQueue(
        'test',
        {},
        jest.fn(),
        defaultStoreManager,
        undefined,
        defaultLogger,
      );
      earlierPageQueue.schedule = schedule;
      earlierPageQueue.bufferPreConsent();
      earlierPageQueue.savePreConsentDiscard(true);
      earlierPageQueue.clear();
      earlierPageQueue.start();
      earlierPageQueue.stop();

      queue.start();
      jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);
      waitForReclaim();
      jest.advanceTimersByTime(100);

      expect(queue.processQueueCb).not.toHaveBeenCalled();
      expect(abandoned.get(QueueStatuses.QUEUE)).toBeNull();
      expect(abandoned.get(QueueStatuses.PRE_CONSENT_ACK)).toBeNull();
    });

    it('should save the discard choice only while holding pre-consent items', () => {
      const getSavedChoice = () => defaultLocalStorage.getItem('test.preConsent.discard');

      queue.savePreConsentDiscard(true);
      expect(getSavedChoice()).toBeNull();

      queue.bufferPreConsent();
      queue.savePreConsentDiscard(true);
      expect(getSavedChoice()).toBe(true);
    });

    it('should move abandoned pre-consent queues into its own while buffering', () => {
      const marked = getOtherQueueStore('marked-id');
      marked.set(QueueStatuses.PRE_CONSENT_ACK, 0);
      marked.set(QueueStatuses.QUEUE, [getQueueItem('a')]);
      const unmarked = getOtherQueueStore('unmarked-id');
      unmarked.set(QueueStatuses.ACK, 0);
      unmarked.set(QueueStatuses.QUEUE, [getQueueItem('b')]);
      jest.advanceTimersByTime(queue.timeouts.reclaimTimeout);

      queue.bufferPreConsent();
      waitForReclaim();
      jest.advanceTimersByTime(100);

      expect(queue.processQueueCb).not.toHaveBeenCalled();
      expect(queue.getStorageEntry(QueueStatuses.QUEUE)).toEqual([
        expect.objectContaining({ item: 'a', reclaimed: true }),
      ]);
      expect(marked.get(QueueStatuses.QUEUE)).toBeNull();
      expect(unmarked.get(QueueStatuses.QUEUE)).toEqual([getQueueItem('b')]);
    });

    it('should keep the batches it forms from moved pending items while buffering', () => {
      const batchingQueue = new RetryQueue(
        'test',
        { batch: { enabled: true, maxItems: 2 } },
        jest.fn(),
        defaultStoreManager,
        undefined,
        defaultLogger,
      );
      batchingQueue.schedule = schedule;
      const marked = getOtherQueueStore('marked-id');
      marked.set(QueueStatuses.PRE_CONSENT_ACK, 0);
      marked.set(QueueStatuses.BATCH_QUEUE, [
        { ...getQueueItem('a'), id: 'a-id' },
        { ...getQueueItem('b'), id: 'b-id' },
      ]);
      jest.advanceTimersByTime(batchingQueue.timeouts.reclaimTimeout);

      batchingQueue.bufferPreConsent();
      jest.advanceTimersByTime(
        batchingQueue.timeouts.reclaimTimer + batchingQueue.timeouts.reclaimWait * 2,
      );

      expect(batchingQueue.getStorageEntry(QueueStatuses.QUEUE)).toEqual([
        expect.objectContaining({ item: ['a', 'b'], type: 'Batch' }),
      ]);
      batchingQueue.stop();
    });

    it('should keep only the newest maxItems items when moving abandoned pre-consent queues', () => {
      const cappedQueue = new RetryQueue(
        'test',
        { maxItems: 2 },
        jest.fn(),
        defaultStoreManager,
        undefined,
        defaultLogger,
      );
      cappedQueue.schedule = schedule;
      const marked = getOtherQueueStore('marked-id');
      marked.set(QueueStatuses.PRE_CONSENT_ACK, 0);
      marked.set(QueueStatuses.QUEUE, [getQueueItem('a'), getQueueItem('b'), getQueueItem('c')]);
      jest.advanceTimersByTime(cappedQueue.timeouts.reclaimTimeout);

      cappedQueue.bufferPreConsent();
      jest.advanceTimersByTime(
        cappedQueue.timeouts.reclaimTimer + cappedQueue.timeouts.reclaimWait * 2,
      );

      expect(cappedQueue.getStorageEntry(QueueStatuses.QUEUE)).toEqual([
        expect.objectContaining({ item: 'b' }),
        expect.objectContaining({ item: 'c' }),
      ]);
      cappedQueue.stop();
    });

    it('should drop the oldest events, not its own, when moving abandoned pre-consent queues over maxItems', () => {
      const cappedQueue = new RetryQueue(
        'test',
        { maxItems: 2 },
        jest.fn(),
        defaultStoreManager,
        undefined,
        defaultLogger,
      );
      cappedQueue.schedule = schedule;
      const marked = getOtherQueueStore('marked-id');
      marked.set(QueueStatuses.PRE_CONSENT_ACK, 0);
      marked.set(QueueStatuses.QUEUE, [getQueueItem('a', 0), getQueueItem('b', 1)]);
      jest.advanceTimersByTime(cappedQueue.timeouts.reclaimTimeout);

      cappedQueue.bufferPreConsent();
      cappedQueue.addItem('own');
      jest.advanceTimersByTime(
        cappedQueue.timeouts.reclaimTimer + cappedQueue.timeouts.reclaimWait * 2,
      );

      expect(cappedQueue.getStorageEntry(QueueStatuses.QUEUE)).toEqual([
        expect.objectContaining({ item: 'b' }),
        expect.objectContaining({ item: 'own' }),
      ]);
      cappedQueue.stop();
    });

    it('should remove day-old queues that have neither an ack nor a pre-consent mark', () => {
      // A queue just created on another page has no ack yet and no items to tell its age
      const old = getOtherQueueStore('old-id');
      old.set(QueueStatuses.QUEUE, [getQueueItem('a')]);
      old.set(QueueStatuses.IN_PROGRESS, {});
      old.set(QueueStatuses.BATCH_QUEUE, []);
      const empty = getOtherQueueStore('empty-id');
      empty.set(QueueStatuses.QUEUE, []);
      jest.advanceTimersByTime(DEFAULT_UNACKED_QUEUE_TIMEOUT_MS);
      const recent = getOtherQueueStore('recent-id');
      recent.set(QueueStatuses.QUEUE, [getQueueItem('b', schedule.now())]);

      queue.start();
      jest.advanceTimersByTime(100);

      expect(queue.processQueueCb).not.toHaveBeenCalled();
      expect(old.get(QueueStatuses.QUEUE)).toBeNull();
      expect(old.get(QueueStatuses.IN_PROGRESS)).toBeNull();
      expect(old.get(QueueStatuses.BATCH_QUEUE)).toBeNull();
      expect(empty.get(QueueStatuses.QUEUE)).toEqual([]);
      expect(recent.get(QueueStatuses.QUEUE)).toEqual([getQueueItem('b', schedule.now() - 100)]);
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
