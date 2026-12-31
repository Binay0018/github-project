import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  envValueStatus,
  isPlaceholderValue,
  normalizeOrigin,
  readNumber,
  readString,
} from '../src/config/envUtils.js';

describe('environment config helpers', () => {
  it('reads numbers with fallback, including explicit zero', () => {
    assert.equal(readNumber(undefined, 768), 768);
    assert.equal(readNumber('', 0.15), 0.15);
    assert.equal(readNumber('0', 0.15), 0);
    assert.equal(readNumber(' 3072 ', 768), 3072);
  });

  it('rejects invalid, out-of-range, and non-integer numbers', () => {
    assert.throws(
      () => readNumber('abc', 1, { key: 'TEST_VALUE' }),
      /TEST_VALUE must be a finite number/
    );
    assert.throws(
      () => readNumber('1.5', 1, { key: 'TEST_VALUE', min: 0, max: 1 }),
      /TEST_VALUE must be a finite number with >= 0 <= 1/
    );
    assert.throws(
      () =>
        readNumber('7.5', 10, {
          key: 'TEST_INTEGER',
          integer: true,
          min: 1,
        }),
      /TEST_INTEGER must be an integer with >= 1/
    );
  });

  it('trims strings and normalizes a trailing slash on origins', () => {
    assert.equal(readString('  value  ', 'fallback'), 'value');
    assert.equal(readString('   ', 'fallback'), 'fallback');
    assert.equal(readString(undefined, 'fallback'), 'fallback');
    assert.equal(
      normalizeOrigin('http://localhost:5173///', 'http://localhost:5173'),
      'http://localhost:5173'
    );
  });

  it('detects empty, example, and placeholder env values without needing real secrets', () => {
    assert.equal(isPlaceholderValue(''), true);
    assert.equal(isPlaceholderValue('your_gemini_api_key_here'), true);
    assert.equal(isPlaceholderValue('your_new_value_here'), true);
    assert.equal(isPlaceholderValue('change_this_password'), true);
    assert.equal(isPlaceholderValue('gemini-3.8-flash'), false);

    assert.equal(envValueStatus(undefined), 'missing');
    assert.equal(envValueStatus('  '), 'missing');
    assert.equal(envValueStatus('your_github_pat_here'), 'placeholder');
    assert.equal(envValueStatus('a-real-looking-value'), 'set');
  });
});
