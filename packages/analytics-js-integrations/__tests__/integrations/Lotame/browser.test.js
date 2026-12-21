import { Storage } from '@rudderstack/analytics-js-legacy-utilities/storage';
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
    Storage.removeItem('lt_synch_timestamp');
  });

  it('keeps the userId inside the partner_uid parameter', () => {
    const url = syncUrlFor('user_9182');

    expect(url.searchParams.get('partner_uid')).toBe('user_9182');
    expect([...url.searchParams.keys()]).toStrictEqual(['partner_uid', 'ts']);
  });

  it('keeps URL characters in the userId inside the partner_uid parameter', () => {
    const userId = '9182&redirect=https://example.com/collect';
    const url = syncUrlFor(userId);

    expect(url.searchParams.get('redirect')).toBeNull();
    expect(url.searchParams.get('partner_uid')).toBe(userId);
  });

  describe('placeholders', () => {
    const compiledUrlFor = (dspUrlTemplate, mappings = []) => {
      const lotame = new Lotame(
        { dspUrlSettingsPixel: [{ dspUrlTemplate }], mappings },
        analyticsInstance,
        destinationInfo,
      );
      lotame.identify({ message: { userId: 'user_9182' } });
      return document.querySelector('img').getAttribute('src');
    };

    it('matches a dotted mapping key only literally', () => {
      const url = compiledUrlFor('https://example.com/?a={{account.id}}&b={{accountXid}}', [
        { key: 'account.id', value: '42' },
      ]);

      expect(url).toBe('https://example.com/?a=42&b={{accountXid}}');
    });

    it('fills repeated placeholders regardless of case', () => {
      const url = compiledUrlFor('https://example.com/?a={{userId}}&b={{USERID}}&c={{userid}}');

      expect(url).toBe('https://example.com/?a=user_9182&b=user_9182&c=user_9182');
    });

    it('fills a placeholder whose key matches an Object.prototype name', () => {
      const url = compiledUrlFor('https://example.com/?p={{__PROTO__}}', [
        { key: '__PROTO__', value: '42' },
      ]);

      expect(url).toBe('https://example.com/?p=42');
    });

    it('keeps placeholders that have no value', () => {
      const url = compiledUrlFor(
        'https://example.com/?d={{DEVICE_ID}}&c={{constructor}}&u={{userId}}',
      );

      expect(url).toBe('https://example.com/?d={{DEVICE_ID}}&c={{constructor}}&u=user_9182');
    });
  });

  describe.each(['identify', 'page'])('%s', event => {
    const truncatedUserId = 'acct-\uD83D\uDE00'.slice(0, 6);
    const malformedMapping = '\uDE00\uD83D\uDE00\uD83D';

    it.each([
      {
        field: 'user ID',
        userId: truncatedUserId,
        expectedUserId: 'acct-\uFFFD',
      },
      {
        field: 'matched mapping',
        userId: 'user_9182',
        mapping: { key: 'account', value: malformedMapping },
        expectedAccount: '\uFFFD\uD83D\uDE00\uFFFD',
      },
      {
        field: 'unused mapping',
        userId: 'user_9182',
        mapping: { key: 'unused', value: malformedMapping },
      },
    ])(
      'sends the requests and records sync with an unpaired surrogate in $field',
      ({ userId, expectedUserId = userId, mapping, expectedAccount = null }) => {
        const accountParam = mapping?.key === 'account' ? '&account={{account}}' : '';
        const dspSettings = [
          { dspUrlTemplate: `about:blank?partner_uid={{userId}}&ts={{random}}${accountParam}` },
        ];
        const bcpSettings = [{ bcpUrlTemplate: `about:blank?ts={{random}}${accountParam}` }];
        const lotame = new Lotame(
          {
            dspUrlSettingsPixel: dspSettings,
            dspUrlSettingsIframe: dspSettings,
            bcpUrlSettingsPixel: bcpSettings,
            bcpUrlSettingsIframe: bcpSettings,
            mappings: mapping ? [mapping] : [],
          },
          analyticsInstance,
          destinationInfo,
        );

        lotame[event]({ message: { userId } });

        const expectedRequests = [[expectedUserId, expectedAccount]];
        if (event === 'page') {
          expectedRequests.unshift([null, expectedAccount]);
        }
        ['img', 'iframe'].forEach(tag => {
          const requests = [...document.querySelectorAll(tag)].map(element => {
            const { searchParams } = new URL(element.src);
            return [searchParams.get('partner_uid'), searchParams.get('account')];
          });
          expect(requests).toStrictEqual(expectedRequests);
        });
        expect(lotame.storage.getLotameSynchTime()).toBeGreaterThan(0);
      },
    );
  });
});
