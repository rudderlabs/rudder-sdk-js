import GoogleAds from '../../../src/integrations/GoogleAds/browser';
import {
  products,
  item_name,
  item_variant,
  transaction_id,
  mockOrderId,
  orderCompleted,
  googleAdsConfigs,
  trackCallPayload,
  mockConversionId,
  noEventNameTrackCallPayload,
  identifyCallPayloadWithTraits,
  identifyCallPayloadWithEmailTrait,
  identifyCallPayloadWithFullAddressTraits,
  identifyCallPayloadWithPhoneTrait,
  identifyCallPayloadWithEmptyTraits,
  identifyCallPayloadWithoutTraits,
  identifyCallPayloadWithoutMandatoryTraits,
} from './__fixtures__/data';

let errMock;

// Mock dependencies
jest.mock('../../../src/utils/logger', () => {
  const originalModule = jest.requireActual('../../../src/utils/logger');
  return {
    ...originalModule,
    __esModule: true,
    default: jest.fn().mockImplementation(() => ({
      setLogLevel: jest.fn(),
      error: jest.fn().mockImplementation((...args) => errMock(...args)),
      info: jest.fn().mockImplementation((...args) => errMock(...args)),
    })),
  };
});

afterAll(() => {
  jest.restoreAllMocks();
});

beforeEach(() => {
  errMock = jest.fn();
});

const destinationInfo = {
  areTransformationsConnected: false,
  destinationId: 'sample-destination-id',
};

describe('Google Ads', () => {
  describe('isLoaded', () => {
    it('should return false if when init is not called', () => {
      const googleAds = new GoogleAds({}, {}, {});
      expect(googleAds.isLoaded()).toBe(false);
    });
  });
  describe('isReady', () => {
    it('should return false if when init is not called', () => {
      const googleAds = new GoogleAds({}, {}, {});
      expect(googleAds.isReady()).toBe(false);
    });
  });
});

describe('GoogleAds init tests', () => {
  let googleAds;

  test('Testing init call of Google Ads with ConversionId', () => {
    googleAds = new GoogleAds({ conversionID: 'AW-11071053757' }, {}, destinationInfo);
    googleAds.init();
    expect(typeof window.gtag).toBe('function');
  });

  const removeGoogleAdsScripts = () => {
    document.querySelectorAll("[id='googleAds-integration']").forEach(script => script.remove());
  };

  beforeEach(() => {
    removeGoogleAdsScripts();
  });

  afterEach(() => {
    removeGoogleAdsScripts();
  });

  test('uses default GTM domain when sdkBaseUrl is not provided', () => {
    googleAds = new GoogleAds({ conversionID: mockConversionId }, {}, destinationInfo);
    googleAds.init();

    const script = document.querySelector("[id='googleAds-integration']");
    expect(script.getAttribute('src')).toBe(
      `https://www.googletagmanager.com/gtag/js?id=${mockConversionId}`,
    );
  });

  test('uses custom sdkBaseUrl when provided', () => {
    googleAds = new GoogleAds(
      { conversionID: mockConversionId, sdkBaseUrl: 'https://custom-gtm.example.com/gtag/js' },
      {},
      destinationInfo,
    );
    googleAds.init();

    const script = document.querySelector("[id='googleAds-integration']");
    expect(script.getAttribute('src')).toBe(
      `https://custom-gtm.example.com/gtag/js?id=${mockConversionId}`,
    );
  });

  test('normalizes trailing slash in sdkBaseUrl', () => {
    googleAds = new GoogleAds(
      { conversionID: mockConversionId, sdkBaseUrl: 'https://custom-gtm.example.com/gtag/js///' },
      {},
      destinationInfo,
    );
    googleAds.init();

    const script = document.querySelector("[id='googleAds-integration']");
    expect(script.getAttribute('src')).toBe(
      `https://custom-gtm.example.com/gtag/js?id=${mockConversionId}`,
    );
  });

  test('throws an error when sdkBaseUrl is invalid', () => {
    expect(() => {
      new GoogleAds(
        { conversionID: mockConversionId, sdkBaseUrl: 'not-a-valid-url' },
        {},
        destinationInfo,
      );
    }).toThrow('Invalid sdkBaseUrl: "not-a-valid-url"');
  });

  test('uses default GTM domain when sdkBaseUrl is undefined', () => {
    googleAds = new GoogleAds(
      { conversionID: mockConversionId, sdkBaseUrl: undefined },
      {},
      destinationInfo,
    );
    googleAds.init();

    const script = document.querySelector("[id='googleAds-integration']");
    expect(script.getAttribute('src')).toBe(
      `https://www.googletagmanager.com/gtag/js?id=${mockConversionId}`,
    );
  });
});

