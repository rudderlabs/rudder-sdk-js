import type { ILocalStorageOptions, IStorage } from '@rudderstack/analytics-js-common/types/Store';
import type { ILogger } from '@rudderstack/analytics-js-common/types/Logger';
import { mergeDeepRight } from '@rudderstack/analytics-js-common/utilities/object';
import { LOCAL_STORAGE } from '@rudderstack/analytics-js-common/constants/storages';
import type { Nullable } from '@rudderstack/analytics-js-common/types/Nullable';
import {
  getLocalStorageItem,
  getStorageKeys,
  isStorageAvailable,
  setLocalStorageItem,
} from '@rudderstack/analytics-js-common/utilities/storage';
import { defaultLogger } from '../../Logger';
import { getDefaultLocalStorageOptions } from './defaultOptions';
import { InMemoryStorage } from './InMemoryStorage';

const storage: Storage =
  typeof window !== 'undefined' && isStorageAvailable(LOCAL_STORAGE)
    ? window.localStorage
    : new InMemoryStorage();

/**
 * A storage utility to persist values in localstorage via Storage interface
 */
class LocalStorage implements IStorage {
  logger?: ILogger;
  options: ILocalStorageOptions;
  isSupportAvailable = true;
  isEnabled = true;
  length = 0;

  constructor(logger?: ILogger) {
    this.options = getDefaultLocalStorageOptions();
    this.logger = logger;
  }

  configure(options?: Partial<ILocalStorageOptions>): ILocalStorageOptions {
    this.options = mergeDeepRight(this.options, options ?? {});
    this.isSupportAvailable = isStorageAvailable(LOCAL_STORAGE);
    this.isEnabled = Boolean(this.options.enabled && this.isSupportAvailable);
    return this.options;
  }

  setItem(key: string, value: unknown) {
    setLocalStorageItem(storage, key, value);
    this.length = storage.length;
  }

  getItem(key: string): any {
    return getLocalStorageItem(storage, key);
  }

  removeItem(key: string) {
    storage.removeItem(key);
    this.length = storage.length;
  }

  clear() {
    storage.clear();
    this.length = 0;
  }

  key(index: number): Nullable<string> {
    const curKeys = this.keys();
    return curKeys[index] ?? null;
  }

  keys(): string[] {
    return getStorageKeys(storage);
  }
}

const defaultLocalStorage = new LocalStorage(defaultLogger);

export { LocalStorage, defaultLocalStorage };
