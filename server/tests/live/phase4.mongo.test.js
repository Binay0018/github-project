import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { deriveTestMongoUri } from '../../src/config/testDb.js';
import { AdminUser } from '../../src/models/AdminUser.js';
import { Conversation } from '../../src/models/Conversation.js';
import { Report } from '../../src/models/Report.js';
import { IssueVector } from '../../src/models/IssueVector.js';
import { seedAdminFromEnv } from '../../src/services/auth.service.js';
import { getRepoKey } from '../../src/services/duplicate.service.js';
import {
  fakeEmbedText,
  noDuplicateDetector,
} from '../helpers/phase5.js';

const runMarker = `phase4-${crypto.randomUUID()}`;
const testEmail = `phase4-${crypto.randomUUID()}@example.test`;
const testPassword = `P4-${crypto.randomUUID()}-Aa1!`;

const trackedReportIds = new Set();
const trackedConversationIds = new Set();
const trackedSessionIds = new Set();

const state = {
  agent: null,
  createPayloads: [],
  listCalls: 0,
  searchCalls: 0,
  syncCalls: 0,
};

let originalAdminEmail;
let originalAdminPassword;
let originalAssigneeApi;
let originalAnalyzeConversation;
let originalSyncReportToGitHub;
let originalGithubOctokit;
let originalDuplicateDetector;
let originalEmbedText;
let originalRoutingLock;

function restoreLocal(key, originalValue) {
  if (originalValue === undefined) {
    delete app.locals[key];
  } else {
    app.locals[key] = originalValue;
  }
}

async function createConversationAndReport({ status, aiPrediction, title, summary }) {
  const conversation = await Conversation.create({
    sessionId: crypto.randomUUID(),
    messages: [
      {
        role: 'user',
        content: `Phase 4 test conversation ${runMarker}`,
      },
    ],
    status: status === 'answered' ? 'answered' : 'needs_review',
  });
  trackedConversationIds.add(conversation._id);
  trackedSessionIds.add(conversation.sessionId);

  const report = await Report.create({
    conversationId: conversation._id,
    status,
    reviewReason: 'low_confidence',
    extracted: { title, summary },
    aiPrediction,
  });
  trackedReportIds.add(report._id);
  return { conversation, report };
}

