import { LOAD_ORIGIN } from '@rudderstack/analytics-js-legacy-utilities/constants';
import { loadNativeSdk } from '../../../src/integrations/GoogleTagManager/nativeSdkLoader';

describe('loadNativeSdk', () => {
  // Setup a dummy script element so that getElementsByTagName('script')[0] returns something.
  beforeEach(() => {
    // Clear any previous finalUrl and dataLayer
    delete window.finalUrl;
    window.dataLayer = [];
    document.body.innerHTML = '<script id="dummy-script"></script>';
  });

  afterEach(() => {
    document.body.innerHTML = '';
    delete window.finalUrl;
    window.dataLayer = undefined;
  });

  test('should set window.finalUrl to provided serverUrl', () => {
    loadNativeSdk('GTM-TEST', 'https://custom-server.com', null, null);
    expect(window.finalUrl).toBe('https://custom-server.com');
  });

  test('should set window.finalUrl to default when serverUrl is not provided', () => {
    loadNativeSdk('GTM-TEST', null, null, null);
    expect(window.finalUrl).toBe('https://www.googletagmanager.com');
  });

  test('should push a gtm.js event into dataLayer', () => {
    loadNativeSdk('GTM-TEST', null, null, null);
    expect(window.dataLayer.length).toBeGreaterThan(0);
    const eventObj = window.dataLayer[0];
    expect(eventObj.event).toBe('gtm.js');
    expect(typeof eventObj['gtm.start']).toBe('number');
  });

  test('should insert a script element with correct attributes and src (without environment or auth)', () => {
    loadNativeSdk('GTM-TEST', 'https://custom-server.com', null, null);

    const scripts = document.getElementsByTagName('script');
    // The function inserts the new script before the first existing script element.
    // So the new script should be at index 0.
    const insertedScript = scripts[0];

    expect(insertedScript.getAttribute('data-loader')).toBe(LOAD_ORIGIN);
    expect(insertedScript.async).toBe(true);
    // Since l is "dataLayer", dl is an empty string.
    // Expected src: serverUrl/gtm.js?id=containerID + (no env/auth) + '&gtm_cookies_win=x'
    const expectedSrc = `https://custom-server.com/gtm.js?id=GTM-TEST&gtm_cookies_win=x`;
    expect(insertedScript.src).toBe(expectedSrc);
  });

  test('should insert a script element with correct query parameters including environmentID and authorizationToken', () => {
    const containerID = 'GTM-TEST';
    const serverUrl = 'https://custom-server.com';
    const environmentID = 'env123';
    const authorizationToken = 'auth456';

    loadNativeSdk(containerID, serverUrl, environmentID, authorizationToken);

    const scripts = document.getElementsByTagName('script');
    const insertedScript = scripts[0];

    // Expected src: serverUrl/gtm.js?id=containerID
    // + '&gtm_auth=' + encodeURIComponent(authorizationToken)
    // + '&gtm_preview=' + encodeURIComponent(environmentID)
    // + '&gtm_cookies_win=x'
    const expectedSrc =
      `${serverUrl}/gtm.js?id=${containerID}` +
      '&gtm_cookies_win=x' +
      `&gtm_preview=${encodeURIComponent(environmentID)}` +
      `&gtm_auth=${encodeURIComponent(authorizationToken)}`;

    expect(insertedScript.src).toBe(expectedSrc);
  });

  test('should set window.finalUrl and insert a script without environmentId and authorizationToken parameters', () => {
    const containerID = 'GTM-TEST';
    const serverUrl = 'https://custom-server.com';
    // Call the function with undefined environmentID and authorizationToken.
    loadNativeSdk(containerID, serverUrl, undefined, undefined);

    // Verify that window.finalUrl is set to the provided serverUrl.
    expect(window.finalUrl).toBe(serverUrl);

    // Retrieve the inserted script element. The function inserts the new script before the dummy script.
    const insertedScript = document.getElementsByTagName('script')[0];

    // Since dataLayer is 'dataLayer', dl is an empty string.
    // environmentID and authorizationToken are undefined, so their query parts are empty.
    // The final src should be: serverUrl/gtm.js?id=containerID + '&gtm_cookies_win=x'
    const expectedSrc = `${serverUrl}/gtm.js?id=${containerID}&gtm_cookies_win=x`;

    expect(insertedScript.getAttribute('data-loader')).toBe(LOAD_ORIGIN);
    expect(insertedScript.async).toBe(true);
    expect(insertedScript.src).toBe(expectedSrc);
  });

  test('should report the script URL without query secrets when the script fails to load', () => {
    const onScriptLoadError = jest.fn();
    loadNativeSdk(
      'GTM-TEST',
      'https://custom-server.com',
      'env-1',
      'secret-auth',
      onScriptLoadError,
    );

    const gtmScript = document.getElementsByTagName('script')[0];
    gtmScript.dispatchEvent(new Event('error'));
    expect(onScriptLoadError).toHaveBeenCalledWith('https://custom-server.com/gtm.js?id=GTM-TEST');
  });
});