describe('GoogleAds Identify tests', () => {
  let googleAds;
  beforeEach(() => {
    googleAds = new GoogleAds(googleAdsConfigs[0], {}, destinationInfo);
    googleAds.init();
    window.gtag = jest.fn();
  });

  const mandatoryTraitsErrorMessage = 'Traits are mandatory for identify call';
  const matchKeyErrorMessage =
    'Either email or full address (firstName, lastName, postalCode, country) is required for identify call';

  test('Testing identify call of Google Ads without traits', () => {
    googleAds.identify(identifyCallPayloadWithoutTraits);
    expect(errMock).toHaveBeenLastCalledWith(mandatoryTraitsErrorMessage);
    expect(window.gtag).not.toHaveBeenCalled();
  });

  test('Testing identify call of Google Ads with empty traits', () => {
    googleAds.identify(identifyCallPayloadWithEmptyTraits);
    expect(errMock).toHaveBeenLastCalledWith(mandatoryTraitsErrorMessage);
    expect(window.gtag).not.toHaveBeenCalled();
  });

  test('Testing identify call of Google Ads with phone only traits', () => {
    googleAds.identify(identifyCallPayloadWithPhoneTrait);
    expect(errMock).toHaveBeenLastCalledWith(matchKeyErrorMessage);
    expect(window.gtag).not.toHaveBeenCalled();
  });

  test('Testing identify call of Google Ads with none of the mandatory traits', () => {
    googleAds.identify(identifyCallPayloadWithoutMandatoryTraits);
    expect(errMock).toHaveBeenLastCalledWith(matchKeyErrorMessage);
    expect(window.gtag).not.toHaveBeenCalled();
  });

  test('Testing identify call of Google Ads with email only traits', () => {
    googleAds.identify(identifyCallPayloadWithEmailTrait);
    expect(window.gtag.mock.calls[0][0]).toEqual('set');
    expect(window.gtag.mock.calls[0][1]).toEqual('user_data');
    expect(window.gtag.mock.calls[0][2]).toEqual({
      email: 'test@email.com',
    });
  });

  test('Testing identify call of Google Ads with full address traits', () => {
    googleAds.identify(identifyCallPayloadWithFullAddressTraits);
    expect(window.gtag.mock.calls[0][0]).toEqual('set');
    expect(window.gtag.mock.calls[0][1]).toEqual('user_data');
    expect(window.gtag.mock.calls[0][2]).toEqual({
      address: {
        first_name: 'test',
        last_name: 'user',
        postal_code: '123456',
        country: 'test country',
      },
    });
  });

  test('Testing identify call of Google Ads with traits', () => {
    googleAds.identify(identifyCallPayloadWithTraits);
    expect(window.gtag.mock.calls[0][0]).toEqual('set');
    expect(window.gtag.mock.calls[0][1]).toEqual('user_data');
    expect(window.gtag.mock.calls[0][2]).toEqual({
      phone_number: '1234567890',
      email: 'test@email.com',
      address: {
        first_name: 'test',
        last_name: 'user',
        city: 'test city',
        street: 'test street',
        region: 'test region',
        postal_code: '123456',
        country: 'test country',
      },
    });
  });
});