describe('Phase 4 admin review and GitHub routing with live MongoDB (mocked GitHub)', () => {
  before(async () => {
    const sourceUri = env.mongodbTestUri || env.mongodbUri;
    const testUri = deriveTestMongoUri(sourceUri);
    await mongoose.connect(testUri, { serverSelectionTimeoutMS: 10000 });
    assert.ok(
      mongoose.connection.name.endsWith('_test'),
      `Refusing to run Phase 4 live test against non-test database: ${mongoose.connection.name}`
    );
    console.log(`Live MongoDB test database in use: ${mongoose.connection.name}`);

    originalAdminEmail = env.adminEmail;
    originalAdminPassword = env.adminPassword;
    originalAssigneeApi = env.assignees.api;
    originalAnalyzeConversation = app.locals.analyzeConversation;
    originalSyncReportToGitHub = app.locals.syncReportToGitHub;
    originalGithubOctokit = app.locals.githubOctokit;
    originalDuplicateDetector = app.locals.duplicateDetector;
    originalEmbedText = app.locals.embedText;
    originalRoutingLock = app.locals.routingLock;

    app.locals.duplicateDetector = noDuplicateDetector;
    app.locals.embedText = fakeEmbedText;
    app.locals.routingLock = null;

    env.adminEmail = testEmail;
    env.adminPassword = testPassword;
    const seeded = await seedAdminFromEnv();
    assert.equal(seeded.created, true);

    app.locals.analyzeConversation = async () => ({
      intent: 'bug',
      title: `Low confidence bug ${runMarker}`,
      summary: `Low confidence summary ${runMarker}`,
      steps: ['Open login', 'Submit credentials'],
      expected: 'Dashboard loads',
      actual: '500 error',
      browser: 'Chrome 130',
      severity: 'medium',
      component: 'api',
      confidence: 0.2,
    });
    app.locals.syncReportToGitHub = async () => {
      state.syncCalls += 1;
      throw new Error('GitHub sync must not be called for low-confidence reports.');
    };

    state.agent = request.agent(app);
  });

  after(async () => {
    if (mongoose.connection.readyState === 1) {
      const reportConditions = [{ 'extracted.summary': { $regex: runMarker } }];
      if (trackedReportIds.size > 0) {
        reportConditions.push({ _id: { $in: Array.from(trackedReportIds) } });
      }
      await Report.deleteMany({ $or: reportConditions });

      const conversationConditions = [
        { 'messages.content': { $regex: runMarker } },
      ];
      if (trackedConversationIds.size > 0) {
        conversationConditions.push({
          _id: { $in: Array.from(trackedConversationIds) },
        });
      }
      if (trackedSessionIds.size > 0) {
        conversationConditions.push({
          sessionId: { $in: Array.from(trackedSessionIds) },
        });
      }
      await Conversation.deleteMany({ $or: conversationConditions });
      await AdminUser.deleteMany({ email: testEmail });
      await IssueVector.deleteMany({
        repo: getRepoKey(env.githubOwner, env.githubRepo),
        issueNumber: { $gte: 9000, $lt: 10000 },
      });
    }

    env.adminEmail = originalAdminEmail;
    env.adminPassword = originalAdminPassword;
    env.assignees.api = originalAssigneeApi;
    restoreLocal('analyzeConversation', originalAnalyzeConversation);
    restoreLocal('syncReportToGitHub', originalSyncReportToGitHub);
    restoreLocal('githubOctokit', originalGithubOctokit);
    restoreLocal('duplicateDetector', originalDuplicateDetector);
    restoreLocal('embedText', originalEmbedText);
    restoreLocal('routingLock', originalRoutingLock);

    await mongoose.disconnect();
  });

  it('seeds an admin, supports cookie login, protects admin routes, and has no signup route', async () => {
    const loginRes = await state.agent
      .post('/api/auth/login')
      .send({ email: testEmail, password: testPassword });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.user.email, testEmail);
    assert.equal(loginRes.body.user.role, 'admin');
    assert.match(loginRes.headers['set-cookie']?.[0] || '', /admin_token=/);

    const meRes = await state.agent.get('/api/auth/me');
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.user.email, testEmail);

    const unauthRes = await request(app).get('/api/admin/reports');
    assert.equal(unauthRes.status, 401);

    const signupRes = await request(app)
      .post('/api/auth/signup')
      .send({ email: `signup-${runMarker}@example.test`, password: 'StrongPass123!' });
    assert.equal(signupRes.status, 404);
  });

  it('keeps low-confidence chat reports in review without GitHub, then approves with mocked GitHub and retries idempotently', async () => {
    const chatRes = await request(app)
      .post('/api/chat')
      .send({ message: `Phase 4 low-confidence report ${runMarker}` });
    assert.equal(chatRes.status, 200);
    assert.equal(chatRes.body.report.status, 'pending_review');
    assert.equal(chatRes.body.report.issueNumber, null);
    assert.equal(state.syncCalls, 0);

    const reportId = chatRes.body.report.id;
    const sessionId = chatRes.body.sessionId;
    trackedReportIds.add(reportId);
    trackedSessionIds.add(sessionId);

    const stored = await Report.findById(reportId).lean();
    assert.equal(stored.status, 'pending_review');
    assert.equal(stored.reviewReason, 'low_confidence');
    assert.equal(stored.github.issueNumber, null);

    const listRes = await state.agent
      .get('/api/admin/reports')
      .query({ search: runMarker, status: 'pending_review' });
    assert.equal(listRes.status, 200);
    assert.ok(
      listRes.body.reports.some((r) => String(r._id) === String(reportId)),
      'Low-confidence report should appear in the pending review queue'
    );

    const detailRes = await state.agent.get(`/api/admin/reports/${reportId}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.report.status, 'pending_review');
    assert.equal(detailRes.body.conversation.sessionId, sessionId);

    env.assignees.api = 'phase4-assignee';
    const mockOctokit = {
      rest: {
        issues: {
          listForRepo: async () => {
            state.listCalls += 1;
            return { data: [] };
          },
          listLabelsForRepo: async () => ({
            data: [
              { name: 'bug' },
              { name: 'priority:high' },
              { name: 'component:api' },
            ],
          }),
          createLabel: async () => ({ data: {} }),
          create: async (payload) => {
            state.createPayloads.push(payload);
            const issueNumber = 9000 + state.createPayloads.length;
            return {
              data: {
                number: issueNumber,
                html_url: `https://github.com/${payload.owner}/${payload.repo}/issues/${issueNumber}`,
              },
            };
          },
        },
        search: {
          issuesAndPullRequests: async () => {
            state.searchCalls += 1;
            return { data: { items: [] } };
          },
        },
      },
    };
    app.locals.githubOctokit = mockOctokit;

    const approvedTitle = `Approved Phase 4 title ${runMarker}`;
    const approvedSummary = `Approved Phase 4 summary ${runMarker}`;
    const approveRes = await state.agent
      .post(`/api/admin/reports/${reportId}/approve`)
      .send({
        title: approvedTitle,
        summary: approvedSummary,
        severity: 'high',
        component: 'api',
      });

    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.alreadySynced, false);
    assert.equal(approveRes.body.report.status, 'synced');
    assert.equal(approveRes.body.report.github.issueNumber, 9001);
    assert.equal(state.createPayloads.length, 1);
    assert.equal(state.listCalls, 1);
    assert.equal(state.searchCalls, 1);

    const payload = state.createPayloads[0];
    assert.equal(payload.owner, env.githubOwner);
    assert.equal(payload.repo, env.githubRepo);
    assert.equal(payload.title, approvedTitle);
    assert.match(payload.body, new RegExp(approvedSummary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(
      payload.body,
      new RegExp(`<!-- idempotency-key: ${stored.idempotencyKey} -->`)
    );
    assert.deepEqual([...payload.labels].sort(), [
      'bug',
      'component:api',
      'priority:high',
    ]);
    assert.deepEqual(payload.assignees, ['phase4-assignee']);

    const synced = await Report.findById(reportId).lean();
    assert.equal(synced.status, 'synced');
    assert.equal(synced.adminReview.reviewed, true);
    assert.equal(synced.github.issueNumber, 9001);

    const retryRes = await state.agent
      .post(`/api/admin/reports/${reportId}/approve`)
      .send({});
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.body.alreadySynced, true);
    assert.equal(retryRes.body.report.github.issueNumber, 9001);
    assert.equal(state.createPayloads.length, 1);
  });

  it('rejects pending reports, blocks rejection during issue creation, and blocks question approval', async () => {
    const pending = await createConversationAndReport({
      status: 'pending_review',
      aiPrediction: {
        type: 'bug',
        severity: 'medium',
        component: 'ui',
        confidence: 0.3,
      },
      title: `Reject me ${runMarker}`,
      summary: `Reject summary ${runMarker}`,
    });

    const rejectRes = await state.agent
      .post(`/api/admin/reports/${pending.report._id}/reject`)
      .send({});
    assert.equal(rejectRes.status, 200);
    assert.equal(rejectRes.body.report.status, 'rejected');
    assert.equal(state.createPayloads.length, 1);

    const creating = await createConversationAndReport({
      status: 'creating_issue',
      aiPrediction: {
        type: 'bug',
        severity: 'high',
        component: 'api',
        confidence: 0.9,
      },
      title: `Creating issue ${runMarker}`,
      summary: `Creating issue summary ${runMarker}`,
    });

    const creatingRejectRes = await state.agent
      .post(`/api/admin/reports/${creating.report._id}/reject`)
      .send({});
    assert.equal(creatingRejectRes.status, 409);
    assert.match(creatingRejectRes.body.error, /while GitHub issue creation is in progress/);
    const stillCreating = await Report.findById(creating.report._id).lean();
    assert.equal(stillCreating.status, 'creating_issue');
    assert.equal(state.createPayloads.length, 1);

    const question = await createConversationAndReport({
      status: 'answered',
      aiPrediction: {
        type: 'question',
        severity: 'low',
        component: 'other',
        confidence: 0.95,
      },
      title: `Question ${runMarker}`,
      summary: `Question summary ${runMarker}`,
    });

    const questionApproveRes = await state.agent
      .post(`/api/admin/reports/${question.report._id}/approve`)
      .send({});
    assert.equal(questionApproveRes.status, 400);
    assert.match(questionApproveRes.body.error, /Questions are answered directly/);
    assert.equal(state.createPayloads.length, 1);
  });
});
