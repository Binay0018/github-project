import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load .env from project root (one level above server/)
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

export const env = {
  port: Number(process.env.PORT) || 5000,
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  mongodbUri: process.env.MONGODB_URI || 'mongodb://localhost:27017/ai-bug-router',

  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiChatModel: process.env.GEMINI_CHAT_MODEL || 'gemini-3.8-flash',
  geminiEmbeddingModel: process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-2',

  githubToken: process.env.GITHUB_TOKEN || '',
  githubOwner: process.env.GITHUB_OWNER || '',
  githubRepo: process.env.GITHUB_REPO || '',
  githubWebhookSecret: process.env.GITHUB_WEBHOOK_SECRET || '',

  confidenceThreshold: Number(process.env.CONFIDENCE_THRESHOLD) || 0.75,
  duplicateThreshold: Number(process.env.DUPLICATE_SIMILARITY_THRESHOLD) || 0.82,
  auditSampleRate: Number(process.env.AUDIT_SAMPLE_RATE) || 0.15,

  jwtSecret: process.env.JWT_SECRET || 'dev-secret-change-in-production',
};
