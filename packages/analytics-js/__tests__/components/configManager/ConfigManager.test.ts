import { effect, signal } from '@preact/signals-core';
import { http, HttpResponse } from 'msw';
import type { LoadOptions } from '@rudderstack/analytics-js-common/types/LoadOptions';
import type { ResponseDetails } from '@rudderstack/analytics-js-common/types/HttpClient';
import { defaultHttpClient } from '../../../src/services/HttpClient';
import { defaultErrorHandler } from '../../../src/services/ErrorHandler';
import { defaultLogger, Logger } from '../../../src/services/Logger';
import { ConfigManager } from '../../../src/components/configManager';
import { state, resetState } from '../../../src/state';
import { getSDKUrl } from '../../../src/components/configManager/util/commonUtil';
import { normalizeLoadOptions } from '../../../src/components/utilities/loadOptions';
import { server } from '../../../__fixtures__/msw.server';
import { dummySourceConfigResponse } from '../../../__fixtures__/fixtures';
import type {
  ConfigResponseDestinationItem,
  SourceConfigResponse,
} from '../../../src/components/configManager/types';

jest.mock('../../../src/services/Logger', () => {
  const originalModule = jest.requireActual('../../../src/services/Logger');

  return {
    __esModule: true,
    ...originalModule,
    defaultLogger: {
      error: jest.fn((): void => {}),
      warn: jest.fn((): void => {}),
      setMinLogLevel: jest.fn((): void => {}),
    },
  };
});

jest.mock('../../../src/services/ErrorHandler', () => {
  const originalModule = jest.requireActual('../../../src/services/ErrorHandler');

  return {
    __esModule: true,
    ...originalModule,
    defaultErrorHandler: {
      onError: jest.fn((): void => {}),
    },
  };
});

jest.mock('../../../src/components/configManager/util/commonUtil.ts', () => {
  const originalModule = jest.requireActual(
    '../../../src/components/configManager/util/commonUtil.ts',
  );

  return {
    __esModule: true,
    ...originalModule,
    getSDKUrl: jest.fn(),
  };
});

