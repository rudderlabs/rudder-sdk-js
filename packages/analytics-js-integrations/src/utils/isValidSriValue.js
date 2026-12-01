// The end assertion also rejects a trailing newline (which JavaScript's $ permits).
const SHA384_INTEGRITY = /^sha384-[A-Za-z0-9+/]{64}( sha384-[A-Za-z0-9+/]{64}){0,3}$(?![\s\S])/;

/** @param {unknown} value */
export const isValidSriValue = value => typeof value === 'string' && SHA384_INTEGRITY.test(value);