// Old Config Test Cases
describe('Scenario to test conversion event by keeping dynamicRemarketing flag disabled', () => {
  let googleAds;
  beforeEach(() => {
    googleAds = new GoogleAds(googleAdsConfigs[0], {}, destinationInfo);
    googleAds.init();
    window.gtag = jest.fn();
  });

  test('Send Order Completed event as conversion', () => {
    googleAds.track(trackCallPayload);

    // verify conversion events
    expect(window.gtag.mock.calls[0][0]).toEqual('event');
    expect(window.gtag.mock.calls[0][1]).toEqual(orderCompleted);
    expect(window.gtag.mock.calls[0][2]).toEqual({
      currency: 'IND',
      send_to: `${mockConversionId}/TCBjCKjCs4gYEIXBi58p`,
      transaction_id,
      event_id: 'purchaseId',
      shipping: 4,
      value: 35,
      items: [
        {
          currency: 'GBP',
          item_category: 'Merch',
          item_id: 'abc',
          item_name,
          item_variant,
          price: 3,
          quantity: 2,
          typeOfProduct: 'Food',
        },
      ],
    });
  });
});

describe('Scenario to test dynamic remarketing event by enabling the dynamicRemarketing flag', () => {
  let googleAds;
  beforeEach(() => {
    googleAds = new GoogleAds(googleAdsConfigs[1], {}, destinationInfo);
    googleAds.init();
    window.gtag = jest.fn();
  });

  test('Send Order Completed event as dynamic remarketing', () => {
    googleAds.track(trackCallPayload);

    // verify dynamic remarketing events
    expect(window.gtag.mock.calls[0][0]).toEqual('event');
    expect(window.gtag.mock.calls[0][1]).toEqual('Lead');
    expect(window.gtag.mock.calls[0][2]).toEqual({
      send_to: mockConversionId,
      event_id: 'purchaseId',
      order_id: mockOrderId,
      value: 35.0,
      shipping: 4.0,
      currency: 'IND',
      transaction_id,
      products,
      items: [
        {
          currency: 'GBP',
          item_category: 'Merch',
          item_id: 'abc',
          item_name,
          item_variant,
          price: 3,
          quantity: 2,
          typeOfProduct: 'Food',
        },
      ],
    });
  });
});

// New Config Test Cases
describe('Edge scenarios', () => {
  let googleAds;
  beforeEach(() => {
    googleAds = new GoogleAds(googleAdsConfigs[2], {}, destinationInfo);
    googleAds.init();
    window.gtag = jest.fn();
  });
  test('Scenario to test no event name for track call', () => {
    googleAds.track(noEventNameTrackCallPayload);
    // Validating no error is thrown in console if event name is not present
    expect(errMock).toHaveBeenLastCalledWith('in script loader=== googleAds-integration');
    // Validating no conversion event is sent to google ads if event name is not present
    expect(window.gtag.mock.calls[0]).toBeUndefined();
    // Validating no dynamic remarketing event is sent to google ads if event name is not present
    expect(window.gtag.mock.calls[1]).toBeUndefined();
  });

  test('Scenario to test no event name for page call', () => {
    googleAds.page({ message: {} });
    // Validating no error is thrown in console if event name is not present
    expect(errMock).toHaveBeenLastCalledWith('in script loader=== googleAds-integration');
    // Validating no conversion event is sent to google ads if event name is not present
    expect(window.gtag.mock.calls[0]).toBeUndefined();
    // Validating no dynamic remarketing event is sent to google ads if event name is not present
    expect(window.gtag.mock.calls[1]).toBeUndefined();
  });
});

describe('Scenario to test conversion and dynamic remarketing events', () => {
  let googleAds;
  beforeEach(() => {
    googleAds = new GoogleAds(googleAdsConfigs[2], {}, destinationInfo);
    googleAds.init();
    window.gtag = jest.fn();
  });

  test('Send Order Completed event as conversion and dynamic remarketing', () => {
    googleAds.track(trackCallPayload);

    // verify conversion events
    expect(window.gtag.mock.calls[0][0]).toEqual('event');
    expect(window.gtag.mock.calls[0][1]).toEqual(orderCompleted);
    expect(window.gtag.mock.calls[0][2]).toEqual({
      currency: 'IND',
      send_to: `${mockConversionId}/TCBjCKjCs4gYEIXBi58p`,
      transaction_id,
      event_id: 'purchaseId',
      shipping: 4,
      value: 35,
      items: [
        {
          currency: 'GBP',
          item_category: 'Merch',
          item_id: 'abc',
          item_name,
          item_variant,
          price: 3,
          quantity: 2,
          typeOfProduct: 'Food',
        },
      ],
    });

    // verify dynamic remarketing events
    expect(window.gtag.mock.calls[1][0]).toEqual('event');
    expect(window.gtag.mock.calls[1][1]).toEqual('Lead');
    expect(window.gtag.mock.calls[1][2]).toEqual({
      send_to: mockConversionId,
      event_id: 'purchaseId',
      order_id: mockOrderId,
      value: 35.0,
      shipping: 4.0,
      currency: 'IND',
      products,
      transaction_id,
      items: [
        {
          currency: 'GBP',
          item_category: 'Merch',
          item_id: 'abc',
          item_name,
          item_variant,
          price: 3,
          quantity: 2,
          typeOfProduct: 'Food',
        },
      ],
    });
  });
});

