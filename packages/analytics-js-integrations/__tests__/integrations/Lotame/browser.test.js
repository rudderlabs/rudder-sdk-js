import Lotame from '../../../src/integrations/Lotame/browser';

const dspUrlTemplate =
  'https://ad.crwdcntrl.net/5/c=12345/pe=y?partner_uid={{userId}}&ts={{random}}';

const config = {
  dspUrlSettingsPixel: [{ dspUrlTemplate }],
  mappings: [{ key: 'c', value: '12345' }],
};

const analyticsInstance = { logLevel: 'ERROR' };
const destinationInfo = { destinationId: 'lotame' };

const syncUrlFor = userId => {
  const lotame = new Lotame(config, analyticsInstance, destinationInfo);
  lotame.identify({ message: { userId } });
  return new URL(document.querySelector('img').src);
};

describe('Lotame device mode destination', () => {
  afterEach(() => {
    document.body.innerHTML = '';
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
