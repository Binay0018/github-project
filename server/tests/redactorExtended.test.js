import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  redactSensitiveData,
  redactSensitiveDataDetailed,
} from '../src/services/redactor.js';

describe('redactor Phase 2 extensions', () => {
  it('reports what kinds of sensitive data were redacted', () => {
    const result = redactSensitiveDataDetailed(
      'Email alice@example.com, use ghp_1234567890abcdefghijklmnop, OTP 482910, my password is Secret123!'
    );

    assert.equal(result.redacted, true);
    assert.ok(result.count >= 4);
    assert.ok(result.categories.includes('email'));
    assert.ok(result.categories.includes('github_token'));
    assert.ok(result.categories.includes('secret'));
    assert.ok(result.categories.includes('otp'));
    assert.doesNotMatch(
      result.text,
      /alice@example\.com|ghp_|482910|Secret123!/
    );
    assert.match(result.text, /\[REDACTED_EMAIL\]/);
    assert.match(result.text, /\[REDACTED_GITHUB_TOKEN\]/);
    assert.match(result.text, /\[REDACTED_SECRET\]/);
  });

  it('redacts bare and possessive English/Hinglish OTP and password phrases', () => {
    assert.equal(
      redactSensitiveData('OTP 482910'),
      'OTP [REDACTED_SECRET]'
    );
    assert.equal(
      redactSensitiveData('my OTP 482910'),
      'my OTP [REDACTED_SECRET]'
    );
    assert.equal(
      redactSensitiveData('meri otp 771234 hai'),
      'meri otp [REDACTED_SECRET] hai'
    );
    assert.equal(
      redactSensitiveData('verification code 123456'),
      'verification code [REDACTED_SECRET]'
    );
    assert.equal(
      redactSensitiveData('my password abc123'),
      'my password [REDACTED_SECRET]'
    );
    assert.equal(
      redactSensitiveData('mera password: MyPass789 hai'),
      'mera password: [REDACTED_SECRET] hai'
    );
    assert.equal(
      redactSensitiveData('password hai MyPass789'),
      'password hai [REDACTED_SECRET]'
    );
  });

  it('does not redact normal bug descriptions or return redacted=false for clean text', () => {
    const cleanCases = [
      'my password manager crashes on startup',
      'my password strength indicator is missing',
      'OTP is not arriving on mobile',
      'mera otp nahi aa raha',
      'password reset is not working',
    ];

    for (const text of cleanCases) {
      assert.equal(redactSensitiveData(text), text);
    }

    const result = redactSensitiveDataDetailed('The checkout button is slow');
    assert.deepEqual(result, {
      text: 'The checkout button is slow',
      redacted: false,
      count: 0,
      categories: [],
    });
  });

  it('handles non-string input safely', () => {
    assert.equal(redactSensitiveData(null), '');
    assert.deepEqual(redactSensitiveDataDetailed(undefined), {
      text: '',
      redacted: false,
      count: 0,
      categories: [],
    });
  });
});