describe('Scenario to test only conversion events when track conversion button is enabled', () => {
  let googleAds;
  beforeEach(() => {
    googleAds = new GoogleAds(googleAdsConfigs[3], {}, destinationInfo);
    googleAds.init();
    window.gtag = jest.fn();
  });

  test('Send Order Completed event as conversion but not dynamic remarketing', () => {
    googleAds.track(trackCallPayload);

    // verify conversion events
    expect(window.gtag.mock.calls[0][0]).toEqual('event');
    expect(window.gtag.mock.calls[0][1]).toEqual('Order Completed');
    expect(window.gtag.mock.calls[0][2]).toEqual({
      currency: 'IND',
      send_to: `${mockConversionId}/TCBjCKjCs4gYEIXBi58p`,
      transaction_id: mockOrderId,
      event_id: 'purchaseId',
      shipping: 4,
      value: 35,
      items: [
        {
          currency: 'GBP',
          item_category: 'Merch',
          item_id: 'abc',
          item_name,
          item_variant,
          price: 3,
          quantity: 2,
          typeOfProduct: 'Food',
        },
      ],
    });
  });
});

describe('Scenario to test only dynamic remarketing events when track dynamic remarketing button is enabled', () => {
  let googleAds;
  beforeEach(() => {
    googleAds = new GoogleAds(googleAdsConfigs[4], {}, destinationInfo);
    googleAds.init();
    window.gtag = jest.fn();
  });

  test('Send Order Completed event as dynamic remarketing but not as conversion', () => {
    googleAds.track(trackCallPayload);

    // verify dynamic remarketing events
    expect(window.gtag.mock.calls[0][0]).toEqual('event');
    expect(window.gtag.mock.calls[0][1]).toEqual('Lead');
    expect(window.gtag.mock.calls[0][2]).toEqual({
      send_to: mockConversionId,
      event_id: 'purchaseId',
      transaction_id,
      order_id: mockOrderId,
      value: 35.0,
      shipping: 4.0,
      currency: 'IND',
      products,
      items: [
        {
          currency: 'GBP',
          item_category: 'Merch',
          item_id: 'abc',
          item_name,
          item_variant,
          price: 3,
          quantity: 2,
          typeOfProduct: 'Food',
        },
      ],
    });
  });
});

describe('Scenario to test only conversion events when track conversion button and event filtering is enabled', () => {
  let googleAds;
  beforeEach(() => {
    googleAds = new GoogleAds(googleAdsConfigs[5], {}, destinationInfo);
    googleAds.init();
    window.gtag = jest.fn();
  });

  test('Send Order Completed event as conversion', () => {
    googleAds.track(trackCallPayload);

    // verify conversion events
    expect(window.gtag.mock.calls[0][0]).toEqual('event');
    expect(window.gtag.mock.calls[0][1]).toEqual(orderCompleted);
    expect(window.gtag.mock.calls[0][2]).toEqual({
      currency: 'IND',
      send_to: `${mockConversionId}/TCBjCKjCs4gYEIXBi58p`,
      transaction_id: mockOrderId,
      event_id: 'purchaseId',
      shipping: 4,
      value: 35,
      items: [
        {
          currency: 'GBP',
          item_category: 'Merch',
          item_id: 'abc',
          item_name,
          item_variant,
          price: 3,
          quantity: 2,
          typeOfProduct: 'Food',
        },
      ],
    });
  });
});

