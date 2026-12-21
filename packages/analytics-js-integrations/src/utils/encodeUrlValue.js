// encodeURIComponent throws on lone surrogates; send U+FFFD instead, as the browser would.
/** @param {unknown} value */
export const encodeUrlValue = value =>
  encodeURIComponent(
    `${value}`.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, surrogate =>
      surrogate.length === 2 ? surrogate : '\uFFFD',
    ),
  );
