import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { Report } from '../src/models/Report.js';
import { Conversation } from '../src/models/Conversation.js';
import { verifyWebhookSignature } from '../src/services/webhook.service.js';

function signPayload(rawBody, secret) {
  const digest = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');
  return `sha256=${digest}`;
}

describe('GitHub webhooks & signature verification', () => {
  const originalSecret = env.githubWebhookSecret;
  const originalOwner = env.githubOwner;
  const originalRepo = env.githubRepo;
  const originalReportFindOne = Report.findOne;
  const originalConversationFindById = Conversation.findById;

  afterEach(() => {
    env.githubWebhookSecret = originalSecret;
    env.githubOwner = originalOwner;
    env.githubRepo = originalRepo;
    Report.findOne = originalReportFindOne;
    Conversation.findById = originalConversationFindById;
  });

  it('verifies valid HMAC SHA-256 signature and rejects invalid ones', () => {
    const body = Buffer.from('{"action":"closed"}', 'utf8');
    const sig = signPayload(body, 'my-webhook-secret');

    assert.equal(verifyWebhookSignature(body, sig, 'my-webhook-secret'), true);
    assert.equal(
      verifyWebhookSignature(body, 'sha256=deadbeef', 'my-webhook-secret'),
      false
    );
    assert.equal(verifyWebhookSignature(body, '', 'my-webhook-secret'), false);
  });

  it('rejects webhook requests with invalid signature (401)', async () => {
    env.githubWebhookSecret = 'test-secret';

    const res = await request(app)
      .post('/api/webhooks/github')
      .set('Content-Type', 'application/json')
      .set('x-github-event', 'issues')
      .set('x-hub-signature-256', 'sha256=invalid')
      .send(JSON.stringify({ action: 'closed' }));

    assert.equal(res.status, 401);
  });

  it('handles issues.closed and issues.reopened idempotently', async () => {
    env.githubWebhookSecret = 'test-secret';
    env.githubOwner = 'my-org';
    env.githubRepo = 'my-app';

    const reportDoc = {
      _id: '507f1f77bcf86cd799439031',
      conversationId: '507f1f77bcf86cd799439032',
      status: 'synced',
      github: {
        issueNumber: 101,
        issueUrl: 'https://github.com/my-org/my-app/issues/101',
        state: 'open',
      },
      save: async () => {},
    };

    const convDoc = {
      _id: '507f1f77bcf86cd799439032',
      status: 'submitted',
      notifications: [],
      save: async () => {},
    };

    Report.findOne = async () => reportDoc;
    Conversation.findById = async () => convDoc;

    const closedPayload = JSON.stringify({
      action: 'closed',
      repository: { name: 'my-app', owner: { login: 'my-org' } },
      issue: {
        number: 101,
        html_url: 'https://github.com/my-org/my-app/issues/101',
      },
    });

    const closeRes = await request(app)
      .post('/api/webhooks/github')
      .set('Content-Type', 'application/json')
      .set('x-github-event', 'issues')
      .set('x-hub-signature-256', signPayload(closedPayload, 'test-secret'))
      .send(closedPayload);

    assert.equal(closeRes.status, 200);
    assert.equal(reportDoc.status, 'closed');
    assert.equal(reportDoc.github.state, 'closed');
    assert.equal(convDoc.notifications.length, 1);

    // Repeated closed webhook should remain idempotent (still 1 notification)
    const repeatCloseRes = await request(app)
      .post('/api/webhooks/github')
      .set('Content-Type', 'application/json')
      .set('x-github-event', 'issues')
      .set('x-hub-signature-256', signPayload(closedPayload, 'test-secret'))
      .send(closedPayload);

    assert.equal(repeatCloseRes.status, 200);
    assert.equal(repeatCloseRes.body.idempotent, true);
    assert.equal(convDoc.notifications.length, 1);

    // Reopened webhook
    const reopenedPayload = JSON.stringify({
      action: 'reopened',
      repository: { name: 'my-app', owner: { login: 'my-org' } },
      issue: { number: 101 },
    });

    const reopenRes = await request(app)
      .post('/api/webhooks/github')
      .set('Content-Type', 'application/json')
      .set('x-github-event', 'issues')
      .set('x-hub-signature-256', signPayload(reopenedPayload, 'test-secret'))
      .send(reopenedPayload);

    assert.equal(reopenRes.status, 200);
    assert.equal(reportDoc.status, 'synced');
    assert.equal(reportDoc.github.state, 'open');
  });
});
