const isValidObject = value =>
  (value !== null && typeof value === 'object') || typeof value === 'function';

const isBlockedKey = key => key === '__proto__' || key === 'constructor' || key === 'prototype';

const resolveSegmentKey = (segments, startIndex) => {
  let index = startIndex;
  const rawSegment = segments[index];
  let key = typeof rawSegment === 'string' ? rawSegment : String(rawSegment);

  while (key && key.slice(-1) === '\\') {
    index += 1;
    if (index >= segments.length) {
      return null;
    }
    key = `${key.slice(0, -1)}.${segments[index] || ''}`;
  }

  return { key, nextIndex: index + 1 };
};

const hasBlockedSegment = segments => {
  let index = 0;

  while (index < segments.length) {
    const resolved = resolveSegmentKey(segments, index);
    if (!resolved) {
      return false;
    }
    if (isBlockedKey(resolved.key)) {
      return true;
    }
    index = resolved.nextIndex;
  }

  return false;
};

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
 * Blocks `__proto__`, `constructor`, and `prototype` path segments while preserving
 * `get-value@4.1.0` behavior for direct/nested dotted keys, escaped dots, array indices,
 * Map-like `.get()` objects, and non-object/invalid-path pass-throughs.
 *
 * @param {*} target - Source object, array, function, or Map-like value
 * @param {string|number|Array<string|number>} path - Property key, dot-separated path, or path segments
 * @returns {*} Resolved value, or undefined if the path is blocked or does not exist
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

  const segments = isArrayPath ? normalizedPath : normalizedPath.split('.');
  if (hasBlockedSegment(segments)) {
    return undefined;
  }

  const directValue = readProperty(target, normalizedPath);
  if (directValue !== undefined) {
    return directValue;
  }

  const { length } = segments;
  if (length === 0) {
    return undefined;
  }

  let current = target;
  let index = 0;

  while (index < length && isValidObject(current)) {
    const resolved = resolveSegmentKey(segments, index);
    if (!resolved || isBlockedKey(resolved.key)) {
      return undefined;
    }

    const value = readProperty(current, resolved.key);

    if (value !== undefined) {
      current = value;
      index = resolved.nextIndex;
    } else {
      const joinedMatch = resolveJoinedSegment(current, resolved.key, segments, resolved.nextIndex);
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
