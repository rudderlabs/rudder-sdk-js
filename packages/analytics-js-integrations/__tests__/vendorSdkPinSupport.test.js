/* eslint-disable compat/compat -- test-only use of String.repeat */
import Bugsnag from '../src/integrations/Bugsnag/browser';
import Iterable from '../src/integrations/Iterable/browser';
import Keen from '../src/integrations/Keen/browser';
import LaunchDarkly from '../src/integrations/LaunchDarkly/browser';
import Amplitude from '../src/integrations/Amplitude/browser';
import Sentry from '../src/integrations/Sentry/browser';
import RollBar from '../src/integrations/RollBar/browser';
import Lotame from '../src/integrations/Lotame/browser';
import Ninetailed from '../src/integrations/Ninetailed/browser';
import Optimizely from '../src/integrations/Optimizely/browser';
import Shynet from '../src/integrations/Shynet/browser';
import GA4 from '../src/integrations/GA4/browser';
import GA4_V2 from '../src/integrations/GA4_V2/browser';
import GoogleAds from '../src/integrations/GoogleAds/browser';
import Appcues from '../src/integrations/Appcues/browser';
import Rockerbox from '../src/integrations/Rockerbox/browser';
import Mixpanel from '../src/integrations/Mixpanel/browser';
import AdobeAnalytics from '../src/integrations/AdobeAnalytics/browser';
import GoogleTagManager from '../src/integrations/GoogleTagManager/browser';
import Matomo from '../src/integrations/Matomo/browser';
import PostAffiliatePro from '../src/integrations/PostAffiliatePro/browser';
import Posthog from '../src/integrations/Posthog/browser';
import { ScriptLoader } from '@rudderstack/analytics-js-legacy-utilities/ScriptLoader';

jest.mock('@rudderstack/analytics-js-legacy-utilities/ScriptLoader', () => ({
  ScriptLoader: jest.fn(),
}));

