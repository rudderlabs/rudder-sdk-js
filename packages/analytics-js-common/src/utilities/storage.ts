import { CAPABILITIES_MANAGER } from '../constants/loggerContexts';
import type { IStorage } from '../types/Store';
import type { StorageType } from '../types/Storage';
import {
  COOKIE_STORAGE,
  LOCAL_STORAGE,
  MEMORY_STORAGE,
  SESSION_STORAGE,
  STORAGE_TEST_COOKIE,
  STORAGE_TEST_LOCAL_STORAGE,
  STORAGE_TEST_SESSION_STORAGE,
} from '../constants/storages';
import type { ILogger } from '../types/Logger';
import { STORAGE_UNAVAILABILITY_ERROR_PREFIX } from '../constants/logMessages';

const isStorageQuotaExceeded = (e: unknown): boolean => {
  const matchingNames = ['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED'];
  // Everything except Firefox, Firefox
  const matchingCodes = [22, 1014];

  if (e instanceof DOMException) {
    return matchingNames.includes(e.name) || matchingCodes.includes(e.code);
  }
  return false;
};

// TODO: also check for SecurityErrors
//  https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage#exceptions
const isStorageAvailable = (
  type: StorageType = LOCAL_STORAGE,
  storageInstance?: IStorage,
  logger?: ILogger,
) => {
  let storage;
  let testData;

  const msgPrefix = STORAGE_UNAVAILABILITY_ERROR_PREFIX(CAPABILITIES_MANAGER, type);
  let reason = 'unavailable';
  let isAccessible = true;
  let errObj;

  try {
    switch (type) {
      case MEMORY_STORAGE:
        return true;
      case COOKIE_STORAGE:
        storage = storageInstance;
        testData = STORAGE_TEST_COOKIE;
        break;
      case LOCAL_STORAGE:
        storage = storageInstance ?? globalThis.localStorage;
        testData = STORAGE_TEST_LOCAL_STORAGE; // was STORAGE_TEST_LOCAL_STORAGE in ours and generateUUID() in segment retry one
        break;
      case SESSION_STORAGE:
        storage = storageInstance ?? globalThis.sessionStorage;
        testData = STORAGE_TEST_SESSION_STORAGE;
        break;
      default:
        return false;
    }

    if (storage) {
      storage.setItem(testData, 'true');
      if (storage.getItem(testData)) {
        storage.removeItem(testData);
        return true;
      }
    }

    isAccessible = false;
  } catch (err) {
    isAccessible = false;
    errObj = err;
    if (isStorageQuotaExceeded(err)) {
      reason = 'full';
    }
  }

  if (!isAccessible) {
    logger?.warn(`${msgPrefix}${reason}.`, errObj);
  }

  // if we've have reached here, it means the storage is not available
  return false;
};

const setLocalStorageItem = (storage: Storage, key: string, value: unknown): void => {
  if (key) {
    // Keep the same encoding used by existing SDK storage entries.
    const encoded =
      typeof value === 'function' ? String(value) : (JSON.stringify(value) ?? 'undefined');
    storage.setItem(key, encoded);
  }
};

const getLocalStorageItem = (storage: Storage, key: string): any => {
  const value = storage.getItem(key);
  if (typeof value !== 'string') {
    return null;
  }

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

const getStorageKeys = (storage: Storage): string[] => {
  const keys: string[] = [];
  const { length } = storage;
  for (let index = 0; index < length; index += 1) {
    const key = storage.key(index);
    if (key !== null) {
      keys.push(key);
    }
  }
  return keys;
};

export {
  isStorageQuotaExceeded,
  isStorageAvailable,
  setLocalStorageItem,
  getLocalStorageItem,
  getStorageKeys,
};