// Old + New config test
describe('Scenario to test both configs together, old config should be given first priority', () => {
  let googleAds;
  beforeEach(() => {
    googleAds = new GoogleAds(googleAdsConfigs[6], {}, destinationInfo);
    googleAds.init();
    window.gtag = jest.fn();
  });

  test('As dynamicRemarketing flag is disabled, send order completed event as conversion event', () => {
    googleAds.track(trackCallPayload);

    // verify conversion events
    expect(window.gtag.mock.calls[0][0]).toEqual('event');
    expect(window.gtag.mock.calls[0][1]).toEqual(orderCompleted);
    expect(window.gtag.mock.calls[0][2]).toEqual({
      currency: 'IND',
      send_to: `${mockConversionId}/TCBjCKjCs4gYEIXBi58p`,
      transaction_id: mockOrderId,
      event_id: 'purchaseId',
      shipping: 4,
      value: 35,
      items: [
        {
          currency: 'GBP',
          item_category: 'Merch',
          item_id: 'abc',
          item_name,
          item_variant,
          price: 3,
          quantity: 2,
          typeOfProduct: 'Food',
        },
      ],
    });
  });
});

describe('Scenario to test multiple conversion labels mapped to the same event', () => {
  const conversions = [
    { conversionLabel: 'label1', name: orderCompleted },
    { conversionLabel: 'label2', name: orderCompleted },
    { conversionLabel: 'label3', name: orderCompleted },
  ];
  const expectedSendTo = conversions.map(
    ({ conversionLabel }) => `${mockConversionId}/${conversionLabel}`,
  );
  let googleAds;
  beforeEach(() => {
    googleAds = new GoogleAds(
      {
        ...googleAdsConfigs[3],
        enableConversionLabel: true,
        clickEventConversions: conversions,
        pageLoadConversions: conversions,
      },
      {},
      destinationInfo,
    );
    googleAds.init();
    window.gtag = jest.fn();
  });

  test('track call sends one conversion with the full payload per label', () => {
    googleAds.track(trackCallPayload);

    const { calls } = window.gtag.mock;
    expect(calls.map(([, eventName]) => eventName)).toEqual(Array(3).fill('conversion'));
    expect(calls.map(([, , params]) => params.send_to)).toEqual(expectedSendTo);
    calls.forEach(([, , params]) => {
      expect(params).toEqual({ ...calls[0][2], send_to: params.send_to });
      expect(params).toMatchObject({ transaction_id, value: 35, currency: 'IND' });
      expect(params.items).toHaveLength(1);
    });
  });

  test.each([
    ['overrides the labels', 'AW-1/custom', ['AW-1/custom']],
    ['is an array dropped from the payload', ['AW-1/a', 'AW-1/b'], expectedSendTo],
    ['is blank', ' ', expectedSendTo],
  ])('track call when the send_to property %s', (_, sendTo, expected) => {
    const { message } = trackCallPayload;
    googleAds.track({
      message: { ...message, properties: { ...message.properties, send_to: sendTo } },
    });

    expect(window.gtag.mock.calls.map(([, , params]) => params.send_to)).toEqual(expected);
  });

  test.each([
    ['overrides the labels', 'AW-1/custom', ['AW-1/custom']],
    ['is an array', ['AW-1/a', 'AW-1/b'], expectedSendTo],
    ['is blank', ' ', expectedSendTo],
    ['is not set', undefined, expectedSendTo],
  ])(
    'track call without the required order_id when the send_to property %s',
    (_, sendTo, expected) => {
      const { message } = trackCallPayload;
      const { order_id, ...properties } = message.properties;
      googleAds.track({
        message: { ...message, properties: { ...properties, send_to: sendTo } },
      });

      expect(window.gtag.mock.calls.map(([, , params]) => params.send_to)).toEqual(expected);
    },
  );

  test('page call sends one conversion per label', () => {
    googleAds.page({ message: { name: orderCompleted } });

    expect(window.gtag.mock.calls).toEqual(
      expectedSendTo.map(sendTo => ['event', 'conversion', { send_to: sendTo }]),
    );
  });
});
