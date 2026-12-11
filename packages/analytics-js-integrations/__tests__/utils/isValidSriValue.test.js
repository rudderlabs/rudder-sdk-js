/* eslint-disable compat/compat -- test-only use of String.repeat/Array.fill */
import { isValidSriValue } from '../../src/utils/isValidSriValue';

// SHA-384 is 48 bytes, or 64 unpadded base64 characters.
const valid = `sha384-${'a'.repeat(64)}`;

test.each([1, 2, 3, 4, 5])('accepts %s SHA-384 tokens without changing the value', count => {
  expect(isValidSriValue(Array(count).fill(valid).join(' '))).toBe(true);
});

test.each([
  undefined,
  null,
  12,
  {},
  '',
  'sha256-' + 'a'.repeat(64),
  'sha384-' + 'a'.repeat(63),
  'sha384-' + 'a'.repeat(65),
  'sha384-' + 'a'.repeat(63) + '=',
  Array(6).fill(valid).join(' '),
  ` ${valid}`,
  `${valid} `,
  `${valid}\t${valid}`,
  `${valid}  ${valid}`,
  `${valid}\n`,
  `${valid}\n${valid}`,
])('rejects invalid SRI value %s', value => {
  expect(isValidSriValue(value)).toBe(false);
});

test('accepts mixed-case base64 with + and / characters', () => {
  expect(isValidSriValue(`sha384-${'aB0+/'.repeat(12)}aB0+`)).toBe(true);
});
