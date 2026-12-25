/* eslint-disable import/no-extraneous-dependencies */
import { batch } from '@preact/signals-core';
import { mergeDeepRight } from '@rudderstack/analytics-js-common/utilities/object';
import { QueueStatuses } from '@rudderstack/analytics-js-common/constants/QueueStatuses';
import { defaultStoreManager } from '@rudderstack/analytics-js-common/__mocks__/StoreManager';
import type { RudderEvent } from '@rudderstack/analytics-js-common/types/Event';
import { defaultLogger } from '@rudderstack/analytics-js-common/__mocks__/Logger';
import { defaultErrorHandler } from '@rudderstack/analytics-js-common/__mocks__/ErrorHandler';
import type { ExtensionPoint } from '@rudderstack/analytics-js-common/types/PluginEngine';
import { defaultHttpClient } from '@rudderstack/analytics-js-common/__mocks__/HttpClient';
import type { RetryQueue } from '../../src/utilities/retryQueue/RetryQueue';
import type { QueueItem, QueueItemData } from '../../src/types/plugins';
import { resetState, state } from '../../__mocks__/state';
import { XhrQueue } from '../../src/xhrQueue';
import { Schedule } from '../../src/utilities/retryQueue/Schedule';

jest.mock('@rudderstack/analytics-js-common/utilities/timestamp', () => ({
  ...jest.requireActual('@rudderstack/analytics-js-common/utilities/timestamp'),
  getCurrentTimeFormatted: jest.fn(() => 'sample_timestamp'),
}));

jest.mock('@rudderstack/analytics-js-common/utilities/uuId', () => ({
  ...jest.requireActual('@rudderstack/analytics-js-common/utilities/uuId'),
  generateUUID: jest.fn(() => 'sample_uuid'),
}));

