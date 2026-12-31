export function errorHandler(err, req, res, _next) {
  const status = err.statusCode || 500;
  const message = err.message || 'Internal Server Error';

  if (status >= 500) {
    console.error(`[ERROR] ${req.method} ${req.originalUrl}:`, err);
  }

  const payload = { error: message };
  if (typeof err.code === 'string' && err.code) {
    payload.code = err.code;
  }

  res.status(status).json(payload);
}