const hash = `sha384-${'a'.repeat(64)}`;
const invalidHash = `sha384-${'a'.repeat(63)}`;
let inserted;
beforeEach(() => {
  jest.clearAllMocks();
  document.head.innerHTML = '<script></script>';
  inserted = [];
  jest.spyOn(Node.prototype, 'insertBefore').mockImplementation(node => {
    inserted.push(node);
    return node;
  });
  jest.spyOn(document.head, 'appendChild').mockImplementation(node => {
    inserted.push(node);
    return node;
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const key of ['MIXPANEL_CUSTOM_LIB_URL', 'mixpanel', 'RB', 'gtag', 'dataLayer']) {
    delete window[key];
  }
  document.head.innerHTML = '';
});

test.each([Bugsnag, Iterable, Keen, LaunchDarkly, Amplitude, Sentry, RollBar])(
  '%p declares full support on its instance',
  Integration => {
    expect(new Integration({}, {}).getVendorSdkPinSupport()).toBe('full');
  },
);
test('RollBar loads its pinned script with SRI and anonymous CORS', () => {
  new RollBar({ accessToken: 'token', ignoredMessages: [] }, {}).init();
  const script = inserted.find(
    node => node.src && new URL(node.src).hostname === 'cdn.rollbar.com',
  );
  expect(script.src).toBe('https://cdn.rollbar.com/rollbarjs/refs/tags/v2.24.0/rollbar.min.js');
  expect(script.integrity).toBe(
    'sha384-N3vTA8MX6CX0P+FEjMTyF4XwTphjZbv0A+FChoST0GNR854Ho49z8YvSHSGut84u',
  );
  // An empty crossorigin attribute means anonymous CORS.
  expect(script.getAttribute('crossorigin')).toBe('');
});
test.each([Lotame, Ninetailed, Optimizely, Shynet])(
  '%p declares no-script support on its instance',
  Integration => {
    expect(new Integration({}, {}).getVendorSdkPinSupport()).toBe('no-script');
  },
);

describe.each([GA4, GA4_V2, GoogleAds])('%p customer URL support', Integration => {
  test.each([undefined, null, '', '/', '///'])('unset sdkBaseUrl: %s', sdkBaseUrl => {
    const integration = new Integration(
      { sdkBaseUrl, measurementId: 'G-123' },
      { getUserId: () => undefined },
    );
    expect(integration.getVendorSdkPinSupport()).toBe('none');
    integration.init();
    const url = Integration === GoogleAds ? inserted[0].src : ScriptLoader.mock.calls[0][1];
    expect(new URL(url).hostname).toBe('www.googletagmanager.com');
  });
  test.each([
    'https://www.googletagmanager.com',
    'https://www.googletagmanager.com/gtag/js',
    'https://customer.example',
    'https://customer.example/custom///',
  ])('supplied sdkBaseUrl counts as customer: %s', sdkBaseUrl => {
    const integration = new Integration(
      { sdkBaseUrl, measurementId: 'G-123' },
      { getUserId: () => undefined },
    );
    expect(integration.getVendorSdkPinSupport()).toBe('customer');
    integration.init();
    const url = Integration === GoogleAds ? inserted[0].src : ScriptLoader.mock.calls[0][1];
    expect(url).toContain(sdkBaseUrl.replace(/\/+$/, ''));
  });
});

test.each([
  [undefined, 'none', 'https://fast.appcues.com/account.js'],
  [null, 'none', 'https://fast.appcues.com/account.js'],
  ['', 'none', 'https://fast.appcues.com/account.js'],
  [42, 'none', 'https://fast.appcues.com/account.js'],
  ['https://fast.appcues.com', 'customer', 'https://fast.appcues.com/account.js'],
  ['https://[', 'customer', 'https://[/account.js'],
  ['/sdk.js', 'customer', '/sdk.js'],
  ['https://customer.example/sdk.js', 'customer', 'https://customer.example/sdk.js'],
  ['https://customer.example/', 'customer', 'https://customer.example/account.js'],
  ['https://customer.example', 'customer', 'https://customer.example/account.js'],
])('Appcues support mirrors nativeSdkUrl %s', (nativeSdkUrl, support, url) => {
  const integration = new Appcues({ nativeSdkUrl, accountId: 'account' }, {});
  expect(integration.getVendorSdkPinSupport()).toBe(support);
  integration.init();
  expect(ScriptLoader).toHaveBeenCalledWith('appcues-id', url, { integrity: undefined });
});

test.each([
  [undefined, 'none'],
  [null, 'none'],
  ['', 'none'],
  [false, 'none'],
  ['customer.example', 'customer'],
  ['getrockerbox.com', 'customer'],
  ['[', 'customer'],
  ['/relative', 'customer'],
])('Rockerbox support mirrors customDomain %s', (customDomain, support) => {
  for (const enableCookieSync of [false, true]) {
    delete window.RB;
    const integration = new Rockerbox({ customDomain, enableCookieSync }, {});
    expect(integration.getVendorSdkPinSupport()).toBe(support);
    integration.init();
    const library = customDomain && enableCookieSync ? 'wxyz.rb' : 'wxyz.v2';
    expect(inserted.at(-1).getAttribute('src')).toBe(
      `https://${customDomain || 'getrockerbox.com'}/assets/${library}.js`,
    );
  }
});

test.each([
  [undefined, 'none'],
  [null, 'customer'],
  ['', 'customer'],
  [false, 'customer'],
  ['https://customer.example/sdk.js', 'customer'],
  ['https://cdn.mxpnl.com/libs/mixpanel-2-latest.min.js', 'customer'],
  ['https://[', 'customer'],
  ['/sdk.js', 'customer'],
])('Mixpanel support mirrors effective global URL %s', (customUrl, support) => {
  window.MIXPANEL_CUSTOM_LIB_URL = customUrl;
  const integration = new Mixpanel({}, {});
  expect(integration.getVendorSdkPinSupport()).toBe(support);
  integration.init();
  const rawUrl = inserted[0].getAttribute('src');
  expect(rawUrl).toBe(
    customUrl === undefined ? '//cdn.mxpnl.com/libs/mixpanel-2-latest.min.js' : String(customUrl),
  );
});

test.each([
  [GoogleTagManager, 'serverUrl', 'serverUrlIntegrity'],
  [PostAffiliatePro, 'url', 'urlIntegrity'],
  [Posthog, 'yourInstance', 'yourInstanceIntegrity'],
])('%p only qualifies with customer URL and valid SRI', (Integration, urlKey, hashKey) => {
  for (const url of [undefined, '', 'https://customer.example/sdk.js']) {
    for (const integrity of [undefined, invalidHash, hash]) {
      const instance = new Integration({ [urlKey]: url, [hashKey]: integrity }, {});
      expect(instance.getVendorSdkPinSupport()).toBe(
        url && integrity === hash ? 'customer' : 'none',
      );
    }
  }
});

test.each([false, true])(
  'Adobe selects only the %s heartbeat proxy for strict support',
  heartbeat => {
    for (const selectedUrl of [undefined, 'https://customer.example/script.js']) {
      for (const selectedHash of [undefined, invalidHash, hash]) {
        const config = {
          heartbeatTrackingServerUrl: heartbeat ? 'https://tracking.example' : '',
          proxyNormalUrl: heartbeat ? 'https://unused.example/normal.js' : selectedUrl,
          proxyHeartbeatUrl: heartbeat ? selectedUrl : 'https://unused.example/heartbeat.js',
          proxyNormalUrlIntegrity: heartbeat ? hash : selectedHash,
          proxyHeartbeatUrlIntegrity: heartbeat ? selectedHash : hash,
        };
        expect(new AdobeAnalytics(config, {}).getVendorSdkPinSupport()).toBe(
          selectedUrl && selectedHash === hash ? 'customer' : 'none',
        );
      }
    }
  },
);

test.each(['premise', 'cloud', undefined])('Matomo %s requires a premise URL and hash', version => {
  for (const premiseUrl of [undefined, 'https://customer.example/matomo.js']) {
    for (const integrity of [undefined, invalidHash, hash]) {
      const instance = new Matomo(
        { matomoVersion: version, premiseUrl, premiseUrlIntegrity: integrity },
        {},
      );
      expect(instance.getVendorSdkPinSupport()).toBe(
        version === 'premise' && premiseUrl && integrity === hash ? 'customer' : 'none',
      );
    }
  }
});

test.each([GA4, GA4_V2, GoogleAds])('%p keeps URL-only customer classification', Integration => {
  for (const sdkBaseUrlIntegrity of [undefined, invalidHash, hash]) {
    expect(
      new Integration(
        { sdkBaseUrl: 'https://customer.example', sdkBaseUrlIntegrity },
        {},
      ).getVendorSdkPinSupport(),
    ).toBe('customer');
    expect(new Integration({ sdkBaseUrlIntegrity }, {}).getVendorSdkPinSupport()).toBe('none');
  }
});

test.each([undefined, invalidHash, hash])(
  'Appcues and Rockerbox keep URL-only support with hash %s',
  integrity => {
    expect(
      new Appcues(
        { nativeSdkUrl: '/sdk.js', nativeSdkUrlIntegrity: integrity },
        {},
      ).getVendorSdkPinSupport(),
    ).toBe('customer');
    expect(
      new Rockerbox(
        { customDomain: 'example.com', customDomainIntegrity: integrity },
        {},
      ).getVendorSdkPinSupport(),
    ).toBe('customer');
    expect(new Appcues({ nativeSdkUrlIntegrity: integrity }, {}).getVendorSdkPinSupport()).toBe(
      'none',
    );
    expect(new Rockerbox({ customDomainIntegrity: integrity }, {}).getVendorSdkPinSupport()).toBe(
      'none',
    );
  },
);

test('Mixpanel checks the global at load time, including an absent global', () => {
  delete window.MIXPANEL_CUSTOM_LIB_URL;
  const integration = new Mixpanel({}, {});
  expect(integration.getVendorSdkPinSupport()).toBe('none');
  window.MIXPANEL_CUSTOM_LIB_URL = 'https://customer.example/sdk.js';
  expect(integration.getVendorSdkPinSupport()).toBe('customer');
  integration.init();
  expect(inserted[0].src).toBe('https://customer.example/sdk.js');
});
