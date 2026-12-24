import type { RudderAnalytics } from '../../src/app/RudderAnalytics';
import type { ConsentOptions } from '@rudderstack/analytics-js-common/types/Consent';
import { dummySourceConfigResponse } from '../../__fixtures__/fixtures';

describe('Data plane buffering before consent', () => {
  const bufferTimeout = 500;
  const beaconFlushInterval = 2500;
  const consentManagement: ConsentOptions['consentManagement'] = {
    provider: 'custom',
    allowedConsentIds: ['analytics'],
  };

  const openPage = async (useBeacon = false) => {
    let analytics!: RudderAnalytics;
    jest.isolateModules(() => {
      const { RudderAnalytics: SDK } = jest.requireActual<
        typeof import('../../src/app/RudderAnalytics')
      >('../../src/app/RudderAnalytics');
      analytics = new SDK();
    });

    analytics.load('test-write-key', 'https://example.dataplane.com', {
      getSourceConfig: () => ({
        ...dummySourceConfigResponse,
        source: { ...dummySourceConfigResponse.source, destinations: [] },
      }),
      consentManagement: { enabled: true, provider: 'custom' },
      preConsent: { enabled: true, events: { delivery: 'buffer' } },
      bufferDataPlaneEventsUntilReady: true,
      dataPlaneEventsBufferTimeout: bufferTimeout,
      useBeacon,
      beaconQueueOptions: { flushQueueInterval: beaconFlushInterval },
    });

    const ready = jest.fn();
    analytics.ready(ready);
    await jest.advanceTimersByTimeAsync(0);
    expect(ready).toHaveBeenCalledTimes(1);
    return analytics;
  };

  const captureXhrEvents = () => {
    const sentEvents: string[] = [];
    const xhr = {
      open: jest.fn(),
      setRequestHeader: jest.fn(),
      status: 200,
      responseText: '{}',
      onload: jest.fn(),
      send: (body: string) => {
        sentEvents.push(JSON.parse(body).event);
        xhr.onload();
      },
    };
    jest.spyOn(window, 'XMLHttpRequest').mockImplementation(() => xhr as unknown as XMLHttpRequest);
    return sentEvents;
  };

  const captureEvents = () => {
    const xhrEvents = captureXhrEvents();
    const sendBeacon = jest.spyOn(navigator, 'sendBeacon').mockReturnValue(true);

    return async () => {
      const beaconBatches = await Promise.all(
        sendBeacon.mock.calls.map(async ([, body]) => {
          const { batch } = JSON.parse(await (body as Blob).text());
          return batch.map((event: { event: string }) => event.event);
        }),
      );
      return [...xhrEvents, ...beaconBatches.flat()];
    };
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.replaceProperty(
      window as typeof window & { __PLUGINS_BUNDLED__: boolean },
      '__PLUGINS_BUNDLED__',
      true,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    window.rudderanalytics = undefined;
    window.RudderStackGlobals = undefined;
    localStorage.clear();
    sessionStorage.clear();
  });

  it.each([
    { mode: 'xhr', discardPreConsentEvents: false },
    { mode: 'xhr', discardPreConsentEvents: true },
    { mode: 'beacon', discardPreConsentEvents: false },
    { mode: 'beacon', discardPreConsentEvents: true },
  ])(
    '$mode waits past the readiness timeout and honors discardPreConsentEvents=$discardPreConsentEvents',
    async ({ mode, discardPreConsentEvents }) => {
      const sentEvents = captureEvents();
      const analytics = await openPage(mode === 'beacon');
      const expectedBufferedEvents = discardPreConsentEvents ? [] : ['before-consent'];

      const tracked = jest.fn();
      analytics.track('before-consent', tracked);
      expect(tracked).toHaveBeenCalledWith(expect.objectContaining({ event: 'before-consent' }));
      expect(await sentEvents()).toEqual([]);

      await jest.advanceTimersByTimeAsync(beaconFlushInterval + bufferTimeout);
      expect(await sentEvents()).toEqual([]);

      analytics.consent({
        consentManagement,
        discardPreConsentEvents,
      });
      await jest.advanceTimersByTimeAsync(beaconFlushInterval);
      expect(await sentEvents()).toEqual(expectedBufferedEvents);

      analytics.track('after-consent');
      await jest.advanceTimersByTimeAsync(beaconFlushInterval);
      expect(await sentEvents()).toEqual([...expectedBufferedEvents, 'after-consent']);
    },
  );
});