describe('XhrQueue', () => {
  beforeEach(() => {
    resetState();
    batch(() => {
      state.lifecycle.writeKey.value = 'sampleWriteKey';
      state.lifecycle.activeDataplaneUrl.value = 'https://sampleurl.com';
      state.loadOptions.value.queueOptions = {
        minRetryDelay: 1000,
        maxRetryDelay: 360000,
        backoffFactor: 2,
        backoffJitter: 0,
        maxAttempts: 10,
        maxItems: 100,
      };
    });
  });

  afterEach(() => {
    // Clear all mocks after each test
    jest.clearAllMocks();

    resetState();
  });

  it('should add itself to the loaded plugins list on initialized', () => {
    XhrQueue()?.initialize?.(state);

    expect(state.plugins.loadedPlugins.value).toContain('XhrQueue');
  });

  it('should return a queue object on init', () => {
    const queue = (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).init?.(
      state,
      defaultHttpClient,
      defaultStoreManager,
      defaultErrorHandler,
      defaultLogger,
    ) as RetryQueue;

    expect(queue).toBeDefined();
    expect(queue.name).toBe('rudder_sampleWriteKey');
  });

  it('should add item in queue on enqueue', () => {
    const queue = (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).init?.(
      state,
      defaultHttpClient,
      defaultStoreManager,
    ) as RetryQueue;

    const addItemSpy = jest.spyOn(queue, 'addItem');

    const event = {
      type: 'track',
      event: 'test',
      userId: 'test',
      properties: {
        test: 'test',
      },
      anonymousId: 'sampleAnonId',
      messageId: 'test',
      originalTimestamp: 'test',
    } as unknown as RudderEvent;

    (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).enqueue?.(state, queue, event);

    expect(addItemSpy).toHaveBeenCalledWith(
      {
        url: 'https://sampleurl.com/v1/track',
        headers: {
          AnonymousId: 'c2FtcGxlQW5vbklk', // Base64 encoded anonymousId
        },
        event: mergeDeepRight(event, { sentAt: 'sample_timestamp' }),
      },
      'sampleAnonId',
    );

    addItemSpy.mockRestore();
  });

  it('should process queue item on start', () => {
    // Mock getAsyncData to return a successful response

    defaultHttpClient.getAsyncData.mockImplementationOnce(({ callback }) => {
      callback?.(true);
    });
    const queue = (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).init?.(
      state,
      defaultHttpClient,
      defaultStoreManager,
    ) as RetryQueue;

    const event = {
      type: 'track',
      event: 'test',
      userId: 'test',
      properties: {
        test: 'test',
      },
      anonymousId: 'sampleAnonId',
      messageId: 'test',
      originalTimestamp: 'test',
    } as unknown as RudderEvent;

    const queueProcessCbSpy = jest.spyOn(queue, 'processQueueCb');

    (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).enqueue?.(state, queue, event);

    // Explicitly start the queue to process the item
    // In actual implementation, this is done based on the state signals
    queue.start();

    expect(queueProcessCbSpy).toHaveBeenCalledWith(
      {
        url: 'https://sampleurl.com/v1/track',
        headers: {
          AnonymousId: 'c2FtcGxlQW5vbklk', // Base64 encoded anonymousId
        },
        event: mergeDeepRight(event, { sentAt: 'sample_timestamp' }),
      },
      expect.any(Function),
      {
        retryAttemptNumber: 0,
        maxRetryAttempts: 10,
        willBeRetried: true,
        timeSinceFirstAttempt: expect.any(Number),
        timeSinceLastAttempt: expect.any(Number),
        retryReason: 'client-network',
        reclaimed: false,
        isPageAccessible: true,
      },
    );

    // Item is successfully processed and removed from queue
    expect((queue.getStorageEntry('queue') as QueueItem<QueueItemData>[]).length).toBe(0);

    queueProcessCbSpy.mockRestore();
  });

  it('should log error on retryable failure and requeue the item', () => {
    // Mock getAsyncData to return a retryable failure

    defaultHttpClient.getAsyncData.mockImplementationOnce(({ callback }) => {
      callback?.(false, { error: { message: 'Too many requests' }, xhr: { status: 429 } });
    });
    const queue = (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).init?.(
      state,
      defaultHttpClient,
      defaultStoreManager,
      undefined,
      defaultLogger,
    ) as RetryQueue;

    const schedule = new Schedule();
    // Override the timestamp generation function to return a fixed value
    schedule.now = () => 1;

    queue.schedule = schedule;

    const event = {
      type: 'track',
      event: 'test',
      userId: 'test',
      properties: {
        test: 'test',
      },
      anonymousId: 'sampleAnonId',
      messageId: 'test',
      originalTimestamp: 'test',
    } as unknown as RudderEvent;

    (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).enqueue?.(state, queue, event);

    // Explicitly start the queue to process the item
    // In actual implementation, this is done based on the state signals
    queue.start();

    expect(defaultLogger.warn).toHaveBeenCalledWith(
      'XhrQueuePlugin:: Failed to deliver event(s). Cause: Too many requests. The event(s) will be retried.',
    );

    // The element is requeued
    expect(queue.getStorageEntry('queue')).toStrictEqual([
      {
        item: {
          url: 'https://sampleurl.com/v1/track',
          headers: {
            AnonymousId: 'c2FtcGxlQW5vbklk', // Base64 encoded anonymousId
          },
          event: mergeDeepRight(event, { sentAt: 'sample_timestamp' }),
        },
        attemptNumber: 1,
        lastAttemptedAt: expect.any(Number),
        firstAttemptedAt: expect.any(Number),
        id: 'sample_uuid',
        time: 1 + 1000 * 2 ** 0, // this is the delay calculation in RetryQueue
        type: 'Single',
        retryReason: 'server-429', // Retry reason should be preserved
        identifier: 'sampleAnonId',
      },
    ]);

    // Clear the queue to avoid affecting other tests
    queue.clear();
  });

  it('should queue and process events when running in batch mode', () => {
    batch(() => {
      state.loadOptions.value.queueOptions = {
        minRetryDelay: 1000,
        maxRetryDelay: 360000,
        backoffFactor: 2,
        maxAttempts: 10,
        maxItems: 100,
        batch: {
          enabled: true,
          maxSize: 1024,
          maxItems: 2,
        },
      };
    });

    const queue = (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).init?.(
      state,
      defaultHttpClient,
      defaultStoreManager,
      undefined,
      defaultLogger,
    ) as RetryQueue;
    const queueProcessCbSpy = jest.spyOn(queue, 'processQueueCb');

    const schedule = new Schedule();
    // Override the timestamp generation function to return a fixed value
    schedule.now = () => 1;

    queue.schedule = schedule;

    const event = {
      type: 'track',
      event: 'test',
      userId: 'test',
      properties: {
        test: 'test',
      },
      anonymousId: 'sampleAnonId',
      messageId: 'test',
      originalTimestamp: 'test',
    } as unknown as RudderEvent;

    const event2 = {
      type: 'track',
      event: 'test2',
      userId: 'test2',
      properties: {
        test2: 'test2',
      },
      anonymousId: 'sampleAnonId',
      messageId: 'test2',
      originalTimestamp: 'test2',
    } as unknown as RudderEvent;

    (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).enqueue?.(state, queue, event);
    (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).enqueue?.(state, queue, event2);

    // Explicitly start the queue to process the item
    // In actual implementation, this is done based on the state signals
    queue.start();

    expect(queueProcessCbSpy).toHaveBeenCalledWith(
      [
        {
          url: 'https://sampleurl.com/v1/track',
          headers: {
            AnonymousId: 'c2FtcGxlQW5vbklk', // Base64 encoded anonymousId
          },
          event: mergeDeepRight(event, { sentAt: 'sample_timestamp' }),
        },
        {
          url: 'https://sampleurl.com/v1/track',
          headers: {
            AnonymousId: 'c2FtcGxlQW5vbklk', // Base64 encoded anonymousId
          },
          event: mergeDeepRight(event2, { sentAt: 'sample_timestamp' }),
        },
      ],
      expect.any(Function),
      {
        retryAttemptNumber: 0,
        maxRetryAttempts: 10,
        willBeRetried: true,
        timeSinceFirstAttempt: expect.any(Number),
        timeSinceLastAttempt: expect.any(Number),
        retryReason: 'client-network',
        reclaimed: false,
        isPageAccessible: true,
      },
    );

    expect(defaultHttpClient.getAsyncData).toHaveBeenCalledWith({
      url: 'https://sampleurl.com/v1/batch',
      options: {
        method: 'POST',
        headers: {
          AnonymousId: 'c2FtcGxlQW5vbklk', // Base64 encoded anonymousId
          SentAt: 'sample_timestamp',
        },
        sendRawData: true,
        data: '{"batch":[{"type":"track","event":"test","userId":"test","properties":{"test":"test"},"anonymousId":"sampleAnonId","messageId":"test","originalTimestamp":"test","sentAt":"sample_timestamp"},{"type":"track","event":"test2","userId":"test2","properties":{"test2":"test2"},"anonymousId":"sampleAnonId","messageId":"test2","originalTimestamp":"test2","sentAt":"sample_timestamp"}],"sentAt":"sample_timestamp"}',
      },
      isRawResponse: true,
      timeout: 30000,
      callback: expect.any(Function),
    });

    // Clear the queue to avoid affecting other tests
    queue.clear();
  });

  describe('Batch Dispatch', () => {
    const maxSize = 1024;
    const sampleBatchEvent = {
      type: 'track',
      event: 'test',
      userId: 'test',
      properties: { test: 'test' },
      anonymousId: 'sampleAnonId',
      messageId: 'test',
      originalTimestamp: 'test',
    } as RudderEvent;
    const plugin = XhrQueue()?.dataplaneEventsQueue as ExtensionPoint;
    let queue: RetryQueue;

    beforeEach(() => {
      state.loadOptions.value.queueOptions = {
        ...state.loadOptions.value.queueOptions,
        batch: { enabled: true, maxItems: 2, maxSize },
      };
      queue = plugin.init?.(
        state,
        defaultHttpClient,
        defaultStoreManager,
        undefined,
        defaultLogger,
      ) as RetryQueue;
      queue.start();
    });

    afterEach(() => {
      queue.stop();
      queue.clear();
    });

    it('should split an over-limit batch at maxItems', () => {
      const firstEvent = { ...sampleBatchEvent, properties: { test: 'x'.repeat(512) } };
      const lastEvent = { ...firstEvent, messageId: 'test2' };

      plugin.enqueue?.(state, queue, firstEvent);
      plugin.enqueue?.(state, queue, lastEvent);

      expect(defaultHttpClient.getAsyncData).toHaveBeenCalledTimes(1);
      expect(defaultHttpClient.getAsyncData).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://sampleurl.com/v1/batch',
          options: expect.objectContaining({
            data: JSON.stringify({ batch: [firstEvent], sentAt: 'sample_timestamp' }),
          }),
        }),
      );
      expect(queue.getStorageEntry(QueueStatuses.BATCH_QUEUE)).toEqual([
        expect.objectContaining({ item: expect.objectContaining({ event: lastEvent }) }),
      ]);
    });

    it.each([
      { text: 'é', bytes: 2 },
      { text: '界', bytes: 3 },
      { text: '🚀', bytes: 4 },
    ])('should split a batch by its UTF-8 bytes, not its characters: $text', ({ text, bytes }) => {
      // Both events together take more than maxSize in bytes, but not in characters
      const firstEvent = {
        ...sampleBatchEvent,
        properties: { test: text.repeat(Math.ceil(600 / bytes)) },
      };
      const lastEvent = { ...firstEvent, messageId: 'test2' };
      const getPayload = (batch: RudderEvent[]) =>
        JSON.stringify({ batch, sentAt: 'sample_timestamp' });

      plugin.enqueue?.(state, queue, firstEvent);
      plugin.enqueue?.(state, queue, lastEvent);
      queue.flushBatch();

      expect(getPayload([firstEvent, lastEvent]).length).toBeLessThanOrEqual(maxSize);
      const payloads = defaultHttpClient.getAsyncData.mock.calls.map(
        ([{ options }]) => options.data,
      );
      expect(payloads).toEqual([getPayload([firstEvent]), getPayload([lastEvent])]);
      payloads.forEach(payload => {
        expect(Buffer.byteLength(payload)).toBeLessThanOrEqual(maxSize);
      });
    });

    it('should not split an ASCII batch that is exactly at maxSize', () => {
      const getEvents = (length: number) => [
        { ...sampleBatchEvent, properties: { test: 'x'.repeat(length) } },
        { ...sampleBatchEvent, messageId: 'test2' },
      ];
      const getPayload = (batch: RudderEvent[]) =>
        JSON.stringify({
          batch: batch.map(event => ({ ...event, sentAt: 'sample_timestamp' })),
          sentAt: 'sample_timestamp',
        });
      const events = getEvents(maxSize - getPayload(getEvents(0)).length);

      events.forEach(event => plugin.enqueue?.(state, queue, event));

      expect(defaultHttpClient.getAsyncData).toHaveBeenCalledTimes(1);
      const { data } = defaultHttpClient.getAsyncData.mock.calls[0][0].options;
      expect(data).toHaveLength(maxSize);
      expect(data).toBe(getPayload(events));
      expect(queue.getStorageEntry(QueueStatuses.BATCH_QUEUE)).toEqual([]);
    });

    it('should immediately dispatch an oversized singleton', () => {
      const event = { ...sampleBatchEvent, properties: { test: 'x'.repeat(maxSize + 1) } };

      plugin.enqueue?.(state, queue, event);

      expect(defaultHttpClient.getAsyncData).toHaveBeenCalledTimes(1);
      expect(defaultHttpClient.getAsyncData).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://sampleurl.com/v1/batch',
          options: expect.objectContaining({
            data: JSON.stringify({ batch: [event], sentAt: 'sample_timestamp' }),
          }),
        }),
      );
      expect(queue.getStorageEntry(QueueStatuses.BATCH_QUEUE)).toEqual([]);
    });
  });

  it('should send events without an anonymous ID in one batch', () => {
    state.loadOptions.value.queueOptions = { batch: { enabled: true } };
    const eventsQueue = XhrQueue()?.dataplaneEventsQueue as ExtensionPoint;
    const queue = eventsQueue.init?.(state, defaultHttpClient, defaultStoreManager) as RetryQueue;

    ['message-1', 'message-2'].forEach(messageId => {
      eventsQueue.enqueue?.(state, queue, {
        type: 'track',
        userId: 'user_id',
        messageId,
      } as unknown as RudderEvent);
    });
    queue.flushBatch();
    queue.start();

    const batches = defaultHttpClient.getAsyncData.mock.calls.map(([{ options }]) =>
      JSON.parse(options.data).batch.map((event: RudderEvent) => event.messageId),
    );
    expect(batches).toEqual([['message-1', 'message-2']]);

    // Clear the queue to avoid affecting other tests
    queue.clear();
  });

  it('should send events of different visitors in separate batches', () => {
    state.loadOptions.value.queueOptions = { batch: { enabled: true } };
    const eventsQueue = XhrQueue()?.dataplaneEventsQueue as ExtensionPoint;
    const queue = eventsQueue.init?.(state, defaultHttpClient, defaultStoreManager) as RetryQueue;

    ['visitor-1', 'visitor-2', 'visitor-1'].forEach((anonymousId, index) => {
      eventsQueue.enqueue?.(state, queue, {
        type: 'track',
        anonymousId,
        messageId: `message-${index}`,
      } as unknown as RudderEvent);
    });
    queue.flushBatch();
    queue.start();

    const requests = defaultHttpClient.getAsyncData.mock.calls.map(([{ options }]) => options);
    expect(requests.map(({ headers }) => headers.AnonymousId)).toEqual([
      'dmlzaXRvci0x', // Base64 encoded visitor-1
      'dmlzaXRvci0y', // Base64 encoded visitor-2
    ]);
    // Only the events are sent, without the identifier the queue uses for batching
    expect(requests.map(({ data }) => JSON.parse(data))).toEqual([
      {
        batch: [
          {
            type: 'track',
            anonymousId: 'visitor-1',
            messageId: 'message-0',
            sentAt: 'sample_timestamp',
          },
          {
            type: 'track',
            anonymousId: 'visitor-1',
            messageId: 'message-2',
            sentAt: 'sample_timestamp',
          },
        ],
        sentAt: 'sample_timestamp',
      },
      {
        batch: [
          {
            type: 'track',
            anonymousId: 'visitor-2',
            messageId: 'message-1',
            sentAt: 'sample_timestamp',
          },
        ],
        sentAt: 'sample_timestamp',
      },
    ]);

    // Clear the queue to avoid affecting other tests
    queue.clear();
  });

  it('should batch events together when anonymous ID storage is off', () => {
    state.loadOptions.value.queueOptions = { batch: { enabled: true } };
    state.storage.entries.value = { anonymousId: { type: 'none', key: 'rl_anonymous_id' } };
    const eventsQueue = XhrQueue()?.dataplaneEventsQueue as ExtensionPoint;
    const queue = eventsQueue.init?.(state, defaultHttpClient, defaultStoreManager) as RetryQueue;

    // The SDK generates a new anonymous ID for every event in this case
    ['generated-1', 'generated-2', 'generated-3'].forEach((anonymousId, index) => {
      eventsQueue.enqueue?.(state, queue, {
        type: 'track',
        anonymousId,
        messageId: `message-${index}`,
      } as unknown as RudderEvent);
    });
    queue.flushBatch();
    queue.start();

    const requests = defaultHttpClient.getAsyncData.mock.calls.map(([{ options }]) => options);
    expect(
      requests.map(({ data }) =>
        JSON.parse(data).batch.map((event: RudderEvent) => event.anonymousId),
      ),
    ).toEqual([['generated-1', 'generated-2', 'generated-3']]);

    // Clear the queue to avoid affecting other tests
    queue.clear();
  });

  it('should handle timeout errors and set retry reason as client-timeout', () => {
    // Mock getAsyncData to return a timeout error
    defaultHttpClient.getAsyncData.mockImplementationOnce(({ callback }) => {
      callback?.(false, {
        error: { message: 'Request timeout' },
        timedOut: true,
      });
    });

    const queue = (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).init?.(
      state,
      defaultHttpClient,
      defaultStoreManager,
      undefined,
      defaultLogger,
    ) as RetryQueue;

    const schedule = new Schedule();
    // Override the timestamp generation function to return a fixed value
    schedule.now = () => 1;

    queue.schedule = schedule;

    const event = {
      type: 'track',
      event: 'test',
      userId: 'test',
      properties: {
        test: 'test',
      },
      anonymousId: 'sampleAnonId',
      messageId: 'test',
      originalTimestamp: 'test',
    } as unknown as RudderEvent;

    (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).enqueue?.(state, queue, event);

    // Explicitly start the queue to process the item
    queue.start();

    expect(defaultLogger.warn).toHaveBeenCalledWith(
      'XhrQueuePlugin:: Failed to deliver event(s). Cause: Request timeout. The event(s) will be retried.',
    );

    // The element is requeued with client-timeout retry reason
    expect(queue.getStorageEntry('queue')).toStrictEqual([
      {
        item: {
          url: 'https://sampleurl.com/v1/track',
          headers: {
            AnonymousId: 'c2FtcGxlQW5vbklk', // Base64 encoded anonymousId
          },
          event: mergeDeepRight(event, { sentAt: 'sample_timestamp' }),
        },
        attemptNumber: 1,
        lastAttemptedAt: expect.any(Number),
        firstAttemptedAt: expect.any(Number),
        id: 'sample_uuid',
        time: 1 + 1000 * 2 ** 0, // this is the delay calculation in RetryQueue
        type: 'Single',
        retryReason: 'client-timeout', // Retry reason should be client-timeout for timeout errors
        identifier: 'sampleAnonId',
      },
    ]);
  });

  it('should handle non-retryable errors and drop the event', () => {
    // Mock getAsyncData to return a non-retryable error (4xx client error)
    defaultHttpClient.getAsyncData.mockImplementationOnce(({ callback }) => {
      callback?.(false, {
        error: { message: 'Bad Request' },
        xhr: { status: 400 },
      });
    });

    const queue = (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).init?.(
      state,
      defaultHttpClient,
      defaultStoreManager,
      undefined,
      defaultLogger,
    ) as RetryQueue;

    const event = {
      type: 'track',
      event: 'test',
      userId: 'test',
      properties: {
        test: 'test',
      },
      anonymousId: 'sampleAnonId',
      messageId: 'test',
      originalTimestamp: 'test',
    } as unknown as RudderEvent;

    (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).enqueue?.(state, queue, event);

    // Explicitly start the queue to process the item
    queue.start();

    expect(defaultLogger.error).toHaveBeenCalledWith(
      'XhrQueuePlugin:: Failed to deliver event(s). Cause: Bad Request. The event(s) will be dropped.',
    );

    // Item is not requeued and is removed from queue (dropped)
    expect((queue.getStorageEntry('queue') as QueueItem<QueueItemData>[]).length).toBe(0);

    // Clear the queue to avoid affecting other tests
    queue.clear();
  });

  it('should handle network errors without status code as retryable', () => {
    // Mock getAsyncData to return a network error without status code
    defaultHttpClient.getAsyncData.mockImplementationOnce(({ callback }) => {
      callback?.(false, {
        error: { message: 'Network Error' },
        // No xhr status provided - should default to 0 and be retryable
      });
    });

    const queue = (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).init?.(
      state,
      defaultHttpClient,
      defaultStoreManager,
      undefined,
      defaultLogger,
    ) as RetryQueue;

    const schedule = new Schedule();
    schedule.now = () => 1;
    queue.schedule = schedule;

    const event = {
      type: 'track',
      event: 'test',
      userId: 'test',
      properties: {
        test: 'test',
      },
      anonymousId: 'sampleAnonId',
      messageId: 'test',
      originalTimestamp: 'test',
    } as unknown as RudderEvent;

    (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).enqueue?.(state, queue, event);

    queue.start();

    expect(defaultLogger.warn).toHaveBeenCalledWith(
      'XhrQueuePlugin:: Failed to deliver event(s). Cause: Network Error. The event(s) will be retried.',
    );

    // The element is requeued with client-network retry reason (default)
    expect(queue.getStorageEntry('queue')).toStrictEqual([
      {
        item: {
          url: 'https://sampleurl.com/v1/track',
          headers: {
            AnonymousId: 'c2FtcGxlQW5vbklk',
          },
          event: mergeDeepRight(event, { sentAt: 'sample_timestamp' }),
        },
        attemptNumber: 1,
        lastAttemptedAt: expect.any(Number),
        firstAttemptedAt: expect.any(Number),
        id: 'sample_uuid',
        time: 1 + 1000 * 2 ** 0,
        type: 'Single',
        retryReason: 'client-network', // Default retry reason when no status is available
        identifier: 'sampleAnonId',
      },
    ]);

    // Clear the queue to avoid affecting other tests
    queue.clear();
  });

  it('should send the reason of the last failure with each retry', () => {
    state.lifecycle.writeKey.value = 'retryReasonWriteKey';
    const failures = [
      { xhr: { status: 503 } },
      { xhr: { status: 0 }, timedOut: true },
      { xhr: { status: 0 } },
    ];
    const getAsyncData = jest.fn(({ callback }) => callback(true));
    failures.forEach(details => {
      getAsyncData.mockImplementationOnce(({ callback }) => {
        callback(false, { error: { message: 'Failed' }, ...details });
      });
    });
    const extensionPoint = XhrQueue().dataplaneEventsQueue as ExtensionPoint;
    const queue = extensionPoint.init?.(
      state,
      { ...defaultHttpClient, getAsyncData },
      defaultStoreManager,
    ) as RetryQueue;
    let now = 1;
    queue.schedule.now = () => now;
    extensionPoint.enqueue?.(state, queue, {
      type: 'track',
      event: 'test',
      anonymousId: 'sampleAnonId',
    } as unknown as RudderEvent);

    queue.start();
    failures.forEach((_, i) => {
      now += queue.getDelay(i + 1) * 2;
      queue.processHead();
    });

    expect(
      getAsyncData.mock.calls.map(([{ options }]) => options.headers['Rsa-Retry-Reason']),
    ).toEqual([undefined, 'server-503', 'client-timeout', 'client-network']);
    queue.stop();
    queue.clear();
  });

  describe('when the browser comes back online', () => {
    const event = {
      type: 'track',
      event: 'test',
      anonymousId: 'sampleAnonId',
      messageId: 'test',
    } as unknown as RudderEvent;
    const getAsyncData = jest.fn(({ callback }) => {
      callback(false, { error: { message: 'Network Error' } });
    });
    let queue: RetryQueue;

    beforeEach(() => {
      // Queues left running by the other tests also listen to the event, so don't share their storage
      state.lifecycle.writeKey.value = 'onlineWriteKey';
      const extensionPoint = XhrQueue().dataplaneEventsQueue as ExtensionPoint;
      queue = extensionPoint.init?.(
        state,
        { ...defaultHttpClient, getAsyncData },
        defaultStoreManager,
      ) as RetryQueue;
      extensionPoint.enqueue?.(state, queue, event);
    });

    afterEach(() => {
      queue.stop();
      queue.clear();
    });

    it('should retry a failed event right away', () => {
      queue.start();
      globalThis.dispatchEvent(new Event('offline'));
      expect(getAsyncData).toHaveBeenCalledTimes(1);

      globalThis.dispatchEvent(new Event('online'));

      expect(getAsyncData).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['a failure without a response', { xhr: { status: 0 } }, 2],
      ['a timeout', { xhr: { status: 0 }, timedOut: true }, 2],
      ['a 429 response', { xhr: { status: 429 } }, 1],
      ['a 503 response', { xhr: { status: 503 } }, 1],
    ])('should handle %s', (_, details, expectedCalls) => {
      getAsyncData.mockImplementationOnce(({ callback }) => {
        callback(false, { error: { message: 'Failed' }, ...details });
      });
      queue.start();

      globalThis.dispatchEvent(new Event('online'));

      expect(getAsyncData).toHaveBeenCalledTimes(expectedCalls);
      expect(queue.getStorageEntry('queue')).toHaveLength(1);
    });

    it('should not send anything if the queue is not started', () => {
      globalThis.dispatchEvent(new Event('online'));
      expect(getAsyncData).not.toHaveBeenCalled();

      queue.start();
      expect(getAsyncData).toHaveBeenCalledTimes(1);
    });
  });

  it('should prioritize timeout reason over server status when both are present', () => {
    // Mock getAsyncData to return both timeout and status code
    defaultHttpClient.getAsyncData.mockImplementationOnce(({ callback }) => {
      callback?.(false, {
        error: { message: 'Request timeout' },
        timedOut: true,
        xhr: { status: 500 }, // Even though there's a 500 status, timeout should take precedence
      });
    });

    const queue = (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).init?.(
      state,
      defaultHttpClient,
      defaultStoreManager,
      undefined,
      defaultLogger,
    ) as RetryQueue;

    const schedule = new Schedule();
    schedule.now = () => 1;
    queue.schedule = schedule;

    const event = {
      type: 'track',
      event: 'test',
      userId: 'test',
      properties: {
        test: 'test',
      },
      anonymousId: 'sampleAnonId',
      messageId: 'test',
      originalTimestamp: 'test',
    } as unknown as RudderEvent;

    (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).enqueue?.(state, queue, event);

    queue.start();

    expect(defaultLogger.warn).toHaveBeenCalledWith(
      'XhrQueuePlugin:: Failed to deliver event(s). Cause: Request timeout. The event(s) will be retried.',
    );

    // The element is requeued with client-timeout retry reason despite having a 500 status
    const queuedItems = queue.getStorageEntry('queue') as QueueItem<QueueItemData>[];
    expect(queuedItems).toHaveLength(1);
    expect(queuedItems[0]?.retryReason).toBe('client-timeout');

    // Clear the queue to avoid affecting other tests
    queue.clear();
  });

  it('should handle 5xx server errors as retryable with server-{status} retry reason', () => {
    // Mock getAsyncData to return a 5xx server error
    defaultHttpClient.getAsyncData.mockImplementationOnce(({ callback }) => {
      callback?.(false, {
        error: { message: 'Internal Server Error' },
        xhr: { status: 503 },
      });
    });

    const queue = (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).init?.(
      state,
      defaultHttpClient,
      defaultStoreManager,
      undefined,
      defaultLogger,
    ) as RetryQueue;

    const schedule = new Schedule();
    schedule.now = () => 1;
    queue.schedule = schedule;

    const event = {
      type: 'track',
      event: 'test',
      userId: 'test',
      properties: {
        test: 'test',
      },
      anonymousId: 'sampleAnonId',
      messageId: 'test',
      originalTimestamp: 'test',
    } as unknown as RudderEvent;

    (XhrQueue()?.dataplaneEventsQueue as ExtensionPoint).enqueue?.(state, queue, event);

    queue.start();

    expect(defaultLogger.warn).toHaveBeenCalledWith(
      'XhrQueuePlugin:: Failed to deliver event(s). Cause: Internal Server Error. The event(s) will be retried.',
    );

    // The element is requeued with server-503 retry reason
    const queuedItems = queue.getStorageEntry('queue') as QueueItem<QueueItemData>[];
    expect(queuedItems).toHaveLength(1);
    expect(queuedItems[0]?.retryReason).toBe('server-503');

    // Clear the queue to avoid affecting other tests
    queue.clear();
  });
});
