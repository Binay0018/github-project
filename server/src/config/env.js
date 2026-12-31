import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  normalizeOrigin,
  readNumber,
  readString,
} from './envUtils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load .env from project root (one level above server/)
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const hasExplicitReviewThreshold =
  typeof process.env.DUPLICATE_REVIEW_THRESHOLD === 'string' &&
  process.env.DUPLICATE_REVIEW_THRESHOLD.trim() !== '';
const duplicateReviewThreshold = readNumber(
  hasExplicitReviewThreshold
    ? process.env.DUPLICATE_REVIEW_THRESHOLD
    : process.env.DUPLICATE_SIMILARITY_THRESHOLD,
  0.82,
  {
    key: hasExplicitReviewThreshold
      ? 'DUPLICATE_REVIEW_THRESHOLD'
      : 'DUPLICATE_SIMILARITY_THRESHOLD',
    min: 0,
    max: 1,
  }
);
const duplicateAutoLinkThreshold = readNumber(
  process.env.DUPLICATE_AUTO_LINK_THRESHOLD,
  0.93,
  { key: 'DUPLICATE_AUTO_LINK_THRESHOLD', min: 0, max: 1 }
);

if (duplicateAutoLinkThreshold < duplicateReviewThreshold) {
  throw new Error(
    'DUPLICATE_AUTO_LINK_THRESHOLD must be greater than or equal to DUPLICATE_REVIEW_THRESHOLD.'
  );
}

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: readNumber(process.env.PORT, 5000, {
    key: 'PORT',
    integer: true,
    min: 1,
    max: 65535,
  }),
  clientUrl: normalizeOrigin(process.env.CLIENT_URL, 'http://localhost:5173'),
  mongodbUri: readString(
    process.env.MONGODB_URI,
    'mongodb://localhost:27017/ai-bug-router'
  ),
  mongodbTestUri: readString(process.env.MONGODB_TEST_URI),

  geminiApiKey: readString(process.env.GEMINI_API_KEY),
  // Model names come only from .env; there are no hardcoded model fallbacks.
  geminiChatModel: readString(process.env.GEMINI_CHAT_MODEL),
  geminiEmbeddingModel: readString(process.env.GEMINI_EMBEDDING_MODEL),
  geminiEmbeddingDimensions: readNumber(
    process.env.GEMINI_EMBEDDING_DIMENSIONS,
    768,
    { key: 'GEMINI_EMBEDDING_DIMENSIONS', integer: true, min: 128, max: 3072 }
  ),
  maxFollowUps: 3,
  promptVersion: 'support-triage-v1',

  githubToken: readString(process.env.GITHUB_TOKEN),
  githubOwner: readString(process.env.GITHUB_OWNER),
  githubRepo: readString(process.env.GITHUB_REPO),
  githubWebhookSecret: readString(process.env.GITHUB_WEBHOOK_SECRET),

  confidenceThreshold: readNumber(process.env.CONFIDENCE_THRESHOLD, 0.75, {
    key: 'CONFIDENCE_THRESHOLD',
    min: 0,
    max: 1,
  }),
  // Backwards-compatible alias for the lower (review/comparison) threshold.
  duplicateThreshold: duplicateReviewThreshold,
  duplicateReviewThreshold,
  duplicateAutoLinkThreshold,
  auditSampleRate: readNumber(process.env.AUDIT_SAMPLE_RATE, 0.15, {
    key: 'AUDIT_SAMPLE_RATE',
    min: 0,
    max: 1,
  }),

  // Admin Auth
  jwtSecret: process.env.JWT_SECRET || 'dev-secret-change-in-production',
  adminEmail: process.env.ADMIN_EMAIL || '',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  authCookieName: process.env.AUTH_COOKIE_NAME || 'admin_token',
  authCookieSecure:
    process.env.AUTH_COOKIE_SECURE !== undefined
      ? process.env.AUTH_COOKIE_SECURE === 'true'
      : process.env.NODE_ENV === 'production',
  authCookieSameSite: process.env.AUTH_COOKIE_SAME_SITE || 'lax',
  authCookieDomain: process.env.AUTH_COOKIE_DOMAIN || undefined,
  authTokenExpiresIn: process.env.AUTH_TOKEN_EXPIRES_IN || '1d',
  authLoginRateLimit: readNumber(process.env.AUTH_LOGIN_RATE_LIMIT, 10, {
    key: 'AUTH_LOGIN_RATE_LIMIT',
    integer: true,
    min: 1,
  }),

  // Component -> GitHub Assignee mapping (from env, never hardcoded)
  assignees: {
    auth: process.env.AUTH_ASSIGNEE || '',
    ui: process.env.UI_ASSIGNEE || '',
    api: process.env.API_ASSIGNEE || '',
    payments: process.env.PAYMENTS_ASSIGNEE || '',
    other: process.env.OTHER_ASSIGNEE || '',
  },
};
