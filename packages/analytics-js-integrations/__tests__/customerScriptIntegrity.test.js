/* eslint-disable compat/compat -- test-only use of String.repeat/Array.find */
import GA4 from '../src/integrations/GA4/browser';
import GA4_V2 from '../src/integrations/GA4_V2/browser';
import GoogleAds from '../src/integrations/GoogleAds/browser';
import Appcues from '../src/integrations/Appcues/browser';
import Rockerbox from '../src/integrations/Rockerbox/browser';
import AdobeAnalytics from '../src/integrations/AdobeAnalytics/browser';
import GoogleTagManager from '../src/integrations/GoogleTagManager/browser';
import Matomo from '../src/integrations/Matomo/browser';
import PostAffiliatePro from '../src/integrations/PostAffiliatePro/browser';
import Posthog from '../src/integrations/Posthog/browser';

const hash = `sha384-${'a'.repeat(64)} sha384-${'b'.repeat(64)}`;
const invalid = `${hash}\n`;
const analytics = { getUserId: () => undefined };

const cases = [
  [
    GA4,
    { sdkBaseUrl: 'https://customer.example', measurementId: 'G-123' },
    'sdkBaseUrlIntegrity',
    'https://customer.example/gtag/js?id=G-123',
  ],
  [
    GA4_V2,
    { sdkBaseUrl: 'https://customer.example', measurementId: 'G-123' },
    'sdkBaseUrlIntegrity',
    'https://customer.example/gtag/js?id=G-123',
  ],
  [
    GoogleAds,
    { sdkBaseUrl: 'https://customer.example/gtag/js', conversionID: 'AW-123' },
    'sdkBaseUrlIntegrity',
    'https://customer.example/gtag/js?id=AW-123',
  ],
  [
    Appcues,
    { nativeSdkUrl: 'https://customer.example/sdk.js', accountId: 'account' },
    'nativeSdkUrlIntegrity',
    'https://customer.example/sdk.js',
  ],
  [
    Rockerbox,
    { customDomain: 'customer.example', clientAuthId: 'id' },
    'customDomainIntegrity',
    'https://customer.example/assets/wxyz.v2.js',
  ],
  [
    GoogleTagManager,
    {
      serverUrl: 'https://customer.example',
      containerID: 'GTM-123',
      environmentID: 'env',
      authorizationToken: 'auth',
    },
    'serverUrlIntegrity',
    'https://customer.example/gtm.js?id=GTM-123&gtm_cookies_win=x&gtm_preview=env&gtm_auth=auth',
  ],
  [
    Matomo,
    { matomoVersion: 'premise', premiseUrl: 'https://customer.example/matomo.js', siteId: 1 },
    'premiseUrlIntegrity',
    'https://customer.example/matomo.js',
  ],
  [
    PostAffiliatePro,
    { url: 'https://customer.example/track.js' },
    'urlIntegrity',
    'https://customer.example/track.js',
  ],
  [
    Posthog,
    { yourInstance: 'https://customer.example/', teamApiKey: 'key' },
    'yourInstanceIntegrity',
    'https://customer.example/static/array.js',
  ],
];

beforeEach(() => {
  document.head.innerHTML = '<script id="first"></script>';
  for (const key of ['RB', 'posthog', 'gtag', 'dataLayer', '_paq']) delete window[key];
});
afterEach(() => {
  document.head.innerHTML = '';
  for (const key of ['RB', 'posthog', 'gtag', 'dataLayer', '_paq']) delete window[key];
});

test.each(
  cases.flatMap(([Integration, config, key, url]) =>
    [hash, invalid, undefined].map(value => [Integration, config, key, url, value]),
  ),
)(
  '%p inserts its effective customer script with integrity %p',
  (Integration, config, key, url, value) => {
    const instance = new Integration({ ...config, [key]: value }, analytics);
    instance.init();
    const script = [...document.scripts].find(node => node.src === url);
    expect(script).toBeDefined();
    // jsdom does not reflect HTMLScriptElement.integrity to an attribute.
    expect(script.integrity).toBe(value === hash ? hash : undefined);
    expect(script.getAttribute('crossorigin')).toBe(value === hash ? 'anonymous' : null);
    if (instance.setIntervalHandler) clearInterval(instance.setIntervalHandler);
  },
);

