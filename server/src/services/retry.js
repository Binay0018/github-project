/**
 * Retries an async operation with exponential backoff and jitter
 * for transient network or 429/5xx API errors.
 */
export async function withRetry(fn, options = {}) {
  const {
    maxAttempts = 3,
    baseDelayMs = 400,
    shouldRetry = defaultShouldRetry,
  } = options;

  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt === maxAttempts || !shouldRetry(err)) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 150);
      const delay = baseDelayMs * 2 ** (attempt - 1) + jitter;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

function defaultShouldRetry(err) {
  const status = err?.status || err?.statusCode || err?.response?.status;
  if (status === 429 || (status >= 500 && status < 600)) {
    return true;
  }
  const code = err?.code;
  return ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN'].includes(code);
}
