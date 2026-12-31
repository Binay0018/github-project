/**
 * Safe, user-facing error wrapper for Gemini failures.
 * Raw provider errors are kept only as `cause` for server-side diagnostics and
 * are never returned to chat clients.
 */
export class GeminiServiceError extends Error {
  constructor(
    message,
    { code = 'AI_ERROR', statusCode = 502, retryable = false, cause } = {}
  ) {
    super(message, cause ? { cause } : undefined);
    this.name = 'GeminiServiceError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}

function extractStatus(error) {
  const candidates = [
    error?.statusCode,
    error?.status,
    error?.response?.status,
    error?.error?.code,
  ];

  for (const value of candidates) {
    const status = Number(value);
    if (Number.isInteger(status) && status >= 400 && status < 600) {
      return status;
    }
  }

  const text = String(error?.message || '');
  const labelled = text.match(/\b(?:status|http)\D{0,12}(\d{3})\b/i);
  if (labelled) return Number(labelled[1]);

  const bare = text.match(/\b(401|403|404|429|500|502|503|504)\b/);
  return bare ? Number(bare[1]) : undefined;
}

export function classifyGeminiError(error) {
  if (error instanceof GeminiServiceError) {
    return {
      code: error.code,
      statusCode: error.statusCode,
      message: error.message,
      retryable: error.retryable,
    };
  }

  const status = extractStatus(error);
  const text = [
    error?.code,
    error?.message,
    error?.error?.status,
    error?.error?.message,
  ]
    .filter((value) => typeof value === 'string')
    .join(' ')
    .toLowerCase();

  if (
    status === 429 ||
    /resource_exhausted|quota|rate limit|too many requests/.test(text)
  ) {
    return {
      code: 'AI_QUOTA_EXCEEDED',
      statusCode: 429,
      message:
        'AI service quota or rate limit reached. Please try again later. No report was saved.',
      retryable: false,
    };
  }

  if (
    status === 401 ||
    status === 403 ||
    /api key not valid|invalid api key|unauthenticated|permission denied/.test(
      text
    )
  ) {
    return {
      code: 'AI_AUTH_FAILED',
      statusCode: 502,
      message:
        'AI service authentication failed. Check GEMINI_API_KEY in .env. No report was saved.',
      retryable: false,
    };
  }

  if (
    status === 404 ||
    /model.*(?:not found|unavailable|does not exist)/.test(text)
  ) {
    return {
      code: 'AI_MODEL_UNAVAILABLE',
      statusCode: 502,
      message:
        'AI model is unavailable or invalid. Check GEMINI_CHAT_MODEL in .env. No report was saved.',
      retryable: false,
    };
  }

  const networkCode =
    typeof error?.code === 'string'
      ? error.code.toUpperCase()
      : '';
  const isNetworkError = [
    'ECONNRESET',
    'ETIMEDOUT',
    'ENOTFOUND',
    'EAI_AGAIN',
    'ECONNREFUSED',
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_SOCKET',
  ].includes(networkCode);

  if (
    (status >= 500 && status < 600) ||
    isNetworkError ||
    /timeout|timed out|fetch failed|network error|socket hang up/.test(text)
  ) {
    return {
      code: 'AI_UNAVAILABLE',
      statusCode: 503,
      message:
        'AI service is temporarily unavailable. Please try again later. No report was saved.',
      retryable: true,
    };
  }

  return {
    code: 'AI_ERROR',
    statusCode: 502,
    message: 'AI triage failed. Please try again later. No report was saved.',
    retryable: false,
  };
}

export function toGeminiServiceError(error) {
  if (error instanceof GeminiServiceError) return error;
  const info = classifyGeminiError(error);
  return new GeminiServiceError(info.message, {
    code: info.code,
    statusCode: info.statusCode,
    retryable: info.retryable,
    cause: error,
  });
}

export function isRetryableGeminiError(error) {
  return classifyGeminiError(error).retryable;
}
