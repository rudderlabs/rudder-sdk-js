import { getValue } from '../src/getValue';

describe('getValue', () => {
  it('resolves nested dot-separated paths and array indices', () => {
    const obj = {
      context: {
        traits: {
          address: {
            city: 'Berlin',
          },
        },
      },
      stacktrace: [{ file: 'rudder-analytics.min.js' }],
    };

    expect(getValue(obj, 'context.traits.address.city')).toBe('Berlin');
    expect(getValue(obj, 'stacktrace.0.file')).toBe('rudder-analytics.min.js');
    expect(getValue(obj, 'context.traits.missing.deep')).toBeUndefined();
  });

  it('preserves falsy leaf values and stops when traversing through null or primitives', () => {
    const obj = {
      zero: 0,
      flag: false,
      empty: '',
      nullable: null,
      nanValue: Number.NaN,
      nested: {
        zero: 0,
        flag: false,
        empty: '',
        nullable: null,
        primitive: 'text',
      },
    };

    expect(getValue(obj, 'zero')).toBe(0);
    expect(getValue(obj, 'flag')).toBe(false);
    expect(getValue(obj, 'empty')).toBe('');
    expect(getValue(obj, 'nullable')).toBeNull();
    expect(Number.isNaN(getValue(obj, 'nanValue'))).toBe(true);
    expect(getValue(obj, 'nested.zero')).toBe(0);
    expect(getValue(obj, 'nested.flag')).toBe(false);
    expect(getValue(obj, 'nested.empty')).toBe('');
    expect(getValue(obj, 'nested.nullable')).toBeNull();
    expect(getValue(obj, 'nested.nullable.deep')).toBeUndefined();
    expect(getValue(obj, 'nested.primitive.deep')).toBeUndefined();
  });

  it('resolves top-level and nested keys containing literal dots and escaped dots', () => {
    const obj = {
      'user.email': 'a@example.com',
      'a.b': { c: 'escaped' },
      nested: {
        'first.name': 'Ada',
        'deep.key': {
          value: 42,
        },
      },
    };

    expect(getValue(obj, 'user.email')).toBe('a@example.com');
    expect(getValue(obj, 'a\\.b.c')).toBe('escaped');
    expect(getValue(obj, 'nested.first.name')).toBe('Ada');
    expect(getValue(obj, 'nested.deep.key.value')).toBe(42);
    expect(getValue({ 'a.b.c': 1 }, 'a\\.b\\.c')).toBe(1);
    expect(getValue({ a: { 'b.c': 2 }, 'a.b.c': 1 }, 'a.b.c')).toBe(1);
    expect(getValue({ a: { 'b.': 'dot' } }, 'a.b\\.')).toBe('dot');
    expect(
      getValue(
        { properties: { 'product.constructor': 'OEM-123' } },
        'properties.product\\.constructor',
      ),
    ).toBe('OEM-123');
    expect(getValue({ 'item.': 'empty', 'item.0': 'zero' }, ['item\\', 0])).toBe('empty');
  });

  it('supports numeric paths, array paths, functions, and Map-like targets', () => {
    const fn = () => {};
    fn.meta = { version: '1.0' };

    const nestedMapLike = {
      get: key => (key === 'enabled' ? true : undefined),
    };
    const mapLike = {
      get: key => (key === 'autoCapture' ? nestedMapLike : undefined),
    };
    const directMapLike = {
      get: key => (key === 'a.b' ? 'direct' : undefined),
    };
    const arrayKey = ['a', 'b'];
    const arrayKeyedMapLike = {
      get: key => (key === arrayKey ? 'array-mapped' : undefined),
    };

    expect(getValue(['first', 'second'], 1)).toBe('second');
    expect(getValue({ a: { b: 'ok' } }, ['a', 'b'])).toBe('ok');
    expect(getValue({ 'a,b': 'direct', a: { b: 'nested' } }, ['a', 'b'])).toBe('direct');
    expect(getValue(arrayKeyedMapLike, arrayKey)).toBe('array-mapped');
    expect(getValue({ a: { b: 'ok' } }, [])).toBeUndefined();
    expect(getValue({ '': 'empty' }, [])).toBe('empty');
    expect(getValue(fn, 'meta.version')).toBe('1.0');
    expect(getValue(mapLike, 'autoCapture.enabled')).toBe(true);
    expect(getValue(directMapLike, 'a.b')).toBe('direct');
  });

  it('returns target unchanged for non-object targets or invalid path types', () => {
    const obj = { a: 1 };

    expect(getValue(null, 'a')).toBeNull();
    expect(getValue(undefined, 'a')).toBeUndefined();
    expect(getValue('plain', 'a')).toBe('plain');
    expect(getValue(123, 'a')).toBe(123);
    expect(getValue(obj, undefined)).toBe(obj);
    expect(getValue(obj, null)).toBe(obj);
    expect(getValue(obj, {})).toBe(obj);
    expect(getValue({ '': 'empty-key' }, '')).toBe('empty-key');
    expect(getValue({}, '')).toBeUndefined();
  });

  it('blocks __proto__, constructor, and prototype segments while keeping ordinary inherited getters', () => {
    class SampleEvent {
      get stacktrace() {
        return [{ file: 'sdk.js' }];
      }
    }

    const obj = { nested: { value: 1 }, prototype: { leaked: true } };
    Object.defineProperty(obj, '__proto__', { value: { leaked: true }, enumerable: true });
    obj.constructor = { prototype: { leaked: true } };

    expect(getValue(new SampleEvent(), 'stacktrace.0.file')).toBe('sdk.js');
    expect(getValue(obj, '__proto__')).toBeUndefined();
    expect(getValue(obj, 'nested.__proto__')).toBeUndefined();
    expect(getValue(obj, 'constructor')).toBeUndefined();
    expect(getValue(obj, 'constructor.prototype')).toBeUndefined();
    expect(getValue(obj, 'prototype')).toBeUndefined();
    expect(getValue(obj, 'prototype.leaked')).toBeUndefined();
    expect(getValue(obj, ['__proto__'])).toBeUndefined();
    expect(getValue(obj, ['nested', 'constructor'])).toBeUndefined();
    expect(getValue(obj, ['prototype', 'leaked'])).toBeUndefined();
    expect(getValue({ 'a.b': { __proto__: { leaked: true } } }, 'a\\.b.__proto__')).toBeUndefined();
    expect(
      getValue({ properties: { product: {} } }, 'properties.product.constructor'),
    ).toBeUndefined();

    const childGet = jest.fn(() => 'leaked');
    const fallbackTarget = { 'a.line\\': { get: childGet } };
    expect(getValue(fallbackTarget, 'a.line\\.constructor')).toBeUndefined();
    expect(childGet).not.toHaveBeenCalled();
  });

  it('matches get-value@4.1.0 trailing-backslash behavior on direct and nested paths', () => {
    expect(getValue({ 'a\\': 'slash' }, 'a\\')).toBe('slash');
    expect(getValue({ a: 1 }, 'b\\')).toBeUndefined();
    expect(getValue({ properties: { 'code\\': 'custom' } }, 'properties.code\\')).toBeUndefined();
    expect(getValue({ properties: { 'code.': 'dot' } }, 'properties.code\\')).toBeUndefined();
    expect(
      getValue({ properties: { 'code\\': 'custom' } }, ['properties', 'code\\']),
    ).toBeUndefined();
  });
});
