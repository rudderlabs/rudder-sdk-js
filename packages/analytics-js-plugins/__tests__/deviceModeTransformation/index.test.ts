import { batch } from '@preact/signals-core';
import type { Destination } from '@rudderstack/analytics-js-common/types/Destination';
import type { RudderEvent } from '@rudderstack/analytics-js-common/types/Event';
import { defaultErrorHandler } from '@rudderstack/analytics-js-common/__mocks__/ErrorHandler';
import { defaultLogger } from '@rudderstack/analytics-js-common/__mocks__/Logger';
import { defaultStoreManager } from '@rudderstack/analytics-js-common/__mocks__/StoreManager';
import type { ExtensionPoint } from '@rudderstack/analytics-js-common/types/PluginEngine';
import { defaultHttpClient } from '@rudderstack/analytics-js-common/__mocks__/HttpClient';
import { defaultPluginsManager } from '@rudderstack/analytics-js-common/__mocks__/PluginsManager';
import * as utils from '../../src/deviceModeTransformation/utilities';
import { DeviceModeTransformation } from '../../src/deviceModeTransformation';
import {
  dummyDataplaneHost,
  dummyWriteKey,
  authToken,
  dmtSuccessResponse,
} from '../../__fixtures__/fixtures';
import { server } from '../../__fixtures__/msw.server';
import { resetState, state } from '../../__mocks__/state';
import type { RetryQueue } from '../../src/utilities/retryQueue/RetryQueue';
import type { QueueItem, QueueItemData } from '../../src/types/plugins';

jest.mock('@rudderstack/analytics-js-common/utilities/uuId', () => ({
  ...jest.requireActual('@rudderstack/analytics-js-common/utilities/uuId'),
  generateUUID: jest.fn(() => 'sample_uuid'),
}));

