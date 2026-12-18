import Lotame from '../src/integrations/Lotame/browser';

const dspUrlTemplate =
  'https://ad.crwdcntrl.net/5/c=12345/pe=y?partner_uid={{userId}}&ts={{random}}';

const config = {
  dspUrlSettingsPixel: [{ dspUrlTemplate }],
  mappings: [{ key: 'c', value: '12345' }],
};

const analyticsInstance = { logLevel: 'ERROR' };
const destinationInfo = { destinationId: 'lotame' };

// Captures the URL the destination asks the browser to fetch, without a DOM.
const capturePixelSources = () => {
  const sources = [];
  jest.spyOn(document, 'createElement').mockImplementation(() => {
    const element = { setAttribute: () => {} };
    Object.defineProperty(element, 'src', {
      set: value => sources.push(value),
      get: () => sources[sources.length - 1],
    });
    return element;
  });
  jest.spyOn(document, 'getElementsByTagName').mockReturnValue([{ appendChild: () => {} }]);
  return sources;
};

const syncUrlFor = userId => {
  const sources = capturePixelSources();
  const lotame = new Lotame(config, analyticsInstance, destinationInfo);
  lotame.identify({ message: { userId } });
  return new URL(sources[0]);
};

describe('Lotame device mode destination', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps the userId inside the partner_uid parameter', () => {
    const url = syncUrlFor('user_9182');

    expect(url.searchParams.get('partner_uid')).toBe('user_9182');
    expect([...url.searchParams.keys()]).toStrictEqual(['partner_uid', 'ts']);
  });

  it('does not let a userId inject additional query parameters', () => {
    const userId = '9182&redirect=https://attacker.example/collect';
    const url = syncUrlFor(userId);

    expect(url.searchParams.get('redirect')).toBeNull();
    expect(url.searchParams.get('partner_uid')).toBe(userId);
  });
});
