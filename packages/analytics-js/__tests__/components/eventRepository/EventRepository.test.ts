import { batch } from '@preact/signals-core';
import type { IPluginsManager } from '@rudderstack/analytics-js-common/types/PluginsManager';
import type {
  Destination,
  DestinationConfig,
} from '@rudderstack/analytics-js-common/types/Destination';
import type { RudderEvent } from '@rudderstack/analytics-js-common/types/Event';
import type { IntegrationOpts } from '@rudderstack/analytics-js-common/types/Integration';
import { defaultErrorHandler } from '@rudderstack/analytics-js-common/__mocks__/ErrorHandler';
import { defaultLogger } from '@rudderstack/analytics-js-common/__mocks__/Logger';
import { defaultHttpClient } from '../../../src/services/HttpClient';
import { EventRepository } from '../../../src/components/eventRepository';
import { state, resetState } from '../../../src/state';
import { PluginsManager } from '../../../src/components/pluginsManager';
import { defaultPluginEngine } from '../../../src/services/PluginEngine';
import { StoreManager } from '../../../src/services/StoreManager';

describe('EventRepository', () => {
  const defaultPluginsManager = new PluginsManager(
    defaultPluginEngine,
    defaultErrorHandler,
    defaultLogger,
  );

  const defaultStoreManager = new StoreManager(
    defaultPluginsManager,
    defaultErrorHandler,
    defaultLogger,
  );

  const mockDestinationsEventsQueue = {
    scheduleTimeoutActive: false,
    start: jest.fn(),
    clear: jest.fn(),
  };

  const mockDataplaneEventsQueue = {
    scheduleTimeoutActive: false,
    start: jest.fn(),
    clear: jest.fn(),
  };

  const mockDMTEventsQueue = {
    scheduleTimeoutActive: false,
    start: jest.fn(),
    clear: jest.fn(),
  };

  const mockPluginsManager = {
    invokeSingle: (extPoint: string) => {
      if (extPoint === 'destinationsEventsQueue.init') {
        return mockDestinationsEventsQueue;
      }
      if (extPoint === 'transformEvent.init') {
        return mockDMTEventsQueue;
      }
      return mockDataplaneEventsQueue;
    },
    invokeMultiple: () => [],
  } as unknown as IPluginsManager;

  const testEvent = {
    type: 'track',
    event: 'test-event',
    userId: 'test-user',
    properties: {
      test: 'test',
    },
    integrations: {
      All: true,
    },
  } as unknown as RudderEvent;

  const activeDestinationsWithHybridMode = [
    {
      id: 'test-destination',
      displayName: 'Test Destination',
      config: {
        connectionMode: 'hybrid',
      } as unknown as DestinationConfig,
    } as Destination,
    {
      id: 'test-destination-2',
      displayName: 'Test Destination 2',
      config: {
        useNativeSDK: false,
        connectionMode: 'cloud',
      } as unknown as DestinationConfig,
    } as Destination,
  ];

  beforeEach(() => {
    batch(() => {
      resetState();
    });
  });

  describe('enqueue data plane integrations', () => {
    const destinationName = 'Google Analytics 4 (GA4)';
    const destinationData = { clientId: 'sdk-client', sessionId: 'sdk-session', sessionNumber: 1 };

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it.each<[string, IntegrationOpts, IntegrationOpts]>([
      ['All is absent', {}, { [destinationName]: destinationData }],
      ['All is true', { All: true }, { All: true, [destinationName]: destinationData }],
      [
        'the destination is enabled',
        { All: false, [destinationName]: true },
        { All: false, [destinationName]: destinationData },
      ],
      [
        'the destination is disabled',
        { All: false, [destinationName]: false },
        { All: false, [destinationName]: false },
      ],
      [
        'the event supplies destination data',
        { All: false, [destinationName]: { clientId: 'event-client' } },
        { All: false, [destinationName]: { ...destinationData, clientId: 'event-client' } },
      ],
      ['the destination is not named', { All: false, Braze: true }, { All: false, Braze: true }],
      ['only All is false', { All: false }, { All: false }],
    ])('enqueues the expected integrations when %s', (_, integrations, expected) => {
      state.nativeDestinations.integrationsConfig.value = { [destinationName]: destinationData };
      const eventRepository = new EventRepository(
        mockPluginsManager,
        defaultStoreManager,
        defaultHttpClient,
        defaultErrorHandler,
        defaultLogger,
      );
      eventRepository.init();
      const invokeSingleSpy = jest.spyOn(mockPluginsManager, 'invokeSingle');

      eventRepository.enqueue({ ...testEvent, integrations });

      const dataplaneEvent = invokeSingleSpy.mock.calls.find(
        ([extensionPoint]) => extensionPoint === 'dataplaneEventsQueue.enqueue',
      )?.[3];
      expect(dataplaneEvent).toEqual({ ...testEvent, integrations: expected });
    });
  });

  it('should invoke appropriate plugins start on init', () => {
    const eventRepository = new EventRepository(
      defaultPluginsManager,
      defaultStoreManager,
      defaultHttpClient,
      defaultErrorHandler,
      defaultLogger,
    );
    const spy = jest.spyOn(defaultPluginsManager, 'invokeSingle');
    eventRepository.init();

    expect(spy).toHaveBeenNthCalledWith(
      1,
      'dataplaneEventsQueue.init',
      state,
      expect.objectContaining({}),
      defaultStoreManager,
      defaultErrorHandler,
      defaultLogger,
    );
    expect(spy).toHaveBeenNthCalledWith(
      2,
      'transformEvent.init',
      state,
      defaultPluginsManager,
      expect.objectContaining({}),
      defaultStoreManager,
      defaultErrorHandler,
      defaultLogger,
    );
    expect(spy).toHaveBeenNthCalledWith(
      3,
      'destinationsEventsQueue.init',
      state,
      defaultPluginsManager,
      defaultStoreManager,
      undefined,
      defaultErrorHandler,
      defaultLogger,
    );
    spy.mockRestore();
  });

  it('should start the destinations events queue when the client destinations are ready', () => {
    const eventRepository = new EventRepository(
      mockPluginsManager,
      defaultStoreManager,
      defaultHttpClient,
      defaultErrorHandler,
      defaultLogger,
    );

    eventRepository.init();

    state.nativeDestinations.clientDestinationsReady.value = true;

    expect(mockDestinationsEventsQueue.start).toHaveBeenCalledTimes(1);
  });

  it('should start the dataplane events queue when no hybrid destinations are present', () => {
    const eventRepository = new EventRepository(
      mockPluginsManager,
      defaultStoreManager,
      defaultHttpClient,
      defaultErrorHandler,
      defaultLogger,
    );

    state.nativeDestinations.activeDestinations.value = [
      {
        id: 'test-destination',
        displayName: 'Test Destination',
        config: {
          useNativeSDK: true,
          connectionMode: 'device',
        } as unknown as DestinationConfig,
      } as Destination,
      {
        id: 'test-destination-2',
        displayName: 'Test Destination 2',
        config: {
          useNativeSDK: false,
          connectionMode: 'cloud',
        } as unknown as DestinationConfig,
      } as Destination,
    ];

    eventRepository.init();

    expect(mockDataplaneEventsQueue.start).toHaveBeenCalledTimes(1);
  });

  it('should start the dataplane events queue when hybrid destinations are present and bufferDataPlaneEventsUntilReady is false', () => {
    const eventRepository = new EventRepository(
      mockPluginsManager,
      defaultStoreManager,
      defaultHttpClient,
      defaultErrorHandler,
      defaultLogger,
    );

    state.nativeDestinations.activeDestinations.value = activeDestinationsWithHybridMode;

    state.loadOptions.value.bufferDataPlaneEventsUntilReady = false;

    eventRepository.init();

    expect(mockDataplaneEventsQueue.start).toHaveBeenCalledTimes(1);
  });

  it('should start the dataplane events queue when hybrid destinations are present and bufferDataPlaneEventsUntilReady is true and client destinations are ready after some time', done => {
    const eventRepository = new EventRepository(
      mockPluginsManager,
      defaultStoreManager,
      defaultHttpClient,
      defaultErrorHandler,
      defaultLogger,
    );

    state.nativeDestinations.activeDestinations.value = activeDestinationsWithHybridMode;

    state.loadOptions.value.bufferDataPlaneEventsUntilReady = true;
    state.loadOptions.value.dataPlaneEventsBufferTimeout = 3000;

    eventRepository.init();

    expect(mockDataplaneEventsQueue.start).not.toHaveBeenCalled();

    setTimeout(() => {
      state.nativeDestinations.clientDestinationsReady.value = true;
      expect(mockDataplaneEventsQueue.start).toHaveBeenCalledTimes(1);
      done();
    }, 500);
  });

  it('should start the dataplane events queue when hybrid destinations are present and bufferDataPlaneEventsUntilReady is true and client destinations are not ready until buffer timeout expires', done => {
    const eventRepository = new EventRepository(
      mockPluginsManager,
      defaultStoreManager,
      defaultHttpClient,
      defaultErrorHandler,
      defaultLogger,
    );

    state.nativeDestinations.activeDestinations.value = activeDestinationsWithHybridMode;

    state.loadOptions.value.bufferDataPlaneEventsUntilReady = true;
    state.loadOptions.value.dataPlaneEventsBufferTimeout = 500;

    eventRepository.init();

    expect(mockDataplaneEventsQueue.start).not.toHaveBeenCalled();

    setTimeout(() => {
      expect(mockDataplaneEventsQueue.start).toHaveBeenCalledTimes(1);
      done();
    }, state.loadOptions.value.dataPlaneEventsBufferTimeout + 50);
  });

  it('should pass the enqueued event to both dataplane and destinations events queues', () => {
    const eventRepository = new EventRepository(
      mockPluginsManager,
      defaultStoreManager,
      defaultHttpClient,
      defaultErrorHandler,
      defaultLogger,
    );

    eventRepository.init();

    const invokeSingleSpy = jest.spyOn(mockPluginsManager, 'invokeSingle');
    eventRepository.enqueue(testEvent);

    expect(invokeSingleSpy).toHaveBeenNthCalledWith(
      1,
      'dataplaneEventsQueue.enqueue',
      state,
      mockDataplaneEventsQueue,
      {
        ...testEvent,
        integrations: { All: true },
      },
      defaultErrorHandler,
      defaultLogger,
    );
    expect(invokeSingleSpy).toHaveBeenNthCalledWith(
      2,
      'destinationsEventsQueue.enqueue',
      state,
      mockDestinationsEventsQueue,
      testEvent,
      defaultErrorHandler,
      defaultLogger,
    );

    invokeSingleSpy.mockRestore();
  });

  it('should let plugins enrich only the data plane event', () => {
    const eventRepository = new EventRepository(
      mockPluginsManager,
      defaultStoreManager,
      defaultHttpClient,
      defaultErrorHandler,
      defaultLogger,
    );
    eventRepository.init();

    const invokeMultipleSpy = jest
      .spyOn(mockPluginsManager, 'invokeMultiple')
      .mockImplementation((extPoint?: string, event?: any) => {
        if (extPoint === 'dataplaneEvent.enrich') {
          event.context = { ...event.context, agentEvidence: { sequence: 0 } };
        }
        return [];
      });
    const invokeSingleSpy = jest.spyOn(mockPluginsManager, 'invokeSingle');
    eventRepository.enqueue({ ...testEvent, context: {} } as any);

    expect(invokeMultipleSpy).toHaveBeenCalledWith(
      'dataplaneEvent.enrich',
      expect.any(Object),
      state,
      defaultLogger,
    );
    const dpEvent = invokeSingleSpy.mock.calls.find(
      call => call[0] === 'dataplaneEventsQueue.enqueue',
    )?.[3] as any;
    const destEvent = invokeSingleSpy.mock.calls.find(
      call => call[0] === 'destinationsEventsQueue.enqueue',
    )?.[3] as any;
    expect(dpEvent.context.agentEvidence).toEqual({ sequence: 0 });
    expect(destEvent.context.agentEvidence).toBeUndefined();

    invokeMultipleSpy.mockRestore();
    invokeSingleSpy.mockRestore();
  });

  it('should pass the same enriched context to cloud and device mode queues', () => {
    const eventRepository = new EventRepository(
      mockPluginsManager,
      defaultStoreManager,
      defaultHttpClient,
      defaultErrorHandler,
      defaultLogger,
    );
    const enrichedEvent = {
      ...testEvent,
      context: {
        region: 'EU',
        experiment: { bucket: 'treatment' },
      },
    } as RudderEvent;

    eventRepository.init();
    const invokeSingleSpy = jest.spyOn(mockPluginsManager, 'invokeSingle');
    eventRepository.enqueue(enrichedEvent);

    expect(invokeSingleSpy).toHaveBeenNthCalledWith(
      1,
      'dataplaneEventsQueue.enqueue',
      state,
      mockDataplaneEventsQueue,
      {
        ...enrichedEvent,
        integrations: { All: true },
      },
      defaultErrorHandler,
      defaultLogger,
    );
    expect(invokeSingleSpy).toHaveBeenNthCalledWith(
      2,
      'destinationsEventsQueue.enqueue',
      state,
      mockDestinationsEventsQueue,
      enrichedEvent,
      defaultErrorHandler,
      defaultLogger,
    );
  });

  it('should invoke event callback function if provided', () => {
    const eventRepository = new EventRepository(
      mockPluginsManager,
      defaultStoreManager,
      defaultHttpClient,
      defaultErrorHandler,
      defaultLogger,
    );

    eventRepository.init();

    const mockEventCallback = jest.fn();
    eventRepository.enqueue(testEvent, mockEventCallback);

    expect(mockEventCallback).toHaveBeenCalledTimes(1);
    expect(mockEventCallback).toHaveBeenCalledWith({
      ...testEvent,
      integrations: { All: true },
    });
  });

  it('should log an error if the event callback function is not a function', () => {
    const eventRepository = new EventRepository(
      mockPluginsManager,
      defaultStoreManager,
      defaultHttpClient,
      defaultErrorHandler,
      defaultLogger,
    );

    eventRepository.init();

    eventRepository.enqueue(testEvent, 'invalid-callback' as any);

    expect(defaultLogger.error).toHaveBeenCalledTimes(1);
    expect(defaultLogger.error).toHaveBeenCalledWith(
      'TrackAPI:: The provided callback parameter is not a function.',
    );
  });

  it('should handle error if event callback function throws', () => {
    const eventRepository = new EventRepository(
      mockPluginsManager,
      defaultStoreManager,
      defaultHttpClient,
      defaultErrorHandler,
      defaultLogger,
    );

    eventRepository.init();

    const mockEventCallback = jest.fn(() => {
      throw new Error('test error');
    });
    eventRepository.enqueue(testEvent, mockEventCallback);

    expect(defaultLogger.error).toHaveBeenCalledTimes(1);
    expect(defaultLogger.error).toHaveBeenCalledWith(
      'TrackAPI:: The callback threw an exception',
      new Error('test error'),
    );
  });

  it.each(['session', 'anonymousId', 'none'] as const)(
    'should buffer the data plane events if the pre-consent event delivery strategy is set to buffer with storage strategy "%s"',
    strategy => {
      const eventRepository = new EventRepository(
        mockPluginsManager,
        defaultStoreManager,
        defaultHttpClient,
        defaultErrorHandler,
        defaultLogger,
      );

      state.consents.preConsent.value = {
        enabled: true,
        events: {
          delivery: 'buffer',
        },
        storage: {
          strategy,
        },
      };

      eventRepository.init();

      expect(mockDataplaneEventsQueue.start).not.toHaveBeenCalled();
    },
  );

  describe('resume', () => {
    it('should resume events processing on resume', () => {
      const eventRepository = new EventRepository(
        mockPluginsManager,
        defaultStoreManager,
        defaultHttpClient,
        defaultErrorHandler,
        defaultLogger,
      );
      eventRepository.init();

      eventRepository.resume();
      expect(mockDataplaneEventsQueue.start).toHaveBeenCalled();
    });

    it('should clear the events queue if discardPreConsentEvents is set to true', () => {
      const eventRepository = new EventRepository(
        mockPluginsManager,
        defaultStoreManager,
        defaultHttpClient,
        defaultErrorHandler,
        defaultLogger,
      );

      state.consents.postConsent.value.discardPreConsentEvents = true;

      eventRepository.init();

      eventRepository.resume();

      expect(mockDataplaneEventsQueue.clear).toHaveBeenCalled();
      expect(mockDestinationsEventsQueue.clear).toHaveBeenCalled();
    });

    describe('consent data of buffered pre-consent events', () => {
      const preConsentConsentManagement = {
        allowedConsentIds: [],
        deniedConsentIds: [],
        provider: 'custom',
        resolutionStrategy: 'and',
      };

      const getQueuedEvent = (name: string) => ({
        type: 'track',
        event: name,
        context: { consentManagement: { ...preConsentConsentManagement } },
      });

      let storageEntries: Record<string, any>;

      const mockStoredDataplaneEventsQueue = {
        scheduleTimeoutActive: false,
        start: jest.fn(),
        clear: jest.fn(),
        getStorageEntry: (name: string) => storageEntries[name],
        setStorageEntry: (name: string, value: any) => {
          storageEntries[name] = value;
        },
      };

      const storedQueuePluginsManager = {
        invokeSingle: (extPoint: string) =>
          extPoint.startsWith('dataplaneEventsQueue')
            ? mockStoredDataplaneEventsQueue
            : mockDestinationsEventsQueue,
        invokeMultiple: () => [],
      } as unknown as IPluginsManager;

      const getQueuedEvents = () => [
        storageEntries.queue[0].item.event,
        ...storageEntries.queue[1].item.map((itemData: any) => itemData.event),
        storageEntries.batchQueue[0].item.event,
      ];

      const initRepositoryAndGiveConsent = () => {
        const eventRepository = new EventRepository(
          storedQueuePluginsManager,
          defaultStoreManager,
          defaultHttpClient,
          defaultErrorHandler,
          defaultLogger,
        );
        eventRepository.init();

        // What the consent API sets before resuming the event repository
        batch(() => {
          state.consents.preConsent.value = { ...state.consents.preConsent.value, enabled: false };
          state.consents.data.value = {
            allowedConsentIds: ['analytics'],
            deniedConsentIds: ['marketing'],
          };
        });

        eventRepository.resume();
      };

      beforeEach(() => {
        storageEntries = {
          queue: [
            { type: 'Single', item: { url: 'u', event: getQueuedEvent('single') } },
            {
              type: 'Batch',
              item: [
                { event: getQueuedEvent('batched-1') },
                { event: getQueuedEvent('batched-2') },
              ],
            },
          ],
          batchQueue: [{ type: 'Single', item: { event: getQueuedEvent('waiting-for-batch') } }],
          inProgress: {},
        };

        batch(() => {
          state.consents.enabled.value = true;
          state.consents.provider.value = 'custom';
          state.consents.data.value = { allowedConsentIds: [], deniedConsentIds: [] };
        });
      });

      it('should stamp the consent passed to the consent API on events buffered before it', () => {
        state.consents.preConsent.value = { enabled: true, events: { delivery: 'buffer' } };

        initRepositoryAndGiveConsent();

        getQueuedEvents().forEach(event => {
          expect(event.context.consentManagement).toEqual({
            allowedConsentIds: ['analytics'],
            deniedConsentIds: ['marketing'],
            provider: 'custom',
            resolutionStrategy: 'and',
          });
        });
        expect(mockStoredDataplaneEventsQueue.start).toHaveBeenCalled();
      });

      it('should not change the consent data of queued events when pre-consent events are not buffered', () => {
        state.consents.preConsent.value = { enabled: true, events: { delivery: 'immediate' } };

        initRepositoryAndGiveConsent();

        getQueuedEvents().forEach(event => {
          expect(event.context.consentManagement).toEqual(preConsentConsentManagement);
        });
      });

      it('should not stamp consent on buffered events when they are discarded', () => {
        state.consents.preConsent.value = { enabled: true, events: { delivery: 'buffer' } };
        state.consents.postConsent.value = { discardPreConsentEvents: true };

        initRepositoryAndGiveConsent();

        expect(mockStoredDataplaneEventsQueue.clear).toHaveBeenCalled();
        getQueuedEvents().forEach(event => {
          expect(event.context.consentManagement).toEqual(preConsentConsentManagement);
        });
      });

      it('should not add consent data to buffered events created without it', () => {
        state.consents.preConsent.value = { enabled: true, events: { delivery: 'buffer' } };
        const eventWithoutConsentData = { type: 'track', event: 'no-consent', context: {} };
        storageEntries.queue = [{ type: 'Single', item: { event: eventWithoutConsentData } }];
        delete storageEntries.batchQueue;

        initRepositoryAndGiveConsent();

        expect(eventWithoutConsentData.context).toEqual({});
        expect(storageEntries).not.toHaveProperty('batchQueue');
        expect(mockStoredDataplaneEventsQueue.start).toHaveBeenCalled();
      });
    });
  });
});
