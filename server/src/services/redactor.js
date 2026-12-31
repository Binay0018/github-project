/**
 * Redacts emails, passwords, API keys, and tokens before storing in DB
 * or sending text to Gemini or GitHub.
 */

const NON_SECRET_WORDS =
  '(?:not|working|broken|invalid|incorrect|required|missing|wrong|expired|reset|change|blank|empty|hidden|forgot|forgotten|changed|updated|failing|failed|too|very|arriving|coming|loading|sent|received|nahi|kaam|galat|hai|aa|manager|field|strength|policy|hint|rules?|requirements?|validation|criteria|visibility|toggle|show|hide|page|screen|link|button|label|box|input|form|autofill)\\b';

const REDACTION_PATTERNS = [
  // Email addresses
  {
    category: 'email',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED_EMAIL]',
  },
  // GitHub tokens (classic & fine-grained)
  {
    category: 'github_token',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
    replacement: '[REDACTED_GITHUB_TOKEN]',
  },
  {
    category: 'github_token',
    regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    replacement: '[REDACTED_GITHUB_TOKEN]',
  },
  // Google / Gemini API keys
  {
    category: 'api_key',
    regex: /\bAIza[0-9A-Za-z_-]{20,}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  // OpenAI / Stripe / generic sk- or pk- style keys
  {
    category: 'api_key',
    regex: /\b(?:sk|pk)_(?:live|test|proj)?_?[A-Za-z0-9_-]{16,}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  // JWT tokens (header.payload.signature)
  {
    category: 'token',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replacement: '[REDACTED_JWT]',
  },
  // Bearer tokens in text
  {
    category: 'token',
    regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi,
    replacement: 'Bearer [REDACTED_TOKEN]',
  },
  // Explicit key-value, dash, or "is" phrases:
  // e.g. password=abc123, otp=123456, my password is: abc123, my otp is 482910
  {
    category: 'secret',
    regex: new RegExp(
      `(["']?(?:password|passwd|pwd|otp|pin|passcode|verification[ _]?code|secret|api_key|apikey|access_token|refresh_token|auth_token)["']?\\s*(?:[:=]|[-–—]|\\bis\\b\\s*[:=-]?)\\s*["']?)(?!${NON_SECRET_WORDS}|\\[REDACTED)([^\\s"',;}{]{3,})(["']?)`,
      'gi'
    ),
    replacement: '$1[REDACTED_SECRET]$3',
  },
  // Hinglish phrases:
  // e.g. "mera password abc123 hai", "mera otp 482910 hai", "mera password hai abc123"
  {
    category: 'secret',
    regex: new RegExp(
      `(\\b(?:mera|meri)\\s+(?:password|passwd|pwd|otp|pin|passcode)\\s+(?:hai\\s+)?)(?!${NON_SECRET_WORDS}|\\[REDACTED)([^\\s"',;}{]{3,})(\\s+hai\\b)?`,
      'gi'
    ),
    replacement: '$1[REDACTED_SECRET]$3',
  },
  {
    category: 'secret',
    regex: new RegExp(
      `(\\b(?:password|passwd|pwd|otp|pin|passcode)\\s+)(?!${NON_SECRET_WORDS}|\\[REDACTED)([^\\s"',;}{]{3,})(\\s+hai\\b)`,
      'gi'
    ),
    replacement: '$1[REDACTED_SECRET]$3',
  },
  // English/Hinglish possessive phrases without punctuation:
  // e.g. "my password abc123", "my otp 482910", "meri otp 482910"
  {
    category: 'secret',
    regex: new RegExp(
      `(\\b(?:my|mera|meri)\\s+(?:password|passwd|pwd|otp|pin|passcode|verification[ _]?code)\\s+(?:(?:is|hai)\\s*[:=-]?\\s*)?)(?!${NON_SECRET_WORDS}|\\[REDACTED|is\\b|hai\\b)([^\\s"',;}{]{3,})`,
      'gi'
    ),
    replacement: '$1[REDACTED_SECRET]',
  },
  // Hinglish "password hai <secret>" / "otp hai <secret>"
  {
    category: 'secret',
    regex: new RegExp(
      `(\\b(?:password|passwd|pwd|otp|pin|passcode|verification[ _]?code)\\s+hai\\s+)(?!${NON_SECRET_WORDS}|\\[REDACTED)([^\\s"',;}{]{3,})`,
      'gi'
    ),
    replacement: '$1[REDACTED_SECRET]',
  },
  // Bare numeric OTP / verification codes:
  // e.g. "OTP 482910", "mera OTP: 482910", "verification code 123456"
  {
    category: 'otp',
    regex: /\b((?:otp|verification[ _]?code|passcode)\s*(?:is|[:=-])?\s*)(\d{4,8})\b/gi,
    replacement: '$1[REDACTED_SECRET]',
  },
];

export function redactSensitiveDataDetailed(text) {
  if (typeof text !== 'string') {
    return { text: '', redacted: false, count: 0, categories: [] };
  }

  let sanitized = text;
  let count = 0;
  const categories = new Set();

  for (const { category, regex, replacement } of REDACTION_PATTERNS) {
    const before = sanitized;
    const matches = before.match(regex);
    if (!matches || matches.length === 0) continue;

    sanitized = before.replace(regex, replacement);
    if (sanitized !== before) {
      count += matches.length;
      if (category) categories.add(category);
    }
  }

  return {
    text: sanitized,
    redacted: count > 0,
    count,
    categories: Array.from(categories),
  };
}

export function redactSensitiveData(text) {
  return redactSensitiveDataDetailed(text).text;
}
