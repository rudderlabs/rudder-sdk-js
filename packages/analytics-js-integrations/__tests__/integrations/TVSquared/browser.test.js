import TVSquared from '../../../src/integrations/TVSquared/browser';

describe('TVSquared init', () => {
  let errorSpy;

  const loadedScript = () => document.getElementById('TVSquared-integration');

  beforeEach(() => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
    loadedScript()?.remove();
    delete window._tvq;
  });

  it.each([
    ['1234', 'https://collector-1234.tvsquared.com/tv2track.js'],
    ['12345.us', 'https://collector-12345.us.tvsquared.com/tv2track.js'],
  ])('loads the TVSquared script for client ID %p', (clientId, src) => {
    new TVSquared({ brandId: 'TV-12345678-1', clientId }, {}).init();

    expect(loadedScript().src).toBe(src);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it.each([
    '@evil.example/',
    'evil.example/x?',
    'evil.example#',
    'evil.example:8443',
    '1234 5',
    '',
    undefined,
  ])('does not load any script for client ID %p', clientId => {
    new TVSquared({ brandId: 'TV-12345678-1', clientId }, {}).init();

    expect(loadedScript()).toBeNull();
    expect(window._tvq).toBeUndefined();
    expect(errorSpy.mock.calls[0][0]).toContain('Invalid Client ID');
  });

  it('becomes ready once the TVSquared tracker replaces the command queue', () => {
    const tvSquared = new TVSquared({ brandId: 'TV-12345678-1', clientId: '1234' }, {});
    tvSquared.init();

    expect(tvSquared.isReady()).toBe(false);
    window._tvq = { push: jest.fn() };
    expect(tvSquared.isReady()).toBe(true);
  });

  it('stays not ready for an invalid client ID while another TVSquared tracker is active', () => {
    window._tvq = { push: jest.fn() };
    const tvSquared = new TVSquared({ brandId: 'TV-12345678-1', clientId: '@evil.example/' }, {});
    tvSquared.init();

    expect(tvSquared.isReady()).toBe(false);
  });
});
