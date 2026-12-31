import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  GeminiServiceError,
  classifyGeminiError,
  isRetryableGeminiError,
  toGeminiServiceError,
} from '../src/services/geminiErrors.js';

describe('Gemini error classification', () => {
  it('maps quota/429 errors to a clear non-retryable quota error', () => {
    const raw = Object.assign(
      new Error('got status: 429 Too Many Requests. Quota exceeded'),
      { status: 429 }
    );
    const info = classifyGeminiError(raw);

    assert.equal(info.code, 'AI_QUOTA_EXCEEDED');
    assert.equal(info.statusCode, 429);
    assert.equal(info.retryable, false);
    assert.match(info.message, /quota|rate limit/i);
    assert.match(info.message, /No report was saved/);
    assert.equal(isRetryableGeminiError(raw), false);

    const wrapped = toGeminiServiceError(raw);
    assert.ok(wrapped instanceof GeminiServiceError);
    assert.equal(wrapped.code, 'AI_QUOTA_EXCEEDED');
    assert.equal(wrapped.statusCode, 429);
    assert.equal(wrapped.cause, raw);
  });

  it('maps authentication failures without exposing provider text', () => {
    const raw = Object.assign(new Error('API key not valid: SECRET_VALUE'), {
      status: 400,
      code: 'API_KEY_INVALID',
    });
    const info = classifyGeminiError(raw);

    assert.equal(info.code, 'AI_AUTH_FAILED');
    assert.equal(info.statusCode, 502);
    assert.equal(info.retryable, false);
    assert.match(info.message, /GEMINI_API_KEY/);
    assert.doesNotMatch(info.message, /SECRET_VALUE/);
  });

  it('maps missing models and transient outages appropriately', () => {
    const missingModel = classifyGeminiError(
      Object.assign(new Error('models/unknown is not found'), { status: 404 })
    );
    assert.equal(missingModel.code, 'AI_MODEL_UNAVAILABLE');
    assert.match(missingModel.message, /GEMINI_CHAT_MODEL/);

    const unavailable = classifyGeminiError(
      Object.assign(new Error('Service Unavailable'), { status: 503 })
    );
    assert.equal(unavailable.code, 'AI_UNAVAILABLE');
    assert.equal(unavailable.statusCode, 503);
    assert.equal(unavailable.retryable, true);
    assert.equal(isRetryableGeminiError({ status: 503 }), true);

    const timeout = classifyGeminiError(
      Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })
    );
    assert.equal(timeout.code, 'AI_UNAVAILABLE');
    assert.equal(timeout.retryable, true);
  });

  it('falls back to a safe generic AI error', () => {
    const info = classifyGeminiError(new Error('unexpected SDK failure'));
    assert.equal(info.code, 'AI_ERROR');
    assert.equal(info.statusCode, 502);
    assert.equal(info.retryable, false);
    assert.match(info.message, /No report was saved/);
  });
});
