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
    ['https://www.googletagmanager.com', 'none'],
    ['https://www.googletagmanager.com/', 'none'],
    ['https://www.googletagmanager.com/gtag/js', 'none'],
    ['https://www.googletagmanager.com/gtag/js///', 'none'],
    ['https://customer.example', 'customer'],
    ['https://customer.example/custom///', 'customer'],
  ])('sdkBaseUrl %s has %s support', (sdkBaseUrl, support) => {
    const integration = new Integration(
      { sdkBaseUrl, measurementId: 'G-123' },
      { getUserId: () => undefined },
    );
    expect(integration.getVendorSdkPinSupport()).toBe(support);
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
  [GA4, 'sdkBaseUrl', 'sdkBaseUrlIntegrity', 'https://customer.example', {}],
  [GA4_V2, 'sdkBaseUrl', 'sdkBaseUrlIntegrity', 'https://customer.example', {}],
  [GoogleAds, 'sdkBaseUrl', 'sdkBaseUrlIntegrity', 'https://customer.example', {}],
  [Appcues, 'nativeSdkUrl', 'nativeSdkUrlIntegrity', 'https://customer.example/sdk.js', {}],
  [Rockerbox, 'customDomain', 'customDomainIntegrity', 'customer.example', {}],
  [
    AdobeAnalytics,
    'proxyNormalUrl',
    'proxyNormalUrlIntegrity',
    'https://customer.example/sdk.js',
    {},
  ],
  [GoogleTagManager, 'serverUrl', 'serverUrlIntegrity', 'https://customer.example', {}],
  [
    Matomo,
    'premiseUrl',
    'premiseUrlIntegrity',
    'https://customer.example/matomo.js',
    { matomoVersion: 'premise' },
  ],
  [PostAffiliatePro, 'url', 'urlIntegrity', 'https://customer.example/sdk.js', {}],
  [Posthog, 'yourInstance', 'yourInstanceIntegrity', 'https://customer.example', {}],
])(
  '%p classifies %s independently of its optional hash',
  (Integration, urlKey, hashKey, url, config) => {
    for (const integrity of [undefined, invalidHash, hash]) {
      for (const absentUrl of [undefined, '']) {
        expect(
          new Integration(
            { ...config, [urlKey]: absentUrl, [hashKey]: integrity },
            {},
          ).getVendorSdkPinSupport(),
        ).toBe('none');
      }
      expect(
        new Integration(
          { ...config, [urlKey]: url, [hashKey]: integrity },
          {},
        ).getVendorSdkPinSupport(),
      ).toBe('customer');
    }
  },
);

test.each([undefined, '', '/', '///'])('PostHog does not count fallback from %s', yourInstance => {
  expect(
    new Posthog({ yourInstance, yourInstanceIntegrity: hash }, {}).getVendorSdkPinSupport(),
  ).toBe('none');
});

test.each([
  ['https://posthog.com', 'none'],
  ['https://us.i.posthog.com/', 'none'],
  ['https://EU.I.POSTHOG.COM/api/', 'none'],
  ['https://app.posthog.com/project', 'none'],
  ['https://proxy.example/posthog.com/', 'customer'],
  ['https://posthog.com.proxy.example/', 'customer'],
])('PostHog classifies yourInstance host for %s as %s', (yourInstance, support) => {
  for (const yourInstanceIntegrity of [undefined, hash]) {
    expect(new Posthog({ yourInstance, yourInstanceIntegrity }, {}).getVendorSdkPinSupport()).toBe(
      support,
    );
  }
});

test.each([
  ['https://postaffiliatepro.com/track.js', 'none'],
  ['https://accounts.postaffiliatepro.com/', 'none'],
  ['https://EU.POSTAFFILIATEPRO.COM:443/path/', 'none'],
  ['https://proxy.example/postaffiliatepro.com/track.js', 'customer'],
  ['https://postaffiliatepro.com.proxy.example/track.js', 'customer'],
])('Post Affiliate Pro classifies url host for %s as %s', (url, support) => {
  for (const urlIntegrity of [undefined, invalidHash, hash]) {
    expect(new PostAffiliatePro({ url, urlIntegrity }, {}).getVendorSdkPinSupport()).toBe(support);
  }
});

test.each([
  ['https://googletagmanager.com/', 'none'],
  ['https://www.googletagmanager.com/gtm.js', 'none'],
  ['https://WWW.GOOGLETAGMANAGER.COM:443/path/', 'none'],
  ['https://gtm.googletagmanager.com/', 'customer'],
  ['https://proxy.example/googletagmanager.com/', 'customer'],
])('GTM classifies serverUrl host for %s as %s', (serverUrl, support) => {
  for (const serverUrlIntegrity of [undefined, hash]) {
    expect(
      new GoogleTagManager({ serverUrl, serverUrlIntegrity }, {}).getVendorSdkPinSupport(),
    ).toBe(support);
  }
});

test.each([false, true])(
  'Adobe selects only the %s heartbeat proxy for customer support',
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
          selectedUrl ? 'customer' : 'none',
        );
      }
    }
  },
);

test.each(['premise', 'cloud', undefined])('Matomo %s requires an active premise URL', version => {
  for (const premiseUrl of [undefined, 'https://customer.example/matomo.js']) {
    for (const integrity of [undefined, invalidHash, hash]) {
      const instance = new Matomo(
        { matomoVersion: version, premiseUrl, premiseUrlIntegrity: integrity },
        {},
      );
      expect(instance.getVendorSdkPinSupport()).toBe(
        version === 'premise' && premiseUrl ? 'customer' : 'none',
      );
    }
  }
});

test.each([GA4, GA4_V2, GoogleAds])(
  '%p ignores hash for Google default URL support',
  Integration => {
    for (const sdkBaseUrlIntegrity of [undefined, invalidHash, hash]) {
      expect(
        new Integration(
          { sdkBaseUrl: 'https://www.googletagmanager.com/gtag/js/', sdkBaseUrlIntegrity },
          {},
        ).getVendorSdkPinSupport(),
      ).toBe('none');
      expect(new Integration({ sdkBaseUrlIntegrity }, {}).getVendorSdkPinSupport()).toBe('none');
    }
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
