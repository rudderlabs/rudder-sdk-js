const isValidObject = value =>
  (value !== null && typeof value === 'object') || typeof value === 'function';

const readProperty = (target, key) => {
  const value = target[key];
  if (value === undefined && typeof target.get === 'function') {
    return target.get(key);
  }
  return value;
};

const resolveJoinedSegment = (target, baseKey, segments, startIndex) => {
  let joinedKey = baseKey;
  let nextIndex = startIndex;

  while (nextIndex < segments.length) {
    joinedKey = `${joinedKey}.${segments[nextIndex]}`;
    const value = readProperty(target, joinedKey);
    if (value !== undefined) {
      return { value, nextIndex: nextIndex + 1 };
    }
    nextIndex += 1;
  }

  return null;
};

/**
 * Safely reads a nested value from an object using a dot-delimited path or key array.
 * Preserves get-value behavior for direct/nested dotted keys, escaped dots, array indices,
 * Map-like `.get()` objects, and non-object/invalid-path pass-throughs.
 *
 * @param {*} target - Source object, array, function, or Map-like value
 * @param {string|number|Array<string|number>} path - Property key, dot-separated path, or path segments
 * @returns {*} Resolved value, or undefined if the path does not exist
 */
const getValue = (target, path) => {
  if (!isValidObject(target)) {
    return target;
  }

  const normalizedPath = typeof path === 'number' ? String(path) : path;
  const isArrayPath = Array.isArray(normalizedPath);

  if (typeof normalizedPath !== 'string' && !isArrayPath) {
    return target;
  }

  if (!isArrayPath) {
    const directValue = readProperty(target, normalizedPath);
    if (directValue !== undefined) {
      return directValue;
    }
  }

  const segments = isArrayPath ? normalizedPath : normalizedPath.split('.');
  const { length } = segments;

  if (length === 0) {
    return undefined;
  }

  let current = target;
  let index = 0;

  while (index < length && isValidObject(current)) {
    let key = typeof segments[index] === 'string' ? segments[index] : String(segments[index]);

    while (key && key.slice(-1) === '\\' && index + 1 < length) {
      index += 1;
      key = `${key.slice(0, -1)}.${segments[index] ?? ''}`;
    }

    const value = readProperty(current, key);

    if (value !== undefined) {
      current = value;
      index += 1;
    } else {
      const joinedMatch = resolveJoinedSegment(current, key, segments, index + 1);
      if (!joinedMatch) {
        return undefined;
      }
      current = joinedMatch.value;
      index = joinedMatch.nextIndex;
    }
  }

  return index === length ? current : undefined;
};

export { getValue };
