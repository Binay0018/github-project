import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env.js';
import { envValueStatus } from '../config/envUtils.js';
import { withRetry } from './retry.js';
import {
  GeminiServiceError,
  classifyGeminiError,
} from './geminiErrors.js';
import { redactSensitiveData } from './redactor.js';

const MAX_EMBEDDING_INPUT_CHARS = 8000;

function embeddingError(message, { code, statusCode = 502, retryable = false, cause } = {}) {
  return new GeminiServiceError(message, {
    code: code || 'EMBEDDING_ERROR',
    statusCode,
    retryable,
    cause,
  });
}

export function isEmbeddingConfigured() {
  return (
    envValueStatus(env.geminiApiKey) === 'set' &&
    envValueStatus(env.geminiEmbeddingModel) === 'set'
  );
}

function getEmbeddingClient() {
  if (!isEmbeddingConfigured()) {
    throw embeddingError(
      'Embedding service is not configured. Set GEMINI_API_KEY and GEMINI_EMBEDDING_MODEL in .env.',
      { code: 'EMBEDDING_NOT_CONFIGURED', statusCode: 503 }
    );
  }
  return new GoogleGenAI({ apiKey: env.geminiApiKey });
}

function toEmbeddingServiceError(error) {
  if (error instanceof GeminiServiceError && error.code.startsWith('EMBEDDING_')) {
    return error;
  }
  if (error instanceof GeminiServiceError && error.code === 'AI_NOT_CONFIGURED') {
    return embeddingError(
      'Embedding service is not configured. Set GEMINI_API_KEY and GEMINI_EMBEDDING_MODEL in .env.',
      { code: 'EMBEDDING_NOT_CONFIGURED', statusCode: 503, cause: error }
    );
  }

  const classified = classifyGeminiError(error);
  const mapping = {
    AI_QUOTA_EXCEEDED: {
      code: 'EMBEDDING_QUOTA_EXCEEDED',
      statusCode: 429,
      message: 'Embedding service quota or rate limit reached. Please try again later.',
    },
    AI_AUTH_FAILED: {
      code: 'EMBEDDING_AUTH_FAILED',
      statusCode: 502,
      message: 'Embedding service authentication failed. Check GEMINI_API_KEY in .env.',
    },
    AI_MODEL_UNAVAILABLE: {
      code: 'EMBEDDING_MODEL_UNAVAILABLE',
      statusCode: 502,
      message:
        'Embedding model is unavailable or invalid. Check GEMINI_EMBEDDING_MODEL in .env.',
    },
    AI_UNAVAILABLE: {
      code: 'EMBEDDING_UNAVAILABLE',
      statusCode: 503,
      message: 'Embedding service is temporarily unavailable. Please try again later.',
    },
  };
  const mapped = mapping[classified.code] || {
    code: 'EMBEDDING_ERROR',
    statusCode: classified.statusCode || 502,
    message: 'Embedding generation failed. Please try again later.',
  };

  return embeddingError(mapped.message, {
    code: mapped.code,
    statusCode: mapped.statusCode,
    retryable: classified.retryable,
    cause: error,
  });
}

export function isRetryableEmbeddingError(error) {
  if (error instanceof GeminiServiceError) return error.retryable;
  return classifyGeminiError(error).retryable;
}

/**
 * Redacts and truncates text before it is stored or sent for embedding.
 * Hidden HTML markers are removed so internal idempotency keys do not affect
 * semantic similarity.
 */
export function prepareEmbeddingText(text, maxChars = MAX_EMBEDDING_INPUT_CHARS) {
  if (typeof text !== 'string') return '';
  const withoutMarkers = text.replace(/<!--[\s\S]*?-->/g, ' ');
  const redacted = redactSensitiveData(withoutMarkers);
  return redacted.replace(/\s+/g, ' ').trim().slice(0, maxChars);
}

export function hashEmbeddingText(textSnapshot) {
  return crypto
    .createHash('sha256')
    .update(String(textSnapshot || ''))
    .digest('hex');
}

export function extractEmbeddingValues(response) {
  const values =
    response?.embeddings?.[0]?.values ??
    response?.embedding?.values ??
    response?.embeddings?.values;

  const expectedDimensions = env.geminiEmbeddingDimensions;
  if (
    !Array.isArray(values) ||
    values.length !== expectedDimensions ||
    !values.every((value) => typeof value === 'number' && Number.isFinite(value))
  ) {
    throw embeddingError(
      'Embedding service returned an invalid response. Expected a numeric vector.',
      { code: 'EMBEDDING_INVALID_RESPONSE', statusCode: 502 }
    );
  }
  return values;
}

export async function embedText(text, options = {}) {
  const prepared = prepareEmbeddingText(text);
  if (!prepared) {
    throw embeddingError('Cannot embed empty text.', {
      code: 'EMBEDDING_INVALID_INPUT',
      statusCode: 400,
    });
  }

  const client = options.client || getEmbeddingClient();
  let response;
  try {
    response = await withRetry(
      () =>
        client.models.embedContent({
          model: env.geminiEmbeddingModel,
          contents: prepared,
          config: {
            outputDimensionality: env.geminiEmbeddingDimensions,
          },
        }),
      {
        shouldRetry: (err) => isRetryableEmbeddingError(toEmbeddingServiceError(err)),
      }
    );
  } catch (err) {
    throw toEmbeddingServiceError(err);
  }

  return extractEmbeddingValues(response);
}
