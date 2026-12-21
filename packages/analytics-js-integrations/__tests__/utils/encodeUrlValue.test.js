import { encodeUrlValue } from '../../src/utils/encodeUrlValue';

test.each([
  ['reserved characters', 'a;b=c?d#e&f/g', 'a%3Bb%3Dc%3Fd%23e%26f%2Fg'],
  ['spaces', 'a b', 'a%20b'],
  ['a number', 12.5, '12.5'],
  ['a valid emoji', '\uD83D\uDE00', '%F0%9F%98%80'],
  ['an unpaired high surrogate', 'a\uD800b', 'a%EF%BF%BDb'],
  ['an unpaired low surrogate', '\uDC00', '%EF%BF%BD'],
  ['a reversed surrogate pair', '\uDE00\uD83D', '%EF%BF%BD%EF%BF%BD'],
])('encodes %s', (_, value, expected) => {
  expect(encodeUrlValue(value)).toBe(expected);
});