test.each([
  [
    GA4,
    { sdkBaseUrl: 'https://www.googletagmanager.com', measurementId: 'G-123' },
    'sdkBaseUrlIntegrity',
  ],
  [
    GA4_V2,
    { sdkBaseUrl: 'https://www.googletagmanager.com/gtag/js/', measurementId: 'G-123' },
    'sdkBaseUrlIntegrity',
  ],
  [
    GoogleAds,
    { sdkBaseUrl: 'https://www.googletagmanager.com/gtag/js', conversionID: 'AW-123' },
    'sdkBaseUrlIntegrity',
  ],
  [
    GoogleTagManager,
    { serverUrl: 'https://WWW.GOOGLETAGMANAGER.COM:443/', containerID: 'GTM-123' },
    'serverUrlIntegrity',
  ],
  [
    GoogleTagManager,
    { serverUrl: 'https://googletagmanager.com/path/', containerID: 'GTM-123' },
    'serverUrlIntegrity',
  ],
  [
    Posthog,
    { yourInstance: 'https://US.I.POSTHOG.COM/path/', teamApiKey: 'key' },
    'yourInstanceIntegrity',
  ],
  [Posthog, { yourInstance: 'https://posthog.com/', teamApiKey: 'key' }, 'yourInstanceIntegrity'],
  [PostAffiliatePro, { url: 'https://CLOUD.POSTAFFILIATEPRO.COM:443/track.js' }, 'urlIntegrity'],
  [PostAffiliatePro, { url: 'https://postaffiliatepro.com/track.js' }, 'urlIntegrity'],
])('%p ignores SRI on a vendor-host URL %p', (Integration, config, key) => {
  const instance = new Integration({ ...config, [key]: hash }, analytics);
  expect(instance.getVendorSdkPinSupport()).toBe('none');
  instance.init();
  const script = document.querySelector('script[src]');
  expect(script).toBeDefined();
  expect(script.integrity).toBeUndefined();
  expect(script.getAttribute('crossorigin')).toBeNull();
});

test.each([
  'https://proxy.example/postaffiliatepro.com/track.js',
  'https://postaffiliatepro.com.proxy.example/track.js',
])('Post Affiliate Pro applies SRI to a proxy-host script (%s)', url => {
  const instance = new PostAffiliatePro({ url, urlIntegrity: hash }, analytics);
  expect(instance.getVendorSdkPinSupport()).toBe('customer');
  instance.init();
  const script = document.querySelector('script[src]');
  expect(script.src).toBe(url);
  expect(script.integrity).toBe(hash);
  expect(script.getAttribute('crossorigin')).toBe('anonymous');
});

test.each([false, true])(
  'Rockerbox preserves cookie sync asset with SRI (%s)',
  enableCookieSync => {
    new Rockerbox(
      { customDomain: 'customer.example', customDomainIntegrity: hash, enableCookieSync },
      analytics,
    ).init();
    const script = document.querySelector('script[src]');
    expect(script.src).toBe(
      `https://customer.example/assets/${enableCookieSync ? 'wxyz.rb' : 'wxyz.v2'}.js`,
    );
    expect(script.integrity).toBe(hash);
  },
);

test('Rockerbox stays not ready when its SRI-protected script is blocked', () => {
  const instance = new Rockerbox(
    { customDomain: 'customer.example', customDomainIntegrity: hash, clientAuthId: 'id' },
    analytics,
  );
  instance.init();
  expect(window.RB).toBeDefined(); // The bootstrap stub is not the loaded SDK.
  document.querySelector('script[src]').dispatchEvent(new Event('error'));
  expect(instance.isReady()).toBe(false);
  window.RB.loaded = true;
  expect(instance.isReady()).toBe(true);
});

