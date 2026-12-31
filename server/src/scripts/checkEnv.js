import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';
import { envValueStatus } from '../config/envUtils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_ENV_PATH = path.resolve(__dirname, '../../../.env');

const REQUIRED_RUNTIME_KEYS = [
  'MONGODB_URI',
  'JWT_SECRET',
  'ADMIN_EMAIL',
  'ADMIN_PASSWORD',
];

const AI_KEYS = [
  'GEMINI_API_KEY',
  'GEMINI_CHAT_MODEL',
  'GEMINI_EMBEDDING_MODEL',
];

const GITHUB_KEYS = [
  'GITHUB_TOKEN',
  'GITHUB_OWNER',
  'GITHUB_REPO',
  'GITHUB_WEBHOOK_SECRET',
];

let failures = 0;

function checkGroup(keys, missingLevel) {
  for (const key of keys) {
    const status = envValueStatus(process.env[key]);
    if (status === 'set') {
      console.log(`[OK]   ${key} is set`);
    } else {
      if (missingLevel === 'FAIL') failures += 1;
      const label = status === 'placeholder' ? 'is still a placeholder' : 'is missing';
      console.log(`[${missingLevel === 'FAIL' ? 'FAIL' : 'WARN'}] ${key} ${label}`);
    }
  }
}

console.log('Environment readiness check (secret values are never printed)');
console.log(`[OK]   .env file ${fs.existsSync(ROOT_ENV_PATH) ? 'found' : 'not found'}`);
if (!fs.existsSync(ROOT_ENV_PATH)) failures += 1;

console.log('\nRuntime');
checkGroup(REQUIRED_RUNTIME_KEYS, 'FAIL');

console.log('\nGemini (needed for live AI and duplicate phases)');
checkGroup(AI_KEYS, 'WARN');

console.log('\nGitHub (needed for live issue, duplicate, and webhook phases)');
checkGroup(GITHUB_KEYS, 'WARN');

console.log('\nActive non-secret configuration');
console.log(`Chat model (from .env): ${env.geminiChatModel || '(not set)'}`);
console.log(`Embedding model (from .env): ${env.geminiEmbeddingModel || '(not set)'}`);
console.log(`Embedding dimensions: ${env.geminiEmbeddingDimensions}`);
console.log(`Max follow-ups (fixed): ${env.maxFollowUps}`);
console.log(`Confidence threshold: ${env.confidenceThreshold}`);
console.log(`Duplicate review threshold: ${env.duplicateReviewThreshold}`);
console.log(`Duplicate auto-link threshold: ${env.duplicateAutoLinkThreshold}`);
console.log(`Audit sample rate: ${env.auditSampleRate}`);

const aiReady = AI_KEYS.every((key) => envValueStatus(process.env[key]) === 'set');
const githubReady = GITHUB_KEYS.every(
  (key) => envValueStatus(process.env[key]) === 'set'
);

console.log(`\nLive AI ready: ${aiReady ? 'yes' : 'no'}`);
console.log(`Live GitHub ready: ${githubReady ? 'yes' : 'no'}`);
console.log(
  failures === 0
    ? '\nResult: setup configuration is valid. Live integrations with placeholders remain disabled until real values are added to .env.'
    : `\nResult: ${failures} required runtime setting(s) need attention.`
);

process.exitCode = failures > 0 ? 1 : 0;
