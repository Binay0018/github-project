/**
 * Redacts emails, passwords, API keys, and tokens before storing in DB
 * or sending text to Gemini or GitHub.
 */

const NON_SECRET_WORDS =
  '(?:not|working|broken|invalid|incorrect|required|missing|wrong|expired|reset|change|blank|empty|hidden|forgot|forgotten|changed|updated|failing|failed|too|very|nahi|kaam|galat|hai)\\b';

const REDACTION_PATTERNS = [
  // Email addresses
  {
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED_EMAIL]',
  },
  // GitHub tokens (classic & fine-grained)
  {
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
    replacement: '[REDACTED_GITHUB_TOKEN]',
  },
  {
    regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    replacement: '[REDACTED_GITHUB_TOKEN]',
  },
  // Google / Gemini API keys
  {
    regex: /\bAIza[0-9A-Za-z_-]{20,}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  // OpenAI / Stripe / generic sk- or pk- style keys
  {
    regex: /\b(?:sk|pk)_(?:live|test|proj)?_?[A-Za-z0-9_-]{16,}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  // JWT tokens (header.payload.signature)
  {
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replacement: '[REDACTED_JWT]',
  },
  // Bearer tokens in text
  {
    regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi,
    replacement: 'Bearer [REDACTED_TOKEN]',
  },
  // Explicit key-value, dash, or "is" phrases:
  // e.g. password=abc123, "token": "xyz", pwd - abc123, my password is abc123, my password is: abc123
  {
    regex: new RegExp(
      `(["']?(?:password|passwd|pwd|secret|api_key|apikey|access_token|refresh_token|auth_token)["']?\\s*(?:[:=]|[-–—]|\\bis\\b\\s*[:=-]?)\\s*["']?)(?!${NON_SECRET_WORDS})([^\\s"',;}{]{3,})(["']?)`,
      'gi'
    ),
    replacement: '$1[REDACTED_SECRET]$3',
  },
  // Hinglish phrases:
  // e.g. "mera password abc123 hai", "mera password hai abc123", "meri pwd xyz123", "password abc123 hai"
  {
    regex: new RegExp(
      `(\\b(?:mera|meri)\\s+(?:password|passwd|pwd)\\s+(?:hai\\s+)?)(?!${NON_SECRET_WORDS})([^\\s"',;}{]{3,})(\\s+hai\\b)?`,
      'gi'
    ),
    replacement: '$1[REDACTED_SECRET]$3',
  },
  {
    regex: new RegExp(
      `(\\b(?:password|passwd|pwd)\\s+)(?!${NON_SECRET_WORDS})([^\\s"',;}{]{3,})(\\s+hai\\b)`,
      'gi'
    ),
    replacement: '$1[REDACTED_SECRET]$3',
  },
];

export function redactSensitiveData(text) {
  if (typeof text !== 'string') return '';

  let sanitized = text;
  for (const { regex, replacement } of REDACTION_PATTERNS) {
    sanitized = sanitized.replace(regex, replacement);
  }
  return sanitized;
}
