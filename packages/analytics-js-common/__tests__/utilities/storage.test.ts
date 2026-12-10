import { defaultLogger } from '@rudderstack/analytics-js-common/__mocks__/Logger';
import {
  isStorageQuotaExceeded,
  isStorageAvailable,
  setLocalStorageItem,
  getLocalStorageItem,
  getStorageKeys,
} from '../../src/utilities/storage';
import { IStorage } from '../../src/types/Store';

describe('Storage Utilities', () => {
  it('should detect localstorage size limit errors', () => {
    expect(
      isStorageQuotaExceeded(new DOMException('StorageQuotaExceeded', 'QuotaExceededError')),
    ).toBeTruthy();
  });

  it('should detect Firefox storage quota exceeded errors', () => {
    const firefoxError = new DOMException('StorageQuotaExceeded', 'NS_ERROR_DOM_QUOTA_REACHED');
    // Mock the code property since it's read-only
    Object.defineProperty(firefoxError, 'code', { value: 1014, writable: false });
    expect(isStorageQuotaExceeded(firefoxError)).toBeTruthy();
  });

  it('should detect quota exceeded errors by error code', () => {
    const errorWithCode = new DOMException('Some message', 'SomeError');
    // Mock the code property since it's read-only
    Object.defineProperty(errorWithCode, 'code', { value: 22, writable: false });
    expect(isStorageQuotaExceeded(errorWithCode)).toBeTruthy();
  });

  it('should not detect localstorage size limit errors for not listed error names', () => {
    expect(
      isStorageQuotaExceeded(new DOMException('StorageQuotaExceeded', 'RandomError')),
    ).toBeFalsy();
  });

  it('should handle non-DOMException errors gracefully', () => {
    const regularError = new Error('Regular error');
    expect(() => isStorageQuotaExceeded(regularError)).not.toThrow();
    expect(isStorageQuotaExceeded(regularError)).toBeFalsy();
  });

  it('should handle null and undefined inputs gracefully', () => {
    expect(() => isStorageQuotaExceeded(null)).not.toThrow();
    expect(() => isStorageQuotaExceeded(undefined)).not.toThrow();
    expect(isStorageQuotaExceeded(null)).toBeFalsy();
    expect(isStorageQuotaExceeded(undefined)).toBeFalsy();
  });

  it('should handle objects without name or code properties gracefully', () => {
    const weirdObject = { message: 'weird object' };
    expect(() => isStorageQuotaExceeded(weirdObject)).not.toThrow();
    expect(isStorageQuotaExceeded(weirdObject)).toBeFalsy();
  });

  it('should detect if localstorage is available', () => {
    expect(isStorageAvailable('localStorage')).toBeTruthy();
  });

  it('should detect if cookie storage is available', () => {
    const mockCookieStorage = {
      getItem: jest.fn(() => 'test-value'),
      setItem: jest.fn(),
      removeItem: jest.fn(),
    } as unknown as IStorage;

    expect(isStorageAvailable('cookieStorage', mockCookieStorage)).toBeTruthy();
  });

  it('should detect if memoryStorage is available', () => {
    expect(isStorageAvailable('memoryStorage')).toBeTruthy();
  });

  it('should return false if storage type is not supported', () => {
    expect(isStorageAvailable('unsupported-storage-type' as any)).toBeFalsy();
  });

  it('should log a warning when storage is unavailable', () => {
    const mockLogger = defaultLogger;

    // Store the original descriptor so we can restore it later
    const originalLsDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
    const originalSessionStorageDescriptor = Object.getOwnPropertyDescriptor(
      window,
      'sessionStorage',
    );

    // Mock using Object.defineProperty
    Object.defineProperty(window, 'localStorage', {
      get: jest.fn(),
      set: jest.fn(),
      configurable: true,
    });

    // Mock using Object.defineProperty
    Object.defineProperty(window, 'sessionStorage', {
      get: jest.fn(),
      set: jest.fn(),
      configurable: true,
    });

    isStorageAvailable('localStorage', undefined, mockLogger);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      'CapabilitiesManager:: The "localStorage" storage type is unavailable.',
      undefined,
    );

    isStorageAvailable('sessionStorage', undefined, mockLogger);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      'CapabilitiesManager:: The "sessionStorage" storage type is unavailable.',
      undefined,
    );

    // Restore the original document.cookie descriptor
    Object.defineProperty(window, 'localStorage', originalLsDescriptor as PropertyDescriptor);
    Object.defineProperty(
      window,
      'sessionStorage',
      originalSessionStorageDescriptor as PropertyDescriptor,
    );
  });

  it('should log a warning when the local storage is full', () => {
    const mockLogger = defaultLogger;

    // Store the original descriptor so we can restore it later
    const originalLsDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');

    // Mock using Object.defineProperty
    Object.defineProperty(window, 'localStorage', {
      get: jest.fn(() => {
        throw new DOMException('StorageQuotaExceeded', 'QuotaExceededError');
      }),
      set: jest.fn(),
      configurable: true,
    });

    isStorageAvailable('localStorage', undefined, mockLogger);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      'CapabilitiesManager:: The "localStorage" storage type is full.',
      new DOMException('StorageQuotaExceeded', 'QuotaExceededError'),
    );

    // Restore the original document.cookie descriptor
    Object.defineProperty(window, 'localStorage', originalLsDescriptor as PropertyDescriptor);
  });

  describe('localStorage item helpers', () => {
    afterEach(() => {
      jest.restoreAllMocks();
      window.localStorage.clear();
    });

    it('encodes values with JSON, stringifies functions, and ignores empty keys', () => {
      const fn = () => 'example';

      setLocalStorageItem(window.localStorage, '', 'ignored');
      setLocalStorageItem(window.localStorage, 'identity', '"anonymous-id"');
      setLocalStorageItem(window.localStorage, 'payload', { count: 1 });
      setLocalStorageItem(window.localStorage, 'undefined-value', undefined);
      setLocalStorageItem(window.localStorage, 'function-value', fn);

      expect(window.localStorage.getItem('')).toBeNull();
      expect(window.localStorage.getItem('identity')).toBe('"\\"anonymous-id\\""');
      expect(window.localStorage.getItem('payload')).toBe('{"count":1}');
      expect(window.localStorage.getItem('undefined-value')).toBe('undefined');
      expect(window.localStorage.getItem('function-value')).toBe(String(fn));
    });

    it('decodes stored JSON values, falls back to raw strings, and returns null when missing', () => {
      window.localStorage.setItem('json-object', '{"event":"test"}');
      window.localStorage.setItem('json-false', 'false');
      window.localStorage.setItem('raw-invalid', '{invalid JSON');
      window.localStorage.setItem('empty', '');

      expect(getLocalStorageItem(window.localStorage, 'json-object')).toEqual({ event: 'test' });
      expect(getLocalStorageItem(window.localStorage, 'json-false')).toBe(false);
      expect(getLocalStorageItem(window.localStorage, 'raw-invalid')).toBe('{invalid JSON');
      expect(getLocalStorageItem(window.localStorage, 'empty')).toBe('');
      expect(getLocalStorageItem(window.localStorage, 'missing')).toBeNull();
    });

    it('lists storage keys and skips null entries during enumeration', () => {
      expect(getStorageKeys(window.localStorage)).toEqual([]);

      window.localStorage.setItem('first', '1');
      window.localStorage.setItem('second', '2');
      expect(getStorageKeys(window.localStorage)).toEqual(['first', 'second']);

      jest.spyOn(Storage.prototype, 'key').mockReturnValueOnce('first').mockReturnValueOnce(null);
      expect(getStorageKeys(window.localStorage)).toEqual(['first']);
    });
  });
});
