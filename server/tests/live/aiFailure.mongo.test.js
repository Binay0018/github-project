import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { env } from '../../src/config/env.js';
import { deriveTestMongoUri } from '../../src/config/testDb.js';
import chatRoutes from '../../src/routes/chat.routes.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { Conversation } from '../../src/models/Conversation.js';
import { Report } from '../../src/models/Report.js';
import { GeminiServiceError } from '../../src/services/geminiErrors.js';

const createdSessionIds = new Set();
let app;
let nextAnalyzeError;

function buildApp() {
  const instance = express();
  instance.use(express.json());
  instance.locals.analyzeConversation = async () => {
    throw nextAnalyzeError;
  };
  instance.locals.syncReportToGitHub = async () => {
    throw new Error('GitHub sync must not run when AI fails.');
  };
  instance.use('/api/chat', chatRoutes);
  instance.use(errorHandler);
  return instance;
}

describe('AI failure persistence safety with live MongoDB (real test database)', () => {
  before(async () => {
    const sourceUri = env.mongodbTestUri || env.mongodbUri;
    const testUri = deriveTestMongoUri(sourceUri);
    await mongoose.connect(testUri, { serverSelectionTimeoutMS: 10000 });
    assert.ok(
      mongoose.connection.name.endsWith('_test'),
      `Refusing to run live AI failure test against non-test database: ${mongoose.connection.name}`
    );
    console.log(
      `Live MongoDB test database in use: ${mongoose.connection.name}`
    );
    app = buildApp();
  });

  after(async () => {
    if (mongoose.connection.readyState === 1 && createdSessionIds.size > 0) {
      await Conversation.deleteMany({
        sessionId: { $in: Array.from(createdSessionIds) },
      });
    }
    await mongoose.disconnect();
  });

  it('saves no conversation or report when Gemini quota fails on a new chat', async () => {
    nextAnalyzeError = new GeminiServiceError(
      'AI service quota or rate limit reached. Please try again later. No report was saved.',
      { code: 'AI_QUOTA_EXCEEDED', statusCode: 429 }
    );

    const marker = `quota-new-${crypto.randomUUID()}`;
    assert.equal(
      await Conversation.countDocuments({
        'messages.content': { $regex: marker },
      }),
      0
    );
    assert.equal(
      await Report.countDocuments({ 'extracted.summary': { $regex: marker } }),
      0
    );

    const res = await request(app)
      .post('/api/chat')
      .send({ message: `Login broken ${marker}` });

    assert.equal(res.status, 429);
    assert.equal(res.body.code, 'AI_QUOTA_EXCEEDED');
    assert.match(res.body.error, /quota or rate limit/i);
    assert.match(res.body.error, /No report was saved/);

    assert.equal(
      await Conversation.countDocuments({
        'messages.content': { $regex: marker },
      }),
      0
    );
    assert.equal(
      await Report.countDocuments({ 'extracted.summary': { $regex: marker } }),
      0
    );
  });

  it('leaves an existing active conversation unchanged when AI fails', async () => {
    const sessionId = crypto.randomUUID();
    createdSessionIds.add(sessionId);
    const initialMessages = [
      { role: 'user', content: 'Initial bug details', redacted: false },
      { role: 'assistant', content: 'Which browser are you using?' },
    ];
    await Conversation.create({
      sessionId,
      messages: initialMessages,
      followUpCount: 1,
      status: 'active',
    });
    const existing = await Conversation.findOne({ sessionId }).lean();
    const reportCountBefore = await Report.countDocuments({
      conversationId: existing._id,
    });

    nextAnalyzeError = new GeminiServiceError(
      'AI returned an invalid or incomplete response. Please try again. No report was saved.',
      { code: 'AI_INVALID_RESPONSE', statusCode: 502 }
    );

    const res = await request(app)
      .post('/api/chat')
      .send({ message: 'Chrome 131 on Windows', sessionId });

    assert.equal(res.status, 502);
    assert.equal(res.body.code, 'AI_INVALID_RESPONSE');
    assert.match(res.body.error, /No report was saved/);

    const stored = await Conversation.findOne({ sessionId }).lean();
    assert.ok(stored);
    assert.equal(stored.status, 'active');
    assert.equal(stored.followUpCount, 1);
    assert.equal(stored.messages.length, 2);
    assert.equal(stored.messages[0].content, initialMessages[0].content);
    assert.equal(stored.messages[1].content, initialMessages[1].content);
    assert.equal(stored.reportId, null);
    assert.equal(
      await Report.countDocuments({ conversationId: existing._id }),
      reportCountBefore
    );
  });
});
