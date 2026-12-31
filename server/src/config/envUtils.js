const PLACEHOLDER_VALUES = new Set([
  'your_gemini_api_key_here',
  'your_github_pat_here',
  'your_github_username_or_org',
  'your_target_repo',
  'your_webhook_secret_here',
  'change_this_to_a_long_random_secret',
  'change_this_password',
]);

export function readString(raw, fallback = '') {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  return trimmed || fallback;
}

export function readNumber(
  raw,
  fallback,
  { key = 'value', min = -Infinity, max = Infinity, integer = false } = {}
) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return fallback;
  }

  const value = Number(String(raw).trim());
  const inRange = value >= min && value <= max;
  const valid =
    Number.isFinite(value) &&
    inRange &&
    (!integer || Number.isInteger(value));

  if (!valid) {
    const kind = integer ? 'an integer' : 'a finite number';
    const lower = Number.isFinite(min) ? ` >= ${min}` : '';
    const upper = Number.isFinite(max) ? ` <= ${max}` : '';
    const bounds = lower || upper ? ` with${lower}${upper}` : '';
    throw new Error(`${key} must be ${kind}${bounds}.`);
  }

  return value;
}

export function normalizeOrigin(raw, fallback) {
  const value = readString(raw, fallback);
  return value.replace(/\/+$/, '');
}

export function isPlaceholderValue(raw) {
  if (typeof raw !== 'string') return true;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return true;
  if (PLACEHOLDER_VALUES.has(normalized)) return true;
  if (/^your_.*_here$/.test(normalized)) return true;
  if (normalized.startsWith('change_this')) return true;
  return false;
}

export function envValueStatus(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return 'missing';
  }
  return isPlaceholderValue(String(raw)) ? 'placeholder' : 'set';
}