test('Google Ads waits for its own SRI script even if GTM already populated dataLayer', () => {
  window.dataLayer = [];
  window.dataLayer.push = jest.fn();
  const instance = new GoogleAds(
    {
      sdkBaseUrl: 'https://customer.example/gtag/js',
      sdkBaseUrlIntegrity: hash,
      conversionID: 'AW-123',
    },
    analytics,
  );
  instance.init();
  expect(instance.isLoaded()).toBe(true); // The existing GTM dataLayer alone is not enough.
  const script = document.querySelector('#googleAds-integration');
  script.dispatchEvent(new Event('error'));
  expect(instance.isReady()).toBe(false);
  script.dispatchEvent(new Event('load'));
  expect(instance.isReady()).toBe(true);
});

test('Google Ads retains dataLayer readiness without a valid hash', () => {
  window.dataLayer = [];
  window.dataLayer.push = jest.fn();
  const instance = new GoogleAds(
    {
      sdkBaseUrl: 'https://customer.example/gtag/js',
      sdkBaseUrlIntegrity: invalid,
      conversionID: 'AW-123',
    },
    analytics,
  );
  instance.init();
  expect(instance.isReady()).toBe(true);
});

test('GTM waits for its own SRI script even if another tag populated dataLayer', () => {
  window.dataLayer = [];
  window.dataLayer.push = jest.fn();
  const instance = new GoogleTagManager(
    { serverUrl: 'https://customer.example', serverUrlIntegrity: hash, containerID: 'GTM-123' },
    analytics,
  );
  instance.init();
  expect(instance.isLoaded()).toBe(true);
  const script = document.querySelector('script[src]');
  script.dispatchEvent(new Event('error'));
  expect(instance.isReady()).toBe(false);
  script.dispatchEvent(new Event('load'));
  expect(instance.isReady()).toBe(true);
});

test.each([undefined, invalid])('GTM keeps dataLayer readiness without valid SRI (%s)', value => {
  window.dataLayer = [];
  window.dataLayer.push = jest.fn();
  const instance = new GoogleTagManager(
    { serverUrl: 'https://customer.example', serverUrlIntegrity: value, containerID: 'GTM-123' },
    analytics,
  );
  instance.init();
  expect(instance.isReady()).toBe(true);
});

test('Rockerbox retains stub readiness without a valid hash', () => {
  const instance = new Rockerbox(
    { customDomain: 'customer.example', customDomainIntegrity: invalid, clientAuthId: 'id' },
    analytics,
  );
  instance.init();
  expect(instance.isReady()).toBe(true);
});

test.each([false, true])('Adobe hashes only the selected proxy (heartbeat: %s)', heartbeat => {
  const instance = new AdobeAnalytics(
    {
      heartbeatTrackingServerUrl: heartbeat ? 'https://tracking.example' : '',
      proxyHeartbeatUrl: 'https://customer.example/heartbeat.js',
      proxyHeartbeatUrlIntegrity: heartbeat ? hash : invalid,
      proxyNormalUrl: 'https://customer.example/normal.js',
      proxyNormalUrlIntegrity: heartbeat ? invalid : hash,
    },
    analytics,
  );
  expect(instance.getVendorSdkPinSupport()).toBe('customer');
  instance.init();
  const script = document.querySelector('script[src]');
  expect(script.src).toBe(`https://customer.example/${heartbeat ? 'heartbeat' : 'normal'}.js`);
  expect(script.integrity).toBe(hash);
  clearInterval(instance.setIntervalHandler);
});

test('Matomo cloud does not attach a premise hash to its fixed CDN script', () => {
  const instance = new Matomo(
    {
      matomoVersion: 'cloud',
      premiseUrl: 'https://customer.example/matomo.js',
      premiseUrlIntegrity: hash,
      serverUrl: 'https://tenant.example/',
      siteId: 1,
    },
    analytics,
  );
  expect(instance.getVendorSdkPinSupport()).toBe('none');
  instance.init();
  expect(document.querySelector('script[src]').getAttribute('src')).toContain('cdn.matomo.cloud');
  expect(document.querySelector('script[src]').integrity).toBeUndefined();
});