describe('ConfigManager', () => {
  let configManagerInstance: ConfigManager;
  const sampleWriteKey = '2LoR1TbVG2bcISXvy7DamldfkgO';
  const sampleDataPlaneUrl = 'https://www.dummy.url';
  const sampleDestSDKUrl = 'https://www.sample.url/integrations';
  const sampleConfigUrl = 'https://dummy.dataplane.host.com';
  const sampleScriptURL = 'https://www.dummy.url/fromScript/v3/rsa.min.js';
  let activeTimers: Array<NodeJS.Timeout> = [];

  beforeAll(() => {
    server.listen();
  });

  beforeEach(() => {
    configManagerInstance = new ConfigManager(
      defaultHttpClient,
      defaultErrorHandler,
      defaultLogger,
    );
    // The SDK validates it before it gets here
    state.lifecycle.dataPlaneUrl.value = sampleDataPlaneUrl;
    activeTimers = [];
  });

  afterEach(async () => {
    // Clear all active timers first
    activeTimers.forEach(timer => clearTimeout(timer));
    activeTimers = [];

    // Wait for any pending HTTP requests to complete
    // This prevents libuv assertion failures from active I/O watchers
    await new Promise(resolve => setTimeout(resolve, 50));

    // Reset MSW handlers and events
    server.resetHandlers();
    server.events.removeAllListeners();

    // Reset state
    window.__LOCK_DEPS_VERSION__ = false;
    resetState();

    // Give a final moment for any cleanup to complete
    await new Promise(resolve => setTimeout(resolve, 10));
  });

  afterAll(() => {
    server.close();
  });

  it('should update lifecycle state with proper values', () => {
    getSDKUrl.mockImplementation(() => sampleScriptURL);

    state.lifecycle.writeKey.value = sampleWriteKey;
    state.lifecycle.dataPlaneUrl.value = sampleDataPlaneUrl;
    state.loadOptions.value.destSDKBaseURL = sampleDestSDKUrl;
    state.loadOptions.value.logLevel = 'DEBUG';
    state.loadOptions.value.configUrl = sampleConfigUrl;

    const expectedConfigUrl = `${sampleConfigUrl}/sourceConfig/?p=npm&v=0.0.0-test&build=modern&writeKey=${sampleWriteKey}`;
    configManagerInstance.getConfig = jest.fn();

    configManagerInstance.init();

    expect(state.lifecycle.logLevel.value).toBe('DEBUG');
    expect(state.lifecycle.integrationsCDNPath.value).toBe(sampleDestSDKUrl);
    expect(state.lifecycle.sourceConfigUrl.value).toBe(expectedConfigUrl);
    expect(configManagerInstance.getConfig).toHaveBeenCalled();
  });
  it.each([true, false])('should use build locking (%p) and ignore load options', lockVersion => {
    window.__LOCK_DEPS_VERSION__ = lockVersion;
    state.loadOptions.value = normalizeLoadOptions(
      state.loadOptions.value,
      // Simulate JavaScript callers passing removed options.
      {
        lockIntegrationsVersion: !lockVersion,
        lockPluginsVersion: !lockVersion,
      } as Partial<LoadOptions>,
    );
    state.lifecycle.writeKey.value = sampleWriteKey;
    state.lifecycle.dataPlaneUrl.value = sampleDataPlaneUrl;
    configManagerInstance.getConfig = jest.fn();

    configManagerInstance.init();

    const version = lockVersion ? '0.0.0-test' : 'v3';
    expect(state.lifecycle.integrationsCDNPath.value).toBe(
      `https://cdn.rudderlabs.com/${version}/modern/js-integrations`,
    );
    expect(state.lifecycle.pluginsCDNPath.value).toBe(
      `https://cdn.rudderlabs.com/${version}/modern/plugins`,
    );
  });

  it('should lock the version on custom /v3 base URLs when build locking is enabled', () => {
    window.__LOCK_DEPS_VERSION__ = true;
    state.loadOptions.value.destSDKBaseURL = 'https://custom.url/v3/modern/js-integrations/';
    state.loadOptions.value.pluginsSDKBaseURL = 'https://custom.url/v3/modern/plugins/';
    configManagerInstance.getConfig = jest.fn();

    configManagerInstance.init();

    expect(state.lifecycle.integrationsCDNPath.value).toBe(
      'https://custom.url/0.0.0-test/modern/js-integrations',
    );
    expect(state.lifecycle.pluginsCDNPath.value).toBe('https://custom.url/0.0.0-test/modern/plugins');
  });

  it('should fetch configurations using sourceConfig endpoint', done => {
    state.lifecycle.sourceConfigUrl.value = `${sampleConfigUrl}/sourceConfigClone/?p=__MODULE_TYPE__&v=__PACKAGE_VERSION__&build=modern&writeKey=${sampleWriteKey}`;
    configManagerInstance.processConfig = jest.fn();

    const counter = signal(0);
    const handler = http.get(`${sampleConfigUrl}/sourceConfigClone`, () => {
      counter.value = 1;
      return new HttpResponse(JSON.stringify(dummySourceConfigResponse), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
        },
      });
    });
    server.use(handler);

    configManagerInstance.getConfig();

    effect(() => {
      if (counter.value === 1) {
        try {
          expect(counter.value).toEqual(1);
          // Wait a tick to ensure HTTP response is fully processed
          setTimeout(() => {
            done();
          }, 0);
        } catch (error) {
          done(error);
        }
      }
    });
  });

  it('should fetch configurations from getSourceConfig load option if present', () => {
    state.loadOptions.value.getSourceConfig = () => dummySourceConfigResponse;
    configManagerInstance.processConfig = jest.fn();

    configManagerInstance.getConfig();

    expect(configManagerInstance.processConfig).toHaveBeenCalled();
  });

  it('should log an error if getSourceConfig load option is not a function', () => {
    // @ts-expect-error Testing invalid input
    state.loadOptions.value.getSourceConfig = dummySourceConfigResponse;
    configManagerInstance.processConfig = jest.fn();

    configManagerInstance.getConfig();

    expect(defaultLogger.error).toHaveBeenCalledTimes(1);
    expect(defaultLogger.error).toHaveBeenCalledWith(
      'ConfigManager:: The "getSourceConfig" load API option must be a function that returns valid source configuration data.',
    );
  });

  it('should update source, destination, lifecycle and reporting state with proper values', () => {
    const expectedSourceState = {
      id: dummySourceConfigResponse.source.id,
      config: dummySourceConfigResponse.source.config,
      name: dummySourceConfigResponse.source.name,
      workspaceId: dummySourceConfigResponse.source.workspaceId,
    };
    state.lifecycle.dataPlaneUrl.value = sampleDataPlaneUrl;

    configManagerInstance.processConfig(dummySourceConfigResponse);

    expect(state.source.value).toStrictEqual(expectedSourceState);
    expect(state.lifecycle.status.value).toBe('configured');
    expect(state.reporting.isErrorReportingEnabled.value).toBe(
      dummySourceConfigResponse.source.config.statsCollection.errors.enabled,
    );
    expect(state.reporting.isMetricsReportingEnabled.value).toBe(
      dummySourceConfigResponse.source.config.statsCollection.metrics.enabled,
    );
  });

  it('should handle error for undefined source config response', () => {
    configManagerInstance.processConfig(undefined);

    expect(defaultErrorHandler.onError).toHaveBeenCalledTimes(1);
    expect(defaultErrorHandler.onError).toHaveBeenCalledWith({
      error: new Error('Failed to fetch the source config'),
      context: 'ConfigManager',
      customMessage: undefined,
      groupingHash: undefined,
    });
  });

  it('should handle error for source config request failures', () => {
    configManagerInstance.processConfig(undefined, {
      error: new Error('Request failed'),
    } as unknown as ResponseDetails);

    expect(defaultErrorHandler.onError).toHaveBeenCalledTimes(1);
    expect(defaultErrorHandler.onError).toHaveBeenCalledWith({
      error: new Error('Request failed'),
      context: 'ConfigManager',
      customMessage: 'Failed to fetch the source config',
    });
  });

  it('should handle error if the source config response is not parsable', () => {
    configManagerInstance.processConfig('{"key": "value"');

    expect(defaultErrorHandler.onError).toHaveBeenCalledTimes(1);
    expect(defaultErrorHandler.onError).toHaveBeenCalledWith({
      error: new SyntaxError(
        "Expected ',' or '}' after property value in JSON at position 15 (line 1 column 16)",
      ),
      context: 'ConfigManager',
      customMessage: 'Unable to process/parse source configuration response',
    });
  });

  it('should handle error if the source config response is not valid', () => {
    // @ts-expect-error Testing invalid input
    configManagerInstance.processConfig({ key: 'value' });

    expect(defaultErrorHandler.onError).toHaveBeenCalledTimes(1);
    expect(defaultErrorHandler.onError).toHaveBeenCalledWith({
      error: new Error('Unable to process/parse source configuration response'),
      context: 'ConfigManager',
      customMessage: undefined,
      groupingHash: undefined,
    });
  });

  it('should log error and abort if source is disabled', () => {
    state.lifecycle.status.value = 'browserCapabilitiesReady';

    const sourceConfigResponse = {
      source: {
        id: 'someid',
        config: {},
        destinations: [] as ConfigResponseDestinationItem[],
        enabled: false,
      },
    } as SourceConfigResponse;
    configManagerInstance.processConfig(sourceConfigResponse);

    expect(defaultLogger.error).toHaveBeenCalledTimes(1);
    expect(defaultLogger.error).toHaveBeenCalledWith(
      'The source is disabled. Please enable the source in the dashboard to send events.',
    );

    // No change in the life cycle status
    expect(state.lifecycle.status.value).toBe('browserCapabilitiesReady');
  });

  it('should not call the onError method of errorHandler for correct sourceConfig response in string format', () => {
    state.lifecycle.dataPlaneUrl.value = sampleDataPlaneUrl;
    configManagerInstance.processConfig(JSON.stringify(dummySourceConfigResponse));

    expect(defaultErrorHandler.onError).not.toHaveBeenCalled();
  });

  it('should call the onError method of errorHandler for wrong sourceConfig response in string format', () => {
    state.lifecycle.dataPlaneUrl.value = sampleDataPlaneUrl;
    configManagerInstance.processConfig(JSON.stringify({ key: 'value' }));

    expect(defaultErrorHandler.onError).toHaveBeenCalled();
  });

  it('should fetch the source config and process the response', done => {
    state.lifecycle.sourceConfigUrl.value = `${sampleConfigUrl}/sourceConfig/?p=__MODULE_TYPE__&v=__PACKAGE_VERSION__&build=modern&writeKey=${sampleWriteKey}`;
    configManagerInstance.processConfig = jest.fn();
    configManagerInstance.getConfig();
    const timer = setTimeout(() => {
      expect(configManagerInstance.processConfig).toHaveBeenCalled();
      done();
    }, 2000);
    activeTimers.push(timer);
  });

  it('should set the data server URL in state if server side cookies feature is enabled', () => {
    state.lifecycle.writeKey.value = sampleWriteKey;
    state.lifecycle.dataPlaneUrl.value = sampleDataPlaneUrl;
    state.loadOptions.value.useServerSideCookies = true;
    state.loadOptions.value.dataServiceEndpoint = '/my/own/endpoint/';
    state.loadOptions.value.configUrl = sampleConfigUrl;

    configManagerInstance.getConfig = jest.fn();

    configManagerInstance.init();

    expect(state.serverCookies.dataServiceUrl.value).toBe('https://test-host.com/my/own/endpoint');
  });

  it('should set the data server URL in state with default endpoint if server side cookies feature is enabled and dataServiceEndpoint is not provided', () => {
    state.lifecycle.writeKey.value = sampleWriteKey;
    state.lifecycle.dataPlaneUrl.value = sampleDataPlaneUrl;
    state.loadOptions.value.useServerSideCookies = true;
    state.loadOptions.value.configUrl = sampleConfigUrl;

    configManagerInstance.getConfig = jest.fn();

    configManagerInstance.init();

    expect(state.serverCookies.dataServiceUrl.value).toBe('https://test-host.com/rsaRequest');
  });

  it('should disable server side cookies feature if provided endpoint is invalid', () => {
    state.lifecycle.writeKey.value = sampleWriteKey;
    state.lifecycle.dataPlaneUrl.value = sampleDataPlaneUrl;
    state.loadOptions.value.useServerSideCookies = true;
    // it'll result in an invalid URL when combined with the top-level domain of the site
    state.loadOptions.value.dataServiceEndpoint = '?asdf?xyz';
    state.loadOptions.value.configUrl = sampleConfigUrl;

    configManagerInstance.getConfig = jest.fn();

    configManagerInstance.init();

    expect(state.serverCookies.dataServiceUrl.value).toBeUndefined();
    expect(state.serverCookies.isEnabledServerSideCookies.value).toBe(false);
  });

  it('should log an error and exit if the provided integrations CDN URL is invalid', () => {
    state.loadOptions.value.destSDKBaseURL = 'invalid-url';
    const getConfigSpy = jest.spyOn(configManagerInstance, 'getConfig');

    configManagerInstance.init();

    expect(defaultLogger.error).toHaveBeenCalledWith(
      'ConfigManager:: The base URL "invalid-url" for integrations is not valid.',
    );
    expect(getConfigSpy).not.toHaveBeenCalled();
  });

  it('should not determine plugins CDN path if __PLUGINS_BUNDLED__ is true', () => {
    state.loadOptions.value.destSDKBaseURL = sampleDestSDKUrl;

    // @ts-expect-error Testing global variable
    // eslint-disable-next-line no-underscore-dangle
    global.window.__PLUGINS_BUNDLED__ = true;

    configManagerInstance.init();

    expect(state.lifecycle.pluginsCDNPath.value).toBeUndefined();

    // @ts-expect-error Testing global variable
    // eslint-disable-next-line no-underscore-dangle
    global.window.__PLUGINS_BUNDLED__ = false;
  });

  it('should log an error and exit if the provided plugins CDN URL is invalid', () => {
    state.loadOptions.value.destSDKBaseURL = sampleDestSDKUrl;
    state.loadOptions.value.pluginsSDKBaseURL = 'invalid-url';
    const getConfigSpy = jest.spyOn(configManagerInstance, 'getConfig');

    configManagerInstance.init();

    expect(defaultLogger.error).toHaveBeenCalledWith(
      'ConfigManager:: The base URL "invalid-url" for plugins is not valid.',
    );
    expect(getConfigSpy).not.toHaveBeenCalled();
  });

  it('should log an error if getSourceConfig load option is not a function', () => {
    // @ts-expect-error Testing for invalid input
    state.loadOptions.value.getSourceConfig = 'dummySourceConfigResponse';

    configManagerInstance.getConfig();

    expect(defaultLogger.error).toHaveBeenCalledWith(
      'ConfigManager:: The "getSourceConfig" load API option must be a function that returns valid source configuration data.',
    );
  });

  it('should fetch configuration from getSourceConfig load option even when it returns a promise', done => {
    state.loadOptions.value.getSourceConfig = () => Promise.resolve(dummySourceConfigResponse);

    configManagerInstance.getConfig();

    effect(() => {
      if (state.lifecycle.status.value === 'configured') {
        done();
      }
    });
  });

  it.each([
    {
      optionName: 'storage.type',
      loadOptions: { storage: { type: 'random-type' } },
      expectedWarning: 'The storage type "random-type" is not supported',
    },
    {
      optionName: 'preConsent.storage.strategy',
      loadOptions: { preConsent: { storage: { strategy: 'random-strategy' } } },
      expectedWarning: 'The pre-consent storage strategy "random-strategy" is not supported',
    },
  ])(
    'should emit the load option validation warning for $optionName at the configured log level',
    ({ loadOptions, expectedWarning }) => {
      const logProvider = {
        log: jest.fn(),
        info: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      };
      const logger = new Logger('WARN', undefined, logProvider);
      const configManager = new ConfigManager(defaultHttpClient, defaultErrorHandler, logger);
      configManager.getConfig = jest.fn();

      state.lifecycle.writeKey.value = sampleWriteKey;
      state.lifecycle.dataPlaneUrl.value = sampleDataPlaneUrl;
      state.loadOptions.value.logLevel = 'WARN';
      // @ts-expect-error Testing invalid input
      state.loadOptions.value = { ...state.loadOptions.value, ...loadOptions };

      configManager.init();

      expect(logProvider.warn).toHaveBeenCalledWith(
        expect.stringContaining(expectedWarning),
        expect.any(String),
        expect.any(String),
      );
    },
  );

  it('should handle promise rejection errors from getSourceConfig function', done => {
    // @ts-expect-error Testing invalid input
    state.loadOptions.value.getSourceConfig = () => Promise.reject(new Error('Some error'));

    configManagerInstance.onError = jest.fn();

    configManagerInstance.getConfig();

    const timer = setTimeout(() => {
      expect(configManagerInstance.onError).toHaveBeenCalled();
      done();
    }, 1);
    activeTimers.push(timer);
  });

  describe('connection warm-up', () => {
    const buffered = {
      consentManagement: { enabled: true, provider: 'custom' as const },
      preConsent: { enabled: true, events: { delivery: 'buffer' as const } },
    };
    const eventUrls = ['page', 'track', 'identify'].map(type => `${sampleDataPlaneUrl}/v1/${type}`);

    const initWith = (loadOptions: Partial<LoadOptions>) => {
      state.lifecycle.writeKey.value = sampleWriteKey;
      state.lifecycle.dataPlaneUrl.value = `${sampleDataPlaneUrl}/`;
      state.loadOptions.value = { ...state.loadOptions.value, ...loadOptions };
      configManagerInstance.init();
    };

    let getAsyncData: jest.SpyInstance;

    beforeEach(() => {
      getAsyncData = jest.spyOn(defaultHttpClient, 'getAsyncData').mockImplementation(() => {});
      configManagerInstance.getConfig = jest.fn();
    });

    afterEach(() => {
      getAsyncData.mockRestore();
      defaultHttpClient.errorHandler = undefined;
    });

    it.each<[string, Partial<LoadOptions>, string[]]>([
      ['each event URL', {}, eventUrls],
      [
        'only the batch URL if batching is enabled',
        { queueOptions: { batch: { enabled: true } } },
        [`${sampleDataPlaneUrl}/v1/batch`],
      ],
      ['each event URL before consent, even if events are buffered', buffered, eventUrls],
      ['no URL if events are sent as beacons', { useBeacon: true }, []],
      ['no URL if the warm-up is turned off', { warmUpConnection: false }, []],
    ])('should warm up %s', (_, loadOptions, expectedUrls) => {
      state.capabilities.isBeaconAvailable.value = true;

      initWith(loadOptions);

      expect(getAsyncData.mock.calls.map(([{ url }]) => url)).toEqual(expectedUrls);
    });

    it('should use the event URL if the data plane URL has a query string', () => {
      state.lifecycle.writeKey.value = sampleWriteKey;
      state.lifecycle.dataPlaneUrl.value = `${sampleDataPlaneUrl}/proxy//ingest?foo=bar#sdk`;
      state.loadOptions.value.queueOptions = { batch: { enabled: true } };

      configManagerInstance.init();

      expect(getAsyncData.mock.calls.map(([{ url }]) => url)).toEqual([
        `${sampleDataPlaneUrl}/proxy/ingest/v1/batch`,
      ]);
    });

    it('should use the header names of an event, after requesting the source config', () => {
      configManagerInstance.getConfig = jest.fn(() => {
        expect(getAsyncData).not.toHaveBeenCalled();
      });

      initWith({});

      expect(configManagerInstance.getConfig).toHaveBeenCalledTimes(1);
      expect(getAsyncData).toHaveBeenCalledTimes(3);
      const { options } = getAsyncData.mock.calls[0][0];
      expect(options.method).toBe('HEAD');
      // The HttpClient adds the other ones to every request
      expect(Object.keys(options.headers)).toEqual(['AnonymousId', 'SentAt']);
    });

    it('should log failed warm-up requests once and not report them', async () => {
      getAsyncData.mockRestore();
      defaultHttpClient.init(defaultErrorHandler);
      const answered: string[] = [];
      server.use(
        http.head(eventUrls[0]!, ({ request }) => {
          answered.push(request.url);
          return HttpResponse.error();
        }),
        http.head(`${sampleDataPlaneUrl}/v1/:type`, ({ request }) => {
          answered.push(request.url);
          return new HttpResponse(null, { status: 405 });
        }),
      );

      initWith({});
      await new Promise(resolve => {
        activeTimers.push(setTimeout(resolve, 100));
      });

      expect(answered.sort()).toEqual([...eventUrls].sort());
      expect(defaultErrorHandler.onError).not.toHaveBeenCalled();
      expect(defaultLogger.error).toHaveBeenCalledTimes(1);
      expect(defaultLogger.error).toHaveBeenCalledWith(
        `ConfigManager:: The "HEAD" requests that prepare the connection to the data plane failed. You can ignore this error and the browser's errors for these requests. Event delivery is not affected. To stop these requests, set the "warmUpConnection" load API option to false.`,
      );
    });

    it('should not log or report a successful warm-up', async () => {
      getAsyncData.mockRestore();
      defaultHttpClient.init(defaultErrorHandler);
      let answered = 0;
      server.use(
        http.head(`${sampleDataPlaneUrl}/v1/:type`, () => {
          answered += 1;
          return new HttpResponse(null, { status: 204 });
        }),
      );

      initWith({});
      await new Promise(resolve => {
        activeTimers.push(setTimeout(resolve, 100));
      });

      expect(answered).toBe(3);
      expect(defaultErrorHandler.onError).not.toHaveBeenCalled();
      expect(defaultLogger.error).not.toHaveBeenCalled();
    });
  });
});