describe('Device mode transformation plugin', () => {
  beforeAll(() => {
    server.listen();
    resetState();
    batch(() => {
      state.lifecycle.writeKey.value = dummyWriteKey;
      state.lifecycle.activeDataplaneUrl.value = dummyDataplaneHost;
      state.session.authToken.value = authToken;
    });
  });

  afterAll(() => {
    server.close();
  });

  const destinations = [
    {
      id: 'id1',
      displayName: 'Destination 1',
      userFriendlyId: 'Destination_568fhgvb7689',
      shouldApplyDeviceModeTransformation: true,
      propagateEventsUntransformedOnError: false,
      config: {},
    },
    {
      id: 'id2',
      displayName: 'Destination 2',
      userFriendlyId: 'Destination_0986fhgvb7689',
      shouldApplyDeviceModeTransformation: true,
      propagateEventsUntransformedOnError: true,
      config: {},
    },
    {
      id: 'id3',
      displayName: 'Destination 3',
      userFriendlyId: 'Destination_123fhgvb7689',
      shouldApplyDeviceModeTransformation: true,
      propagateEventsUntransformedOnError: false,
      config: {},
    },
  ];
  const destinationIds = ['id1', 'id2', 'id3'];

  it('should add DeviceModeTransformation plugin in the loaded plugin list', () => {
    DeviceModeTransformation().initialize?.(state);
    expect(state.plugins.loadedPlugins.value.includes('DeviceModeTransformation')).toBe(true);
  });

  it('should return a queue object on init', () => {
    const queue = (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.init?.(
      state,
      defaultPluginsManager,
      defaultHttpClient,
      defaultStoreManager,
      defaultErrorHandler,
      defaultLogger,
    ) as RetryQueue;

    expect(queue).toBeDefined();
    // Must not collide with the XhrQueue name (`rudder_<writeKey>`); a shared name
    // lets either queue reclaim the other's items. See SDK-5473.
    expect(queue.name).toBe('rudder_dmt_dummy-write-key');
  });

  it('should add item in queue on enqueue', () => {
    const queue = (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.init?.(
      state,
      defaultPluginsManager,
      defaultHttpClient,
      defaultStoreManager,
      defaultErrorHandler,
      defaultLogger,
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

    (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
      state,
      queue,
      event,
      destinations,
    );

    expect(addItemSpy).toHaveBeenCalledWith({
      token: authToken,
      destinationIds,
      event,
    });

    addItemSpy.mockRestore();
  });

  it('should process queue item on start', () => {
    // Mock the implementation of getAsyncData to return a successful response
    defaultHttpClient.getAsyncData.mockImplementation(({ callback }) => {
      callback(true);
    });

    const queue = (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.init?.(
      state,
      defaultPluginsManager,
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

    (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
      state,
      queue,
      event,
      destinations,
    );

    // Explicitly start the queue to process the item
    // In actual implementation, this is done based on the state signals
    queue.start();

    expect(queueProcessCbSpy).toHaveBeenCalledWith(
      {
        token: authToken,
        destinationIds,
        event,
      },
      expect.any(Function),
      {
        willBeRetried: true,
        retryAttemptNumber: 0,
        maxRetryAttempts: 3,
        reclaimed: false,
        timeSinceFirstAttempt: expect.any(Number),
        timeSinceLastAttempt: expect.any(Number),
        isPageAccessible: true,
        retryReason: 'client-network',
      },
    );

    // Item is successfully processed and removed from queue
    expect((queue.getStorageEntry('queue') as QueueItem<QueueItemData>[]).length).toBe(0);

    queueProcessCbSpy.mockRestore();
    defaultHttpClient.getAsyncData.mockRestore();
  });

  it('should process transformed events in case of successful transformation', () => {
    // Mock the implementation of getAsyncData to return a successful response
    defaultHttpClient.getAsyncData.mockImplementation(({ callback }) => {
      callback(JSON.stringify(dmtSuccessResponse), { xhr: { status: 200 } });
    });

    const mockSendTransformedEventToDestinations = jest.spyOn(
      utils,
      'sendTransformedEventsToDestinations',
    );

    const queue = (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.init?.(
      state,
      defaultPluginsManager,
      defaultHttpClient,
      defaultStoreManager,
      defaultErrorHandler,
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

    queue.start();
    (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
      state,
      queue,
      event,
      destinations,
    );

    expect(mockSendTransformedEventToDestinations).toHaveBeenCalledTimes(1);
    expect(mockSendTransformedEventToDestinations).toHaveBeenCalledWith(
      state,
      defaultPluginsManager,
      { orderNo: 1, destinationIds, event },
      JSON.stringify(dmtSuccessResponse),
      200,
      defaultErrorHandler,
      defaultLogger,
    );

    mockSendTransformedEventToDestinations.mockRestore();
    defaultHttpClient.getAsyncData.mockRestore();
  });
  it('should not process transformed events in case of unsuccessful transformation', () => {
    // Mock the implementation of getAsyncData to return a retryable error response
    defaultHttpClient.getAsyncData.mockImplementation(({ callback }) => {
      callback(false, { error: 'some error', xhr: { status: 502 } });
    });

    const mockSendTransformedEventToDestinations = jest.spyOn(
      utils,
      'sendTransformedEventsToDestinations',
    );

    const queue = (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.init?.(
      state,
      defaultPluginsManager,
      defaultHttpClient,
      defaultStoreManager,
      defaultErrorHandler,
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

    queue.start();
    (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
      state,
      queue,
      event,
      destinations,
    );

    expect(mockSendTransformedEventToDestinations).not.toHaveBeenCalled();
    // The element is requeued
    expect(queue.getStorageEntry('queue')).toStrictEqual([
      {
        item: {
          token: authToken,
          destinationIds,
          event,
        },
        attemptNumber: 1,
        firstAttemptedAt: expect.any(Number),
        lastAttemptedAt: expect.any(Number),
        reclaimed: undefined,
        retryReason: expect.any(String),
        id: 'sample_uuid',
        time: expect.any(Number),
        // time: 1 + 500 * 2 ** 1, // this is the delay calculation in RetryQueue
        type: 'Single',
      },
    ]);
    mockSendTransformedEventToDestinations.mockRestore();
  });

  describe('Cloned destinations support', () => {
    it('should collect unique destination IDs from cloned destinations in enqueue', () => {
      const queue = (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.init?.(
        state,
        defaultPluginsManager,
        defaultHttpClient,
        defaultStoreManager,
        defaultErrorHandler,
        defaultLogger,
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

      // Use only cloned destinations with same originalId
      const clonedDestinations = [
        {
          id: 'id4_1',
          originalId: 'id4',
          displayName: 'Destination 4',
          userFriendlyId: 'Destination_123fhgvb4567_1',
          shouldApplyDeviceModeTransformation: true,
          propagateEventsUntransformedOnError: false,
          cloned: true,
          overridden: true,
          config: {
            apiKey: 'cloneA',
          },
        },
        {
          id: 'id4_2',
          originalId: 'id4',
          displayName: 'Destination 4',
          userFriendlyId: 'Destination_123fhgvb4567_2',
          shouldApplyDeviceModeTransformation: true,
          propagateEventsUntransformedOnError: false,
          cloned: true,
          overridden: true,
          config: {
            apiKey: 'cloneB',
          },
        },
      ];

      (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
        state,
        queue,
        event,
        clonedDestinations,
      );

      // Should only include unique destination IDs based on originalId
      expect(addItemSpy).toHaveBeenCalledWith({
        token: authToken,
        destinationIds: ['id4'], // Only one unique ID despite multiple clones
        event,
      });

      addItemSpy.mockRestore();
    });

    it('should collect unique destination IDs from mixed original and cloned destinations', () => {
      const queue = (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.init?.(
        state,
        defaultPluginsManager,
        defaultHttpClient,
        defaultStoreManager,
        defaultErrorHandler,
        defaultLogger,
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

      // Mix of original and cloned destinations
      const mixedDestinations = [
        {
          id: 'id1',
          displayName: 'Destination 1',
          userFriendlyId: 'Destination_568fhgvb7689',
          shouldApplyDeviceModeTransformation: true,
          propagateEventsUntransformedOnError: false,
          config: {},
        },
        {
          id: 'id4_1',
          originalId: 'id4',
          displayName: 'Destination 4',
          userFriendlyId: 'Destination_123fhgvb4567_1',
          shouldApplyDeviceModeTransformation: true,
          propagateEventsUntransformedOnError: false,
          cloned: true,
          overridden: true,
          config: {
            apiKey: 'cloneA',
          },
        },
        {
          id: 'id4_2',
          originalId: 'id4',
          displayName: 'Destination 4',
          userFriendlyId: 'Destination_123fhgvb4567_2',
          shouldApplyDeviceModeTransformation: true,
          propagateEventsUntransformedOnError: false,
          cloned: true,
          overridden: true,
          config: {
            apiKey: 'cloneB',
          },
        },
      ];

      (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
        state,
        queue,
        event,
        mixedDestinations,
      );

      // Should collect unique IDs: id1 from original destination, id4 from cloned destinations
      expect(addItemSpy).toHaveBeenCalledWith({
        token: authToken,
        destinationIds: ['id1', 'id4'], // Two unique IDs
        event,
      });

      addItemSpy.mockRestore();
    });

    it('should process transformed events for cloned destinations successfully', () => {
      // Mock successful response with cloned destination data
      const dmtSuccessResponseForCloned = {
        transformedBatch: [
          {
            id: 'id4', // Original ID used in transformation response
            payload: [
              {
                orderNo: 1,
                status: '200',
                event: {
                  type: 'track',
                  event: 'test_transformed',
                  userId: 'test',
                  properties: {
                    test: 'test_transformed',
                  },
                },
              },
            ],
          },
        ],
      };

      defaultHttpClient.getAsyncData.mockImplementation(({ callback }) => {
        callback(JSON.stringify(dmtSuccessResponseForCloned), { xhr: { status: 200 } });
      });

      const mockSendTransformedEventToDestinations = jest.spyOn(
        utils,
        'sendTransformedEventsToDestinations',
      );

      const queue = (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.init?.(
        state,
        defaultPluginsManager,
        defaultHttpClient,
        defaultStoreManager,
        defaultErrorHandler,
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

      // Use only cloned destinations
      const clonedDestinations = [
        {
          id: 'id4_1',
          originalId: 'id4',
          displayName: 'Destination 4',
          userFriendlyId: 'Destination_123fhgvb4567_1',
          shouldApplyDeviceModeTransformation: true,
          propagateEventsUntransformedOnError: false,
          cloned: true,
          overridden: true,
          config: {
            apiKey: 'cloneA',
          },
        },
        {
          id: 'id4_2',
          originalId: 'id4',
          displayName: 'Destination 4',
          userFriendlyId: 'Destination_123fhgvb4567_2',
          shouldApplyDeviceModeTransformation: true,
          propagateEventsUntransformedOnError: false,
          cloned: true,
          overridden: true,
          config: {
            apiKey: 'cloneB',
          },
        },
      ];

      queue.start();
      (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
        state,
        queue,
        event,
        clonedDestinations,
      );

      expect(mockSendTransformedEventToDestinations).toHaveBeenCalledTimes(1);
      expect(mockSendTransformedEventToDestinations).toHaveBeenCalledWith(
        state,
        defaultPluginsManager,
        { orderNo: 1, destinationIds: ['id4'], event }, // Original ID used for transformation
        JSON.stringify(dmtSuccessResponseForCloned),
        200,
        defaultErrorHandler,
        defaultLogger,
      );

      mockSendTransformedEventToDestinations.mockRestore();
      defaultHttpClient.getAsyncData.mockRestore();
    });

    it('should handle empty destination array without errors', () => {
      const queue = (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.init?.(
        state,
        defaultPluginsManager,
        defaultHttpClient,
        defaultStoreManager,
        defaultErrorHandler,
        defaultLogger,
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

      (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
        state,
        queue,
        event,
        [], // Empty destinations array
      );

      expect(addItemSpy).toHaveBeenCalledWith({
        token: authToken,
        destinationIds: [], // Empty array
        event,
      });

      addItemSpy.mockRestore();
    });

    it('should not duplicate destination IDs when multiple clones have different originalIds', () => {
      const queue = (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.init?.(
        state,
        defaultPluginsManager,
        defaultHttpClient,
        defaultStoreManager,
        defaultErrorHandler,
        defaultLogger,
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

      // Destinations with different originalIds
      const destinationsWithDifferentOriginalIds = [
        {
          id: 'id4_1',
          originalId: 'id4',
          displayName: 'Destination 4',
          userFriendlyId: 'Destination_123fhgvb4567_1',
          shouldApplyDeviceModeTransformation: true,
          propagateEventsUntransformedOnError: false,
          cloned: true,
          overridden: true,
          config: {
            apiKey: 'cloneA',
          },
        },
        {
          id: 'id5_1',
          originalId: 'id5',
          displayName: 'Destination 5',
          userFriendlyId: 'Destination_123fhgvb5678_1',
          shouldApplyDeviceModeTransformation: true,
          propagateEventsUntransformedOnError: false,
          cloned: true,
          overridden: true,
          config: {
            apiKey: 'cloneB',
          },
        },
      ];

      (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
        state,
        queue,
        event,
        destinationsWithDifferentOriginalIds,
      );

      // Should include both unique originalIds
      expect(addItemSpy).toHaveBeenCalledWith({
        token: authToken,
        destinationIds: ['id4', 'id5'], // Two different original IDs
        event,
      });

      addItemSpy.mockRestore();
    });
  });

  describe('Opt-in transformation request batching', () => {
    const plugin = DeviceModeTransformation().transformEvent as ExtensionPoint;
    const initializedDestinations: Destination[] = destinations.map(dest => ({
      ...dest,
      enabled: true,
      config: {
        blacklistedEvents: [],
        whitelistedEvents: [],
        eventFilteringOption: 'disable',
        consentManagement: [],
        connectionMode: 'device',
      },
    }));
    const makeEvent = (id: string) =>
      ({
        type: 'track',
        event: `event_${id}`,
        userId: 'test',
        properties: { id },
        anonymousId: 'sampleAnonId',
        messageId: `msg_${id}`,
        originalTimestamp: '2026-12-10T00:00:00Z',
      }) as unknown as RudderEvent;

    const startQueue = () => {
      const queue = plugin.init?.(
        state,
        defaultPluginsManager,
        defaultHttpClient,
        defaultStoreManager,
        defaultErrorHandler,
        defaultLogger,
      ) as RetryQueue;
      jest.spyOn(queue.schedule, 'now').mockImplementation(Date.now);
      queue.start();
      return queue;
    };

    let originalInitializedDestinations: Destination[];

    beforeEach(() => {
      originalInitializedDestinations = state.nativeDestinations.initializedDestinations.value;
    });

    afterEach(() => {
      jest.useRealTimers();
      state.nativeDestinations.initializedDestinations.value = originalInitializedDestinations;
      state.loadOptions.value.transformationQueueOptions = {};
      state.session.authToken.value = authToken;
      defaultHttpClient.getAsyncData.mockRestore();
      jest.restoreAllMocks();
    });

    it('sends one request per event and does not register page listeners with only queueOptions.batch enabled', () => {
      state.loadOptions.value.transformationQueueOptions = undefined;
      const originalQueueOptions = state.loadOptions.value.queueOptions;
      state.loadOptions.value.queueOptions = { batch: { enabled: true } };
      const windowListener = jest.spyOn(globalThis, 'addEventListener');
      const documentListener = jest.spyOn(document, 'addEventListener');
      defaultHttpClient.getAsyncData.mockReset().mockImplementation(({ callback }) => {
        callback(JSON.stringify({ transformedBatch: [] }), { xhr: { status: 200 } });
      });
      const queue = startQueue();

      try {
        expect(queue.batch.enabled).toBe(false);
        plugin.enqueue?.(state, queue, makeEvent('1'), destinations);
        plugin.enqueue?.(state, queue, makeEvent('2'), destinations);
        expect(
          defaultHttpClient.getAsyncData.mock.calls.map(([{ options }]) =>
            JSON.parse(options.data).batch.map(
              ({ event }: { event: RudderEvent }) => event.messageId,
            ),
          ),
        ).toEqual([['msg_1'], ['msg_2']]);
        expect(windowListener).not.toHaveBeenCalled();
        expect(documentListener).not.toHaveBeenCalled();
      } finally {
        queue.stop();
        state.loadOptions.value.queueOptions = originalQueueOptions;
      }
    });

    it('flushes buffered events in one request on page leave', () => {
      jest.useFakeTimers();
      state.loadOptions.value.transformationQueueOptions = { batch: { enabled: true } };
      const page = new EventTarget();
      jest.spyOn(document, 'addEventListener').mockImplementation(page.addEventListener.bind(page));
      defaultHttpClient.getAsyncData.mockReset().mockImplementation(({ callback }) => {
        callback(JSON.stringify({ transformedBatch: [] }), { xhr: { status: 200 } });
      });
      const queue = startQueue();

      try {
        plugin.enqueue?.(state, queue, makeEvent('1'), destinations);
        plugin.enqueue?.(state, queue, makeEvent('2'), destinations);
        expect(defaultHttpClient.getAsyncData).not.toHaveBeenCalled();

        page.dispatchEvent(new Event('pagehide'));
        expect(defaultHttpClient.getAsyncData).toHaveBeenCalledTimes(1);
        expect(
          JSON.parse(defaultHttpClient.getAsyncData.mock.calls[0]![0].options.data).batch,
        ).toHaveLength(2);
        jest.advanceTimersByTime(1000);
        expect(defaultHttpClient.getAsyncData).toHaveBeenCalledTimes(1);
      } finally {
        queue.stop();
      }
    });

    it('finishes an invalid batch without sending or retrying it and processes the next batch', () => {
      state.loadOptions.value.transformationQueueOptions = {
        batch: { enabled: true, maxItems: 1 },
      };
      const plugin = DeviceModeTransformation().transformEvent as ExtensionPoint;
      const queue = plugin.init?.(
        state,
        defaultPluginsManager,
        defaultHttpClient,
        defaultStoreManager,
        defaultErrorHandler,
        defaultLogger,
      ) as RetryQueue;
      defaultHttpClient.getAsyncData.mockImplementation(({ callback }) => {
        callback(JSON.stringify({ transformedBatch: [] }), { xhr: { status: 200 } });
      });

      queue.start();
      try {
        queue.addItem({ event: makeEvent('invalid'), token: authToken });
        expect(defaultErrorHandler.onError).toHaveBeenCalledWith(
          expect.objectContaining({
            customMessage: expect.stringContaining('Invalid destination IDs'),
          }),
        );
        expect(defaultHttpClient.getAsyncData).not.toHaveBeenCalled();
        expect(queue.getStorageEntry('inProgress')).toEqual({});
        expect(queue.getStorageEntry('queue')).toEqual([]);

        plugin.enqueue?.(state, queue, makeEvent('valid'), destinations);
        expect(defaultHttpClient.getAsyncData).toHaveBeenCalledTimes(1);
      } finally {
        queue.stop();
      }
    });

    it('should batch events up to maxItems and send a single /transform request with sequential orderNo', () => {
      state.loadOptions.value.transformationQueueOptions = {
        batch: {
          enabled: true,
          maxItems: 2,
          flushInterval: 1000,
        },
      };

      const sentPayloads: any[] = [];
      defaultHttpClient.getAsyncData.mockImplementation(({ options, callback }) => {
        sentPayloads.push(JSON.parse(options.data));
        callback(
          JSON.stringify({
            transformedBatch: [
              {
                id: 'id1',
                payload: [
                  { orderNo: 1, status: '200', event: makeEvent('1') },
                  { orderNo: 2, status: '200', event: makeEvent('2') },
                ],
              },
            ],
          }),
          { xhr: { status: 200 } },
        );
      });

      const sendBatchSpy = jest.spyOn(utils, 'sendTransformedEventsToDestinations');
      const queue = (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.init?.(
        state,
        defaultPluginsManager,
        defaultHttpClient,
        defaultStoreManager,
        defaultErrorHandler,
        defaultLogger,
      ) as RetryQueue;

      expect(queue.batch.enabled).toBe(true);
      expect(queue.batch.maxItems).toBe(2);
      expect(queue.batch.flushInterval).toBe(1000);

      queue.start();

      const event1 = makeEvent('1');
      const event2 = makeEvent('2');

      (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
        state,
        queue,
        event1,
        [destinations[0]],
      );
      expect(sentPayloads).toHaveLength(0);

      (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
        state,
        queue,
        event2,
        [destinations[0], destinations[1]],
      );

      expect(sentPayloads).toHaveLength(1);
      expect(sentPayloads[0]).toEqual({
        metadata: {
          'Custom-Authorization': authToken,
        },
        batch: [
          { orderNo: 1, destinationIds: ['id1'], event: event1 },
          { orderNo: 2, destinationIds: ['id1', 'id2'], event: event2 },
        ],
      });
      expect(sendBatchSpy).toHaveBeenCalledTimes(1);

      queue.stop();
    });

    it('flushes by count and timer without registering page listeners in a worker', () => {
      jest.useFakeTimers();
      state.loadOptions.value.transformationQueueOptions = {
        batch: { enabled: true, maxItems: 2, flushInterval: 1000 },
      };
      const plugin = DeviceModeTransformation().transformEvent as ExtensionPoint;
      const worker = Object.create(globalThis, { document: { value: undefined } });
      const listen = jest.fn();
      worker.addEventListener = listen;
      const scope = jest.replaceProperty(globalThis, 'globalThis', worker);
      defaultHttpClient.getAsyncData.mockImplementation(({ callback }) => {
        callback(JSON.stringify({ transformedBatch: [] }), { xhr: { status: 200 } });
      });
      let queue: RetryQueue | undefined;
      try {
        queue = plugin.init?.(
          state,
          defaultPluginsManager,
          defaultHttpClient,
          defaultStoreManager,
          defaultErrorHandler,
          defaultLogger,
        ) as RetryQueue;
        expect(listen).not.toHaveBeenCalled();
        queue.start();
        plugin.enqueue?.(state, queue, makeEvent('1'), destinations);
        plugin.enqueue?.(state, queue, makeEvent('2'), destinations);
        expect(defaultHttpClient.getAsyncData).toHaveBeenCalledTimes(1);
        plugin.enqueue?.(state, queue, makeEvent('3'), destinations);
        jest.advanceTimersByTime(1000);
        expect(defaultHttpClient.getAsyncData).toHaveBeenCalledTimes(2);
      } finally {
        queue?.stop();
        scope.restore();
      }
    });

    it('should flush a partial batch after flushInterval using default 12 items / 1000 ms', () => {
      jest.useFakeTimers();
      state.loadOptions.value.transformationQueueOptions = {
        batch: {
          enabled: true,
        },
      };

      const sentPayloads: any[] = [];
      defaultHttpClient.getAsyncData.mockImplementation(({ options, callback }) => {
        sentPayloads.push(JSON.parse(options.data));
        callback(JSON.stringify({ transformedBatch: [] }), { xhr: { status: 200 } });
      });

      const queue = (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.init?.(
        state,
        defaultPluginsManager,
        defaultHttpClient,
        defaultStoreManager,
        defaultErrorHandler,
        defaultLogger,
      ) as RetryQueue;

      expect(queue.batch.maxItems).toBe(12);
      expect(queue.batch.flushInterval).toBe(1000);

      queue.start();
      (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
        state,
        queue,
        makeEvent('1'),
        [destinations[0]],
      );

      expect(sentPayloads).toHaveLength(0);
      jest.advanceTimersByTime(1000);
      expect(sentPayloads).toHaveLength(1);
      expect(sentPayloads[0].batch).toHaveLength(1);
      expect(sentPayloads[0].batch[0].orderNo).toBe(1);

      queue.stop();
    });

    it('should respect the destination error policy on HTTP 404 for a one-event batch', () => {
      state.loadOptions.value.transformationQueueOptions = {
        batch: { enabled: true, maxItems: 1 },
      };
      defaultHttpClient.getAsyncData.mockImplementation(({ callback }) => {
        callback(false, { error: 'Not Found', xhr: { status: 404 } });
      });

      state.nativeDestinations.initializedDestinations.value = initializedDestinations;
      const queue = startQueue();
      const event = makeEvent('1');
      try {
        defaultPluginsManager.invokeSingle.mockClear();
        plugin.enqueue?.(state, queue, event, destinations);

        expect(defaultPluginsManager.invokeSingle).toHaveBeenCalledTimes(1);
        expect(defaultPluginsManager.invokeSingle).toHaveBeenCalledWith(
          'destinationsEventsQueue.enqueueEventToDestination',
          state,
          event,
          expect.objectContaining({ id: 'id2' }),
          defaultErrorHandler,
          defaultLogger,
        );
      } finally {
        queue.stop();
      }
    });

    it('should flush pending batch before enqueueing an event with a different authToken', () => {
      state.loadOptions.value.transformationQueueOptions = {
        batch: {
          enabled: true,
          maxItems: 5,
          flushInterval: 1000,
        },
      };

      const sentPayloads: any[] = [];
      defaultHttpClient.getAsyncData.mockImplementation(({ options, callback }) => {
        sentPayloads.push(JSON.parse(options.data));
        callback(JSON.stringify({ transformedBatch: [] }), { xhr: { status: 200 } });
      });

      const queue = (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.init?.(
        state,
        defaultPluginsManager,
        defaultHttpClient,
        defaultStoreManager,
        defaultErrorHandler,
        defaultLogger,
      ) as RetryQueue;

      queue.start();

      state.session.authToken.value = 'token-A';
      (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
        state,
        queue,
        makeEvent('1'),
        [destinations[0]],
      );
      expect(sentPayloads).toHaveLength(0);

      // Token changes: event 1 must flush with token-A, and event 2 stays buffered with token-B
      state.session.authToken.value = 'token-B';
      (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
        state,
        queue,
        makeEvent('2'),
        [destinations[0]],
      );

      expect(sentPayloads).toHaveLength(1);
      expect(sentPayloads[0].metadata['Custom-Authorization']).toBe('token-A');
      expect(sentPayloads[0].batch.map((b: any) => b.event.messageId)).toEqual(['msg_1']);

      queue.flushBatch();
      expect(sentPayloads).toHaveLength(2);
      expect(sentPayloads[1].metadata['Custom-Authorization']).toBe('token-B');
      expect(sentPayloads[1].batch.map((b: any) => b.event.messageId)).toEqual(['msg_2']);

      queue.stop();
    });

    it.each([
      { error: 'Bad Gateway', status: 502 },
      { error: 'Network Error', status: 0 },
    ])(
      'retries the entire batch on $error and falls back only after retries are exhausted',
      ({ error, status }) => {
        jest.useFakeTimers();
        state.loadOptions.value.transformationQueueOptions = {
          batch: { enabled: true, maxItems: 2 },
        };
        state.nativeDestinations.initializedDestinations.value = initializedDestinations;
        defaultPluginsManager.invokeSingle.mockClear();
        defaultHttpClient.getAsyncData.mockReset().mockImplementation(({ callback }) => {
          callback(false, { error, xhr: { status } });
        });
        const queue = startQueue();
        const first = makeEvent('1');
        const second = makeEvent('2');

        try {
          plugin.enqueue?.(state, queue, first, destinations);
          plugin.enqueue?.(state, queue, second, destinations);
          expect(defaultHttpClient.getAsyncData).toHaveBeenCalledTimes(1);
          jest.advanceTimersByTime(500);
          expect(defaultHttpClient.getAsyncData).toHaveBeenCalledTimes(2);
          jest.advanceTimersByTime(1000);
          expect(defaultHttpClient.getAsyncData).toHaveBeenCalledTimes(3);
          expect(defaultPluginsManager.invokeSingle).not.toHaveBeenCalled();

          jest.advanceTimersByTime(2000);
          expect(defaultHttpClient.getAsyncData).toHaveBeenCalledTimes(4);
          const bodies = defaultHttpClient.getAsyncData.mock.calls.map(
            ([{ options }]) => options.data,
          );
          expect(new Set(bodies).size).toBe(1);
          expect(JSON.parse(bodies[0]).batch).toHaveLength(2);
          expect(
            defaultPluginsManager.invokeSingle.mock.calls.map(([, , event, dest]) => [
              event,
              dest.id,
            ]),
          ).toEqual([
            [first, 'id2'],
            [second, 'id2'],
          ]);
        } finally {
          queue.stop();
        }
      },
    );

    it('should measure batch maxSize in UTF-8 bytes rather than UTF-16 code units', () => {
      state.loadOptions.value.transformationQueueOptions = {
        batch: {
          enabled: true,
          maxItems: 12,
          maxSize: 2000,
          flushInterval: 1000,
        },
      };

      const sentPayloads: any[] = [];
      defaultHttpClient.getAsyncData.mockImplementation(({ options, callback }) => {
        sentPayloads.push(JSON.parse(options.data));
        callback(JSON.stringify({ transformedBatch: [] }), { xhr: { status: 200 } });
      });

      const queue = (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.init?.(
        state,
        defaultPluginsManager,
        defaultHttpClient,
        defaultStoreManager,
        defaultErrorHandler,
        defaultLogger,
      ) as RetryQueue;

      queue.start();

      // Each event has 500 multi-byte 'é' characters (~1000 UTF-8 bytes each, ~500 UTF-16 units)
      const multiByteEvent1 = {
        ...makeEvent('1'),
        properties: { text: new Array(501).join('é') },
      } as unknown as RudderEvent;
      const multiByteEvent2 = {
        ...makeEvent('2'),
        properties: { text: new Array(501).join('é') },
      } as unknown as RudderEvent;

      (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
        state,
        queue,
        multiByteEvent1,
        [destinations[0]],
      );
      expect(sentPayloads).toHaveLength(0);

      // Adding the 2nd event exceeds 2000 UTF-8 bytes (even though UTF-16 length is < 2000),
      // so the 1st event flushes immediately and the 2nd stays buffered.
      (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
        state,
        queue,
        multiByteEvent2,
        [destinations[0]],
      );

      expect(sentPayloads).toHaveLength(1);
      expect(sentPayloads[0].batch).toHaveLength(1);
      expect(sentPayloads[0].batch[0].event.messageId).toBe('msg_1');

      queue.stop();
    });

    it('should enforce maxSize cap even when maxItems is reached on the same event', () => {
      state.loadOptions.value.transformationQueueOptions = {
        batch: {
          enabled: true,
          maxItems: 2,
          maxSize: 1024 * 1024, // clamped to 512 KB by RetryQueue
          flushInterval: 1000,
        },
      };

      const sentPayloads: any[] = [];
      defaultHttpClient.getAsyncData.mockImplementation(({ options, callback }) => {
        sentPayloads.push(JSON.parse(options.data));
        callback(JSON.stringify({ transformedBatch: [] }), { xhr: { status: 200 } });
      });

      const queue = (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.init?.(
        state,
        defaultPluginsManager,
        defaultHttpClient,
        defaultStoreManager,
        defaultErrorHandler,
        defaultLogger,
      ) as RetryQueue;

      queue.start();

      // Two events (~270 KB each): reaching maxItems=2 pushes combined payload > 512 KB
      const largeEvent1 = {
        ...makeEvent('1'),
        properties: { blob: new Array(270001).join('a') },
      } as unknown as RudderEvent;
      const largeEvent2 = {
        ...makeEvent('2'),
        properties: { blob: new Array(270001).join('b') },
      } as unknown as RudderEvent;

      (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
        state,
        queue,
        largeEvent1,
        [destinations[0]],
      );
      expect(sentPayloads).toHaveLength(0);

      (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
        state,
        queue,
        largeEvent2,
        [destinations[0]],
      );

      // Must dispatch only event 1 (within 512 KB) and keep event 2 buffered for the next batch
      expect(sentPayloads).toHaveLength(1);
      expect(sentPayloads[0].batch).toHaveLength(1);
      expect(sentPayloads[0].batch[0].event.messageId).toBe('msg_1');

      queue.flushBatch();
      expect(sentPayloads).toHaveLength(2);
      expect(sentPayloads[1].batch).toHaveLength(1);
      expect(sentPayloads[1].batch[0].event.messageId).toBe('msg_2');

      queue.stop();
    });

    it('immediately dispatches an oversized singleton and respects destination policy on HTTP 413', () => {
      state.loadOptions.value.transformationQueueOptions = {
        batch: {
          enabled: true,
          maxItems: 5,
          maxSize: 500,
          flushInterval: 1000,
        },
      };

      state.nativeDestinations.initializedDestinations.value = initializedDestinations;
      defaultPluginsManager.invokeSingle.mockClear();
      defaultHttpClient.getAsyncData.mockReset().mockImplementation(({ callback }) => {
        callback(false, { error: 'Payload Too Large', xhr: { status: 413 } });
      });
      const queue = startQueue();
      const oversizedEvent = {
        ...makeEvent('1'),
        properties: { blob: new Array(1001).join('x') },
      } as unknown as RudderEvent;

      try {
        plugin.enqueue?.(state, queue, oversizedEvent, destinations);
        expect(defaultHttpClient.getAsyncData).toHaveBeenCalledTimes(1);
        const request = JSON.parse(defaultHttpClient.getAsyncData.mock.calls[0]![0].options.data);
        expect(request.batch.map(({ event }: { event: RudderEvent }) => event)).toEqual([
          oversizedEvent,
        ]);
        expect(
          defaultPluginsManager.invokeSingle.mock.calls.map(([, , event, dest]) => [
            event,
            dest.id,
          ]),
        ).toEqual([[oversizedEvent, 'id2']]);
        expect(queue.getStorageEntry('queue')).toEqual([]);
      } finally {
        queue.stop();
      }
    });

    it.each([false, true])(
      'dispatches both parts of a size split immediately (reentrant enqueue: %s)',
      reentrant => {
        state.loadOptions.value.transformationQueueOptions = {
          batch: {
            enabled: true,
            maxItems: 5,
            maxSize: 600,
            flushInterval: 1000,
          },
        };

        const sentPayloads: any[] = [];
        let queueRef: RetryQueue | undefined;
        let triggeredReentrant = false;

        defaultHttpClient.getAsyncData.mockImplementation(({ options, callback }) => {
          const parsed = JSON.parse(options.data);
          sentPayloads.push(parsed);
          // On first batch dispatch (prefix event 1), synchronously enqueue event 3
          if (reentrant && !triggeredReentrant && queueRef) {
            triggeredReentrant = true;
            (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
              state,
              queueRef,
              makeEvent('3'),
              [destinations[0]],
            );
          }
          callback(JSON.stringify({ transformedBatch: [] }), { xhr: { status: 200 } });
        });

        const queue = (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.init?.(
          state,
          defaultPluginsManager,
          defaultHttpClient,
          defaultStoreManager,
          defaultErrorHandler,
          defaultLogger,
        ) as RetryQueue;
        queueRef = queue;

        queue.start();

        // Event 1 fits under 600 bytes; Event 2 is oversized (> 600 bytes) on its own,
        // forcing a split that dispatches Event 1 and Event 2 immediately.
        (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
          state,
          queue,
          makeEvent('1'),
          [destinations[0]],
        );
        (DeviceModeTransformation()?.transformEvent as ExtensionPoint)?.enqueue?.(
          state,
          queue,
          {
            ...makeEvent('2'),
            properties: { blob: new Array(1001).join('z') },
          } as unknown as RudderEvent,
          [destinations[0]],
        );

        expect(sentPayloads.map(p => p.batch[0].event.messageId)).toEqual(['msg_1', 'msg_2']);
        // Flush any event added by the synchronous callback.
        queue.flushBatch();

        const allSentIds = sentPayloads.flatMap(p => p.batch.map((b: any) => b.event.messageId));
        expect(allSentIds).toEqual(reentrant ? ['msg_1', 'msg_2', 'msg_3'] : ['msg_1', 'msg_2']);

        queue.stop();
      },
    );
  });
});
