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
    bufferPreConsent: jest.fn(),
    savePreConsentDiscard: jest.fn(),
    preConsentItemsUpdater: undefined as any,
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
      expect(mockDataplaneEventsQueue.bufferPreConsent).toHaveBeenCalledTimes(1);
    },
  );

  it('should let the data plane events queue stamp the current consent data on the pre-consent events it reclaims', () => {
    const eventRepository = new EventRepository(
      mockPluginsManager,
      defaultStoreManager,
      defaultHttpClient,
      defaultErrorHandler,
      defaultLogger,
    );
    eventRepository.init();

    state.consents.data.value = { allowedConsentIds: ['C0001'], deniedConsentIds: ['C0002'] };
    state.consents.provider.value = 'oneTrust';
    state.consents.resolutionStrategy.value = 'and';

    const getPreConsentEventItem = () => ({
      event: {
        context: { consentManagement: { allowedConsentIds: [], deniedConsentIds: [] } },
      },
    });
    const queueItems = [
      { item: getPreConsentEventItem() },
      { item: [getPreConsentEventItem(), getPreConsentEventItem()] },
    ];

    mockDataplaneEventsQueue.preConsentItemsUpdater(queueItems);

    const expectedConsentManagement = {
      allowedConsentIds: ['C0001'],
      deniedConsentIds: ['C0002'],
      provider: 'oneTrust',
      resolutionStrategy: 'and',
    };
    expect(queueItems[0]!.item.event.context.consentManagement).toEqual(expectedConsentManagement);
    (queueItems[1]!.item as any[]).forEach(itemData => {
      expect(itemData.event.context.consentManagement).toEqual(expectedConsentManagement);
    });
  });

  it('should not start the data plane events queue on the buffer timeout while pre-consent events are buffered', done => {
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
    };

    state.loadOptions.value.bufferDataPlaneEventsUntilReady = true;
    state.loadOptions.value.dataPlaneEventsBufferTimeout = 500;

    eventRepository.init();

    setTimeout(() => {
      expect(mockDataplaneEventsQueue.start).not.toHaveBeenCalled();
      done();
    }, state.loadOptions.value.dataPlaneEventsBufferTimeout + 50);
  });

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
      expect(mockDataplaneEventsQueue.savePreConsentDiscard).toHaveBeenCalledWith(false);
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
      // Saved before start() as the queue keeps it only while holding pre-consent events
      expect(mockDataplaneEventsQueue.savePreConsentDiscard).toHaveBeenCalledWith(true);
      const startCallOrder = mockDataplaneEventsQueue.start.mock.invocationCallOrder;
      expect(
        mockDataplaneEventsQueue.savePreConsentDiscard.mock.invocationCallOrder[0],
      ).toBeLessThan(startCallOrder[startCallOrder.length - 1] as number);
    });
  });
});
