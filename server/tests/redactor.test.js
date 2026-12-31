import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { redactSensitiveData } from '../src/services/redactor.js';

describe('redactSensitiveData', () => {
  it('redacts emails, GitHub tokens, Gemini keys, and JWTs', () => {
    const input =
      'Contact user@example.com with ghp_1234567890abcdefghijklmnop, AIzaSyD1234567890abcdefghijk, and eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature123';
    const result = redactSensitiveData(input);

    assert.match(result, /\[REDACTED_EMAIL\]/);
    assert.match(result, /\[REDACTED_GITHUB_TOKEN\]/);
    assert.match(result, /\[REDACTED_API_KEY\]/);
    assert.match(result, /\[REDACTED_JWT\]/);
    assert.doesNotMatch(result, /user@example\.com/);
    assert.doesNotMatch(result, /ghp_/);
  });

  it('redacts key=value and natural English password phrases', () => {
    assert.equal(
      redactSensitiveData('password=mysecret123'),
      'password=[REDACTED_SECRET]'
    );
    assert.equal(
      redactSensitiveData('my password is abc123'),
      'my password is [REDACTED_SECRET]'
    );
    assert.equal(
      redactSensitiveData('my password is: abc123'),
      'my password is: [REDACTED_SECRET]'
    );
    assert.equal(
      redactSensitiveData('pwd - abc123'),
      'pwd - [REDACTED_SECRET]'
    );
  });

  it('redacts Hinglish password phrases', () => {
    assert.equal(
      redactSensitiveData('mera password abc123 hai'),
      'mera password [REDACTED_SECRET] hai'
    );
    assert.equal(
      redactSensitiveData('mera password hai abc123'),
      'mera password hai [REDACTED_SECRET]'
    );
    assert.equal(
      redactSensitiveData('password xyz789 hai bhai'),
      'password [REDACTED_SECRET] hai bhai'
    );
  });

  it('does NOT redact normal bug descriptions mentioning password', () => {
    const normal1 = 'password reset is not working on Chrome';
    const normal2 = 'my password is not working after the update';
    const normal3 = 'forgot password link gives 404';
    const normal4 = 'password is incorrect';
    const normal5 = 'mera password change nahi ho raha';

    assert.equal(redactSensitiveData(normal1), normal1);
    assert.equal(redactSensitiveData(normal2), normal2);
    assert.equal(redactSensitiveData(normal3), normal3);
    assert.equal(redactSensitiveData(normal4), normal4);
    assert.equal(redactSensitiveData(normal5), normal5);
  });

  it('redacts OTP and PIN phrases without touching normal OTP bug descriptions', () => {
    assert.equal(
      redactSensitiveData('my otp is 482910'),
      'my otp is [REDACTED_SECRET]'
    );
    assert.equal(
      redactSensitiveData('otp=991122'),
      'otp=[REDACTED_SECRET]'
    );
    assert.equal(
      redactSensitiveData('mera otp 482910 hai'),
      'mera otp [REDACTED_SECRET] hai'
    );
    assert.equal(
      redactSensitiveData('OTP is not arriving on mobile'),
      'OTP is not arriving on mobile'
    );
    assert.equal(
      redactSensitiveData('mera otp nahi aa raha'),
      'mera otp nahi aa raha'
    );
  });
});
