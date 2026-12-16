import Qualtrics from '../../../src/integrations/Qualtrics/browser';
import { loadNativeSdk } from '../../../src/integrations/Qualtrics/nativeSdkLoader';

jest.mock('../../../src/integrations/Qualtrics/nativeSdkLoader', () => ({
  loadNativeSdk: jest.fn(),
}));

describe('Qualtrics init', () => {
  let errorSpy;

  beforeEach(() => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
    jest.clearAllMocks();
  });

  it('loads the Qualtrics script for a zone ID and brand ID', () => {
    new Qualtrics({ projectId: 'ZN_abcDEF123456789', brandId: 'example-brand1' }, {}).init();

    expect(loadNativeSdk).toHaveBeenCalledWith('ZN_abcDEF123456789', 'example-brand1');
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['ZN_abc', '@evil.example/', 'Invalid Brand ID'],
    ['ZN_abc', 'brand.evil.example/x?', 'Invalid Brand ID'],
    ['evil.example/x.js?', 'brand', 'Invalid Project ID'],
    ['SV_abc123', 'brand', 'Invalid Project ID'],
    ['ZN_abc def', 'brand', 'Invalid Project ID'],
  ])('does not load any script for project ID %p and brand ID %p', (projectId, brandId, error) => {
    new Qualtrics({ projectId, brandId }, {}).init();

    expect(loadNativeSdk).not.toHaveBeenCalled();
    expect(errorSpy.mock.calls[0][0]).toContain(error);
  });
});
