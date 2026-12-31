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

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const createdSessionIds = new Set();
const createdReportIds = new Set();
const aiCalls = [];
let syncCalls = 0;
let analyzeImpl;
let app;

function buildApp() {
  const instance = express();
  instance.use(express.json());
  instance.locals.analyzeConversation = async (messages, followUpCount) => {
    aiCalls.push({
      messages: JSON.parse(JSON.stringify(messages)),
      followUpCount,
    });
    return analyzeImpl(messages, followUpCount);
  };
  instance.locals.syncReportToGitHub = async () => {
    syncCalls += 1;
    throw new Error('GitHub sync must not be called for low-confidence reports.');
  };
  instance.use('/api/chat', chatRoutes);
  instance.use(errorHandler);
  return instance;
}

function trackResponse(body) {
  if (body?.sessionId) createdSessionIds.add(body.sessionId);
  if (body?.report?.id) createdReportIds.add(body.report.id);
}

describe('Chat pipeline with live MongoDB (real test database)', () => {
  before(async () => {
    const sourceUri = env.mongodbTestUri || env.mongodbUri;
    const testUri = deriveTestMongoUri(sourceUri);
    await mongoose.connect(testUri, { serverSelectionTimeoutMS: 10000 });
    assert.ok(
      mongoose.connection.name.endsWith('_test'),
      `Refusing to run live chat test against non-test database: ${mongoose.connection.name}`
    );
    console.log(`Live MongoDB test database in use: ${mongoose.connection.name}`);
    app = buildApp();
  });

  after(async () => {
    if (mongoose.connection.readyState === 1) {
      if (createdSessionIds.size > 0) {
        await Conversation.deleteMany({
          sessionId: { $in: Array.from(createdSessionIds) },
        });
      }
      if (createdReportIds.size > 0) {
        await Report.deleteMany({ _id: { $in: Array.from(createdReportIds) } });
      }
    }
    await mongoose.disconnect();
  });

  it('rejects empty, invalid-session, and overlong messages without writing', async () => {
    const marker = `invalid-${crypto.randomUUID()}`;

    const emptyRes = await request(app).post('/api/chat').send({ message: '   ' });
    assert.equal(emptyRes.status, 400);

    const badSessionRes = await request(app)
      .post('/api/chat')
      .send({ message: `Login fails ${marker}`, sessionId: 'not-a-uuid' });
    assert.equal(badSessionRes.status, 400);

    const longRes = await request(app)
      .post('/api/chat')
      .send({ message: `${marker}${'x'.repeat(4001)}` });
    assert.equal(longRes.status, 400);

    assert.equal(
      await Conversation.countDocuments({
        'messages.content': { $regex: marker },
      }),
      0
    );
    assert.equal(aiCalls.length, 0);
  });

  it('redacts before AI/storage, follows up, then stores only redacted low-confidence data', async () => {
    analyzeImpl = async (_messages, followUpCount) => {
      if (followUpCount === 0) {
        return {
          intent: 'need_info',
          followUpQuestion: 'Which browser and version are you using?',
          confidence: 0.4,
        };
      }
      // Deliberately echo sensitive-looking values from the AI to verify
      // defense-in-depth redaction before Report persistence.
      return {
        intent: 'bug',
        title: 'Login fails with 500 error',
        summary:
          'User leak@example.com sees a 500 error after password=supersecret123 reset.',
        steps: ['Open login', 'Submit password=supersecret123'],
        expected: 'Dashboard loads',
        actual: '500 error',
        browser: 'Chrome 130',
        severity: 'high',
        component: 'auth',
        confidence: 0.42,
      };
    };

    const firstMessage =
      'My email is alice@example.com and my password is SuperSecret123! OTP 482910. Login shows 500.';
    const firstRes = await request(app)
      .post('/api/chat')
      .send({ message: firstMessage });

    assert.equal(firstRes.status, 200);
    trackResponse(firstRes.body);

    assert.match(firstRes.body.sessionId, UUID_V4_REGEX);
    assert.equal(firstRes.body.status, 'active');
    assert.equal(firstRes.body.followUpCount, 1);
    assert.equal(firstRes.body.maxFollowUps, 3);
    assert.equal(firstRes.body.redaction.applied, true);
    assert.ok(firstRes.body.redaction.categories.includes('email'));
    assert.ok(firstRes.body.redaction.categories.includes('otp'));
    assert.ok(firstRes.body.redaction.categories.includes('secret'));
    assert.equal(firstRes.body.warnings.length, 1);

    const firstStoredUserMessage = firstRes.body.messages[0];
    assert.equal(firstStoredUserMessage.role, 'user');
    assert.equal(firstStoredUserMessage.redacted, true);
    assert.match(firstStoredUserMessage.content, /\[REDACTED_EMAIL\]/);
    assert.match(firstStoredUserMessage.content, /\[REDACTED_SECRET\]/);
    assert.doesNotMatch(
      firstStoredUserMessage.content,
      /alice@example\.com|SuperSecret123|482910/
    );

    assert.equal(aiCalls.length, 1);
    assert.equal(aiCalls[0].followUpCount, 0);
    assert.doesNotMatch(
      JSON.stringify(aiCalls[0].messages),
      /alice@example\.com|SuperSecret123|482910/
    );

    const sessionId = firstRes.body.sessionId;
    const conversationAfterFirst = await Conversation.findOne({ sessionId }).lean();
    assert.ok(conversationAfterFirst);
    assert.equal(conversationAfterFirst.messages.length, 2);
    const firstDbText = conversationAfterFirst.messages
      .map((m) => m.content)
      .join('\n');
    assert.doesNotMatch(firstDbText, /alice@example\.com|SuperSecret123|482910/);

    const secondMessage =
      'Mera OTP 991122 hai aur mera password HinglishSecret456 hai. Browser Chrome 130.';
    const secondRes = await request(app)
      .post('/api/chat')
      .send({ message: secondMessage, sessionId });

    assert.equal(secondRes.status, 200);
    trackResponse(secondRes.body);

    assert.equal(secondRes.body.sessionId, sessionId);
    assert.equal(secondRes.body.status, 'needs_review');
    assert.equal(secondRes.body.followUpCount, 1);
    assert.equal(secondRes.body.report.status, 'pending_review');
    assert.equal(secondRes.body.report.confidence, 0.42);
    assert.equal(secondRes.body.report.issueNumber, null);
    assert.equal(syncCalls, 0);

    const secondUserMessage = secondRes.body.messages[2];
    assert.equal(secondUserMessage.redacted, true);
    assert.doesNotMatch(
      secondUserMessage.content,
      /991122|HinglishSecret456/
    );
    assert.match(secondUserMessage.content, /\[REDACTED_SECRET\]/);

    assert.equal(aiCalls.length, 2);
    assert.doesNotMatch(
      JSON.stringify(aiCalls[1].messages),
      /alice@example\.com|SuperSecret123|482910|991122|HinglishSecret456/
    );

    const storedConversation = await Conversation.findOne({ sessionId }).lean();
    assert.equal(storedConversation.status, 'needs_review');
    assert.equal(storedConversation.messages.length, 4);
    const allMessageText = storedConversation.messages
      .map((m) => m.content)
      .join('\n');
    assert.doesNotMatch(
      allMessageText,
      /alice@example\.com|SuperSecret123|482910|991122|HinglishSecret456|leak@example\.com|supersecret123/
    );

    const reportCount = await Report.countDocuments({
      conversationId: storedConversation._id,
    });
    assert.equal(reportCount, 1);
    const storedReport = await Report.findOne({
      conversationId: storedConversation._id,
    }).lean();
    const reportText = JSON.stringify(storedReport);
    assert.doesNotMatch(
      reportText,
      /alice@example\.com|SuperSecret123|482910|991122|HinglishSecret456|leak@example\.com|supersecret123/
    );
    assert.match(storedReport.extracted.summary, /\[REDACTED_EMAIL\]/);
    assert.equal(storedReport.reviewReason, 'low_confidence');

    const getRes = await request(app).get(`/api/chat/${sessionId}`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.followUpCount, 1);
    assert.equal(getRes.body.maxFollowUps, 3);
    assert.equal(getRes.body.messages.length, 4);
    assert.doesNotMatch(
      JSON.stringify(getRes.body.messages),
      /alice@example\.com|SuperSecret123|482910|991122|HinglishSecret456/
    );

    // A submitted/review ticket must not accept extra AI turns or create more reports.
    const callsBeforeClosed = aiCalls.length;
    const closedRes = await request(app)
      .post('/api/chat')
      .send({ message: 'One more thing', sessionId });
    assert.equal(closedRes.status, 200);
    assert.equal(closedRes.body.status, 'needs_review');
    assert.equal(closedRes.body.followUpCount, 1);
    assert.equal(closedRes.body.messages.at(-1).content.includes('already submitted'), true);
    assert.equal(aiCalls.length, callsBeforeClosed);
    assert.equal(
      await Report.countDocuments({ conversationId: storedConversation._id }),
      1
    );
  });

  it('rate limits chat requests with HTTP 429', async () => {
    const statuses = [];
    let lastBody = null;

    for (let i = 0; i < 25; i += 1) {
      const res = await request(app).post('/api/chat').send({});
      statuses.push(res.status);
      if (res.status === 429) lastBody = res.body;
    }

    assert.ok(statuses.includes(429), `Expected a 429, got: ${statuses.join(',')}`);
    assert.notEqual(statuses[0], 429);
    assert.match(lastBody.error, /Too many messages/);
  });
});
