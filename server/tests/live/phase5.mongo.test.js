import { describe, it, before, after, afterEach } from 'node:test';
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
import { RoutingLock } from '../../src/models/RoutingLock.js';
import { seedAdminFromEnv } from '../../src/services/auth.service.js';
import { syncReportToGitHub } from '../../src/services/github.service.js';
import {
  buildIssueEmbeddingText,
  getRepoKey,
} from '../../src/services/duplicate.service.js';
import {
  hashEmbeddingText,
} from '../../src/services/embedding.service.js';
import { GeminiServiceError } from '../../src/services/geminiErrors.js';
import { syncAllGitHubIssues } from '../../src/services/issueIndex.service.js';

const runMarker = `phase5-${crypto.randomUUID()}`;
const testEmail = `phase5-${crypto.randomUUID()}@example.test`;
const testPassword = `P5-${crypto.randomUUID()}-Aa1!`;
const repoKey = getRepoKey(env.githubOwner, env.githubRepo);

const trackedReportIds = new Set();
const trackedConversationIds = new Set();
const trackedSessionIds = new Set();

let originalAdminEmail;
let originalAdminPassword;
let originalLocals = {};
let agent;

const LOCAL_KEYS = [
  'githubOctokit',
  'duplicateDetector',
  'embedText',
  'embeddingClient',
  'issueVectorModel',
  'routingLock',
  'duplicateThreshold',
  'duplicateReviewThreshold',
  'duplicateAutoLinkThreshold',
  'compareDuplicate',
  'compareDuplicateClient',
];

function restoreLocal(key, originalValue) {
  if (originalValue === undefined) delete app.locals[key];
  else app.locals[key] = originalValue;
}

function unitEmbedding(index = 0) {
  const vector = Array(env.geminiEmbeddingDimensions).fill(0);
  vector[index] = 1;
  return vector;
}

function embeddingWithSimilarity(similarity) {
  const vector = Array(env.geminiEmbeddingDimensions).fill(0);
  vector[0] = similarity;
  vector[1] = Math.sqrt(Math.max(0, 1 - similarity * similarity));
  return vector;
}

const unitEmbedText = async () => unitEmbedding(0);

function createMockGitHub({
  issues = [],
  startingIssueNumber = 8200,
  getError = null,
  listCommentsError = null,
  createCommentError = null,
  failAfterCommentWriteOnce = false,
} = {}) {
  const state = {
    issues: new Map(),
    comments: new Map(),
    labels: new Set(),
    nextIssueNumber: startingIssueNumber,
    createCalls: 0,
    createCommentCalls: 0,
    createLabelCalls: 0,
    getCalls: 0,
    listCommentsCalls: 0,
    listForRepoCalls: 0,
    searchCalls: 0,
    failedOnce: false,
  };

  function normalizeIssue(issue) {
    return {
      number: issue.number,
      title: issue.title || '',
      body: issue.body || '',
      state: issue.state === 'closed' ? 'closed' : 'open',
      html_url:
        issue.html_url ||
        `https://github.com/${env.githubOwner}/${env.githubRepo}/issues/${issue.number}`,
      labels: Array.isArray(issue.labels) ? issue.labels : [],
      assignees: Array.isArray(issue.assignees) ? issue.assignees : [],
      closed_at: issue.closed_at || null,
      ...(issue.pull_request ? { pull_request: issue.pull_request } : {}),
    };
  }

  function addIssue(issue) {
    const normalized = normalizeIssue(issue);
    state.issues.set(normalized.number, normalized);
    return normalized;
  }

  for (const issue of issues) addIssue(issue);

  function addComment(issueNumber, body) {
    const existing = state.comments.get(issueNumber) || [];
    const comment = { id: existing.length + 1, body };
    existing.push(comment);
    state.comments.set(issueNumber, existing);
    return comment;
  }

  const octokit = {
    _state: state,
    _addComment: addComment,
    rest: {
      issues: {
        listForRepo: async (params = {}) => {
          state.listForRepoCalls += 1;
          let list = Array.from(state.issues.values()).filter(
            (issue) => !issue.pull_request
          );
          if (params.state && params.state !== 'all') {
            list = list.filter((issue) => issue.state === params.state);
          }
          return { data: list.map((issue) => ({ ...issue })) };
        },
        get: async ({ issue_number }) => {
          state.getCalls += 1;
          if (getError) {
            throw typeof getError === 'function' ? getError() : getError;
          }
          const issue = state.issues.get(issue_number);
          if (!issue) {
            const err = new Error('Not Found');
            err.status = 404;
            throw err;
          }
          return { data: { ...issue } };
        },
        listComments: async ({ issue_number }) => {
          state.listCommentsCalls += 1;
          if (listCommentsError) {
            throw typeof listCommentsError === 'function'
              ? listCommentsError()
              : listCommentsError;
          }
          return {
            data: (state.comments.get(issue_number) || []).map((c) => ({ ...c })),
          };
        },
        createComment: async ({ issue_number, body }) => {
          state.createCommentCalls += 1;
          if (createCommentError) {
            throw typeof createCommentError === 'function'
              ? createCommentError()
              : createCommentError;
          }
          const comment = addComment(issue_number, body);
          if (failAfterCommentWriteOnce && !state.failedOnce) {
            state.failedOnce = true;
            const err = new Error('Simulated non-retryable comment write failure');
            err.status = 422;
            throw err;
          }
          return { data: { ...comment } };
        },
        create: async (payload) => {
          state.createCalls += 1;
          const number = state.nextIssueNumber;
          state.nextIssueNumber += 1;
          const issue = addIssue({
            number,
            title: payload.title,
            body: payload.body,
            state: 'open',
            labels: payload.labels || [],
            assignees: payload.assignees || [],
            closed_at: null,
          });
          return { data: { ...issue } };
        },
        listLabelsForRepo: async () => ({
          data: Array.from(state.labels).map((name) => ({ name })),
        }),
        createLabel: async ({ name }) => {
          state.createLabelCalls += 1;
          state.labels.add(name);
          return { data: { name } };
        },
      },
      search: {
        issuesAndPullRequests: async ({ q }) => {
          state.searchCalls += 1;
          const match = String(q).match(/idempotency-key:\s*([^"]+)/);
          const key = match?.[1]?.trim();
          if (!key) return { data: { items: [] } };
          const marker = `<!-- idempotency-key: ${key} -->`;
          const items = Array.from(state.issues.values())
            .filter(
              (issue) =>
                !issue.pull_request &&
                typeof issue.body === 'string' &&
                issue.body.includes(marker)
            )
            .map((issue) => ({
              number: issue.number,
              html_url: issue.html_url,
              state: issue.state,
            }));
          return { data: { items } };
        },
      },
    },
  };

  return octokit;
}

async function createTestReport({
  status = 'approved',
  reviewReason = 'none',
  title = `Phase 5 login bug ${runMarker}`,
  summary = `Login fails with 500 error ${runMarker}`,
  steps = ['Open login page', 'Submit valid credentials'],
  expected = 'Dashboard loads',
  actual = 'HTTP 500 error page',
  browser = 'Chrome 130',
  severity = 'high',
  component = 'api',
  confidence = 0.92,
  type = 'bug',
  duplicateMatch,
  adminReview = {},
} = {}) {
  const conversation = await Conversation.create({
    sessionId: crypto.randomUUID(),
    messages: [{ role: 'user', content: `Phase 5 test ${runMarker}` }],
    status: 'needs_review',
  });
  trackedConversationIds.add(conversation._id);
  trackedSessionIds.add(conversation.sessionId);

  const report = await Report.create({
    conversationId: conversation._id,
    status,
    reviewReason,
    extracted: {
      title,
      summary,
      steps,
      expected,
      actual,
      browser,
    },
    aiPrediction: {
      type,
      severity,
      component,
      confidence,
      ...(duplicateMatch ? { duplicateMatch } : {}),
    },
    adminReview,
  });
  trackedReportIds.add(report._id);
  return { conversation, report };
}

async function seedVector({
  issueNumber,
  title,
  body = 'Stored issue body for duplicate detection',
  state = 'open',
  similarityVector = unitEmbedding(0),
}) {
  const issue = {
    number: issueNumber,
    title,
    body,
    state,
    html_url: `https://github.com/${env.githubOwner}/${env.githubRepo}/issues/${issueNumber}`,
  };
  const textSnapshot = buildIssueEmbeddingText(issue);
  await IssueVector.findOneAndUpdate(
    { repo: repoKey, issueNumber },
    {
      $set: {
        repo: repoKey,
        issueNumber,
        issueUrl: issue.html_url,
        title,
        textSnapshot,
        contentHash: hashEmbeddingText(textSnapshot),
        embedding: similarityVector,
        embeddingModel: env.geminiEmbeddingModel,
        embeddingDimensions: env.geminiEmbeddingDimensions,
        state,
        labels: [],
        assignees: [],
        lastIndexedAt: new Date(),
      },
    },
    { upsert: true, new: true }
  );
}

function syncDeps(octokit, extra = {}) {
  return {
    owner: env.githubOwner,
    repo: env.githubRepo,
    octokit,
    embedText: unitEmbedText,
    ...extra,
  };
}

describe('Phase 5 duplicate detection, indexing, admin actions, and concurrency with live MongoDB (mocked GitHub)', () => {
  before(async () => {
    const sourceUri = env.mongodbTestUri || env.mongodbUri;
    const testUri = deriveTestMongoUri(sourceUri);
    await mongoose.connect(testUri, { serverSelectionTimeoutMS: 10000 });
    assert.ok(
      mongoose.connection.name.endsWith('_test'),
      `Refusing to run Phase 5 live test against non-test database: ${mongoose.connection.name}`
    );
    console.log(`Phase 5 live MongoDB test database in use: ${mongoose.connection.name}`);

    originalAdminEmail = env.adminEmail;
    originalAdminPassword = env.adminPassword;
    for (const key of LOCAL_KEYS) originalLocals[key] = app.locals[key];

    env.adminEmail = testEmail;
    env.adminPassword = testPassword;
    const seeded = await seedAdminFromEnv();
    assert.equal(seeded.created, true);

    await IssueVector.deleteMany({
      repo: repoKey,
      issueNumber: { $gte: 8000, $lt: 9000 },
    });
    await RoutingLock.deleteOne({ _id: repoKey });

    agent = request.agent(app);
    const loginRes = await agent
      .post('/api/auth/login')
      .send({ email: testEmail, password: testPassword });
    assert.equal(loginRes.status, 200);
  });

  afterEach(async () => {
    if (mongoose.connection.readyState === 1) {
      if (trackedReportIds.size > 0) {
        await Report.deleteMany({ _id: { $in: Array.from(trackedReportIds) } });
      }
      if (trackedConversationIds.size > 0) {
        await Conversation.deleteMany({
          _id: { $in: Array.from(trackedConversationIds) },
        });
      }
      trackedReportIds.clear();
      trackedConversationIds.clear();
      trackedSessionIds.clear();
      await IssueVector.deleteMany({
        repo: repoKey,
        issueNumber: { $gte: 8000, $lt: 9000 },
      });
    }
    for (const key of LOCAL_KEYS) {
      restoreLocal(key, originalLocals[key]);
    }
  });

  after(async () => {
    if (mongoose.connection.readyState === 1) {
      await Report.deleteMany({ 'extracted.summary': { $regex: runMarker } });
      await Conversation.deleteMany({ 'messages.content': { $regex: runMarker } });
      await AdminUser.deleteMany({ email: testEmail });
      await IssueVector.deleteMany({
        repo: repoKey,
        issueNumber: { $gte: 8000, $lt: 9000 },
      });
      await RoutingLock.deleteOne({ _id: repoKey });
    }

    env.adminEmail = originalAdminEmail;
    env.adminPassword = originalAdminPassword;
    for (const key of LOCAL_KEYS) {
      restoreLocal(key, originalLocals[key]);
    }
    await mongoose.disconnect();
  });

  it('comments once on a confident open duplicate and refreshes stored vector state/text from live GitHub', async () => {
    const { report } = await createTestReport();
    const issueNumber = 8101;
    await seedVector({
      issueNumber,
      state: 'open',
      title: 'Old stored title',
      body: 'Old stored body',
    });
    const octokit = createMockGitHub({
      issues: [
        {
          number: issueNumber,
          title: 'Fresh live title for login failure',
          body: 'Fresh live body describing the current open issue',
          state: 'open',
        },
      ],
    });

    const result = await syncReportToGitHub(report._id, syncDeps(octokit));
    assert.equal(result.duplicateLinked, true);
    assert.equal(result.report.status, 'duplicate_linked');
    assert.equal(result.report.github.action, 'commented');
    assert.equal(result.report.github.issueNumber, issueNumber);
    assert.equal(result.report.aiPrediction.duplicateMatch.matchedIssueState, 'open');
    assert.ok(octokit._state.getCalls >= 1, 'Current issue state must be fetched from GitHub');
    assert.equal(octokit._state.createCommentCalls, 1);
    assert.equal(octokit._state.createCalls, 0);

    const comments = octokit._state.comments.get(issueNumber) || [];
    assert.equal(comments.length, 1);
    assert.ok(
      comments[0].body.includes(
        `<!-- duplicate-report-key: ${report.idempotencyKey} -->`
      )
    );

    const storedVector = await IssueVector.findOne({
      repo: repoKey,
      issueNumber,
    })
      .select('+embedding')
      .lean();
    assert.equal(storedVector.title, 'Fresh live title for login failure');
    assert.equal(storedVector.state, 'open');
    assert.match(storedVector.textSnapshot, /Fresh live body describing/);
    assert.ok(storedVector.lastIndexedAt);
  });

  it('checks live state before commenting and sends a stale-open/closed match to admin review without GitHub writes', async () => {
    const { report } = await createTestReport();
    const issueNumber = 8102;
    await seedVector({
      issueNumber,
      state: 'open',
      title: 'Stored open title',
      body: 'Stored open body',
    });
    const octokit = createMockGitHub({
      issues: [
        {
          number: issueNumber,
          title: 'Closed fresh title',
          body: 'Closed fresh body text',
          state: 'closed',
          closed_at: new Date('2026-01-01T00:00:00.000Z'),
        },
      ],
    });

    const result = await syncReportToGitHub(report._id, syncDeps(octokit));
    assert.equal(result.needsReview, true);
    assert.equal(result.reason, 'matched_closed_issue');
    assert.equal(result.report.status, 'pending_review');
    assert.equal(result.report.reviewReason, 'matched_closed_issue');
    assert.equal(result.report.aiPrediction.duplicateMatch.matchedIssueState, 'closed');
    assert.ok(octokit._state.getCalls >= 1);
    assert.equal(octokit._state.createCommentCalls, 0);
    assert.equal(octokit._state.createCalls, 0);

    const storedVector = await IssueVector.findOne({
      repo: repoKey,
      issueNumber,
    })
      .select('+embedding')
      .lean();
    assert.equal(storedVector.state, 'closed');
    assert.equal(storedVector.title, 'Closed fresh title');
    assert.match(storedVector.textSnapshot, /Closed fresh body/);
  });

  it('does not write to GitHub when the live matched-issue check fails', async () => {
    const { report } = await createTestReport();
    const issueNumber = 8103;
    await seedVector({
      issueNumber,
      state: 'open',
      title: 'Stored issue for failed check',
    });
    const octokit = createMockGitHub({
      issues: [
        {
          number: issueNumber,
          title: 'Stored issue for failed check',
          body: 'Body',
          state: 'open',
        },
      ],
      getError: Object.assign(new Error('Not Found'), { status: 404 }),
    });

    const result = await syncReportToGitHub(report._id, syncDeps(octokit));
    assert.equal(result.needsReview, true);
    assert.equal(result.reason, 'duplicate_check_failed');
    assert.equal(result.report.status, 'pending_review');
    assert.equal(result.report.reviewReason, 'duplicate_check_failed');
    assert.equal(octokit._state.createCommentCalls, 0);
    assert.equal(octokit._state.createCalls, 0);
  });

  it('sends embedding failures to admin review without any GitHub write', async () => {
    const { report } = await createTestReport();
    const octokit = createMockGitHub();
    const failingEmbed = async () => {
      const err = new Error('Embedding unavailable');
      err.code = 'EMBEDDING_UNAVAILABLE';
      err.statusCode = 503;
      throw err;
    };

    const result = await syncReportToGitHub(
      report._id,
      syncDeps(octokit, { embedText: failingEmbed })
    );
    assert.equal(result.needsReview, true);
    assert.equal(result.reason, 'duplicate_check_failed');
    assert.equal(result.report.status, 'pending_review');
    assert.equal(result.report.reviewReason, 'duplicate_check_failed');
    assert.equal(octokit._state.createCalls, 0);
    assert.equal(octokit._state.createCommentCalls, 0);
    assert.equal(octokit._state.createLabelCalls, 0);
  });

  it('never repeats a duplicate comment on report retry after a comment write failure', async () => {
    const { report } = await createTestReport();
    const issueNumber = 8104;
    await seedVector({
      issueNumber,
      state: 'open',
      title: 'Retry idempotency issue',
      body: 'Existing issue body',
    });
    const octokit = createMockGitHub({
      issues: [
        {
          number: issueNumber,
          title: 'Retry idempotency issue',
          body: 'Existing issue body',
          state: 'open',
        },
      ],
      failAfterCommentWriteOnce: true,
    });

    await assert.rejects(
      () => syncReportToGitHub(report._id, syncDeps(octokit)),
      /Simulated non-retryable comment write failure/
    );

    const afterFailure = await Report.findById(report._id).lean();
    assert.equal(afterFailure.status, 'approved');
    assert.equal(octokit._state.createCommentCalls, 1);
    assert.equal((octokit._state.comments.get(issueNumber) || []).length, 1);
    assert.equal(octokit._state.createCalls, 0);

    const retryResult = await syncReportToGitHub(report._id, syncDeps(octokit));
    assert.equal(retryResult.duplicateLinked, true);
    assert.equal(retryResult.recovered, true);
    assert.equal(retryResult.report.status, 'duplicate_linked');
    assert.equal(octokit._state.createCommentCalls, 1);
    assert.equal((octokit._state.comments.get(issueNumber) || []).length, 1);
  });

  it('creates and indexes a new issue when no duplicate matches', async () => {
    const { report } = await createTestReport({
      title: `Unique crash ${runMarker}`,
      summary: `Unique crash summary ${runMarker}`,
    });
    const octokit = createMockGitHub({ startingIssueNumber: 8105 });

    const result = await syncReportToGitHub(report._id, syncDeps(octokit));
    assert.equal(result.alreadySynced, false);
    assert.equal(result.report.status, 'synced');
    assert.equal(result.report.github.action, 'created');
    assert.equal(result.report.github.issueNumber, 8105);
    assert.equal(octokit._state.createCalls, 1);
    assert.equal(octokit._state.createCommentCalls, 0);

    const vector = await IssueVector.findOne({
      repo: repoKey,
      issueNumber: 8105,
    })
      .select('+embedding')
      .lean();
    assert.ok(vector, 'App-created issue should be indexed as an IssueVector');
    assert.equal(vector.state, 'open');
    assert.match(vector.textSnapshot, /Unique crash/);
  });

  it('indexes issues created directly on GitHub and matches a new report against them', async () => {
    const issueNumber = 8106;
    const octokit = createMockGitHub({
      issues: [
        {
          number: issueNumber,
          title: 'Checkout timeout reported directly on GitHub',
          body: 'Created directly in GitHub UI without any hidden marker.',
          state: 'open',
        },
        {
          number: 8199,
          title: 'Pull request should be skipped',
          body: 'PR body',
          state: 'open',
          pull_request: { url: 'https://api.github.com/repos/org/repo/pulls/8199' },
        },
      ],
    });

    const summary = await syncAllGitHubIssues({
      octokit,
      owner: env.githubOwner,
      repo: env.githubRepo,
      embedText: unitEmbedText,
    });
    assert.equal(summary.totalIssues, 1);
    assert.equal(summary.indexed, 1);
    assert.equal(summary.failed.length, 0);

    const { report } = await createTestReport();
    const result = await syncReportToGitHub(report._id, syncDeps(octokit));
    assert.equal(result.duplicateLinked, true);
    assert.equal(result.report.status, 'duplicate_linked');
    assert.equal(result.report.github.issueNumber, issueNumber);
    assert.equal(octokit._state.createCalls, 0);
    assert.equal(octokit._state.createCommentCalls, 1);
  });

  it('admin closed-match review: old approve is blocked, Create new issue bypasses duplicate check and never loops to review', async () => {
    const closedIssueNumber = 8108;
    const { report } = await createTestReport({
      status: 'pending_review',
      reviewReason: 'matched_closed_issue',
      title: `Closed match report ${runMarker}`,
      summary: `Closed match summary ${runMarker}`,
      duplicateMatch: {
        isDuplicate: true,
        matchedIssueNumber: closedIssueNumber,
        matchedIssueUrl: `https://github.com/${env.githubOwner}/${env.githubRepo}/issues/${closedIssueNumber}`,
        matchedIssueTitle: 'Already closed issue',
        matchedIssueState: 'closed',
        similarity: 0.94,
        checkedAt: new Date(),
      },
    });
    const octokit = createMockGitHub({
      startingIssueNumber: 8300,
      issues: [
        {
          number: closedIssueNumber,
          title: 'Already closed issue',
          body: 'Closed issue body',
          state: 'closed',
        },
      ],
    });
    let duplicateDetectorCalls = 0;
    app.locals.githubOctokit = octokit;
    app.locals.embedText = unitEmbedText;
    app.locals.duplicateDetector = async () => {
      duplicateDetectorCalls += 1;
      return {
        isDuplicate: true,
        matchedIssueNumber: closedIssueNumber,
        matchedIssueState: 'closed',
        similarity: 0.94,
      };
    };

    const blockedApprove = await agent
      .post(`/api/admin/reports/${report._id}/approve`)
      .send({});
    assert.equal(blockedApprove.status, 409);
    assert.match(blockedApprove.body.error, /Create new issue or Link to matched issue/);
    assert.equal(octokit._state.createCalls, 0);

    const createRes = await agent
      .post(`/api/admin/reports/${report._id}/create-new-issue`)
      .send({
        title: `Admin override issue ${runMarker}`,
        summary: `Admin override summary ${runMarker}`,
        severity: 'high',
        component: 'api',
      });
    assert.equal(createRes.status, 200);
    assert.equal(createRes.body.report.status, 'synced');
    assert.equal(createRes.body.report.github.action, 'created');
    assert.equal(createRes.body.report.github.issueNumber, 8300);
    assert.equal(duplicateDetectorCalls, 0);
    assert.equal(octokit._state.createCalls, 1);

    const stored = await Report.findById(report._id).lean();
    assert.equal(stored.status, 'synced');
    assert.equal(stored.adminReview.duplicateDecision, 'create_new');
  });

  it('admin closed-match review: Link to matched issue links a closed issue without GitHub writes or review loop', async () => {
    const closedIssueNumber = 8109;
    const { report } = await createTestReport({
      status: 'pending_review',
      reviewReason: 'matched_closed_issue',
      title: `Link closed report ${runMarker}`,
      summary: `Link closed summary ${runMarker}`,
      duplicateMatch: {
        isDuplicate: true,
        matchedIssueNumber: closedIssueNumber,
        matchedIssueUrl: `https://github.com/${env.githubOwner}/${env.githubRepo}/issues/${closedIssueNumber}`,
        matchedIssueTitle: 'Closed linked issue',
        matchedIssueState: 'closed',
        similarity: 0.93,
        checkedAt: new Date(),
      },
    });
    const octokit = createMockGitHub({
      issues: [
        {
          number: closedIssueNumber,
          title: 'Closed linked issue',
          body: 'Closed linked body',
          state: 'closed',
          closed_at: new Date('2026-02-01T00:00:00.000Z'),
        },
      ],
    });
    app.locals.githubOctokit = octokit;
    app.locals.embedText = unitEmbedText;
    app.locals.duplicateDetector = async () => {
      throw new Error('Duplicate detector must not run for explicit admin link');
    };

    const linkRes = await agent
      .post(`/api/admin/reports/${report._id}/link-matched-issue`)
      .send({});
    assert.equal(linkRes.status, 200);
    assert.equal(linkRes.body.linked, true);
    assert.equal(linkRes.body.commented, false);
    assert.equal(linkRes.body.report.status, 'duplicate_linked');
    assert.equal(linkRes.body.report.github.action, 'none');
    assert.equal(linkRes.body.report.github.state, 'closed');
    assert.equal(linkRes.body.report.github.issueNumber, closedIssueNumber);
    assert.equal(octokit._state.createCalls, 0);
    assert.equal(octokit._state.createCommentCalls, 0);

    const storedVector = await IssueVector.findOne({
      repo: repoKey,
      issueNumber: closedIssueNumber,
    })
      .select('+embedding')
      .lean();
    assert.equal(storedVector.state, 'closed');

    const retryRes = await agent
      .post(`/api/admin/reports/${report._id}/link-matched-issue`)
      .send({});
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.body.alreadyLinked, true);
    assert.equal(octokit._state.createCommentCalls, 0);
  });

  it('admin link to an open matched issue comments once and is idempotent on repeat', async () => {
    const openIssueNumber = 8110;
    const { report } = await createTestReport({
      status: 'pending_review',
      reviewReason: 'matched_closed_issue',
      title: `Link open report ${runMarker}`,
      summary: `Link open summary ${runMarker}`,
      duplicateMatch: {
        isDuplicate: true,
        matchedIssueNumber: openIssueNumber,
        matchedIssueUrl: `https://github.com/${env.githubOwner}/${env.githubRepo}/issues/${openIssueNumber}`,
        matchedIssueTitle: 'Reopened issue',
        matchedIssueState: 'closed',
        similarity: 0.92,
        checkedAt: new Date(),
      },
    });
    const octokit = createMockGitHub({
      issues: [
        {
          number: openIssueNumber,
          title: 'Reopened issue',
          body: 'Now open again',
          state: 'open',
        },
      ],
    });
    app.locals.githubOctokit = octokit;
    app.locals.embedText = unitEmbedText;
    app.locals.duplicateDetector = async () => {
      throw new Error('Duplicate detector must not run for explicit admin link');
    };

    const linkRes = await agent
      .post(`/api/admin/reports/${report._id}/link-matched-issue`)
      .send({});
    assert.equal(linkRes.status, 200);
    assert.equal(linkRes.body.linked, true);
    assert.equal(linkRes.body.commented, true);
    assert.equal(linkRes.body.report.status, 'duplicate_linked');
    assert.equal(linkRes.body.report.github.action, 'commented');
    assert.equal(linkRes.body.report.github.state, 'open');
    assert.equal(octokit._state.createCommentCalls, 1);
    assert.equal((octokit._state.comments.get(openIssueNumber) || []).length, 1);

    const retryRes = await agent
      .post(`/api/admin/reports/${report._id}/link-matched-issue`)
      .send({});
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.body.alreadyLinked, true);
    assert.equal(octokit._state.createCommentCalls, 1);
    assert.equal((octokit._state.comments.get(openIssueNumber) || []).length, 1);
  });

  it('auto-links a >= 0.93 similarity match without calling Gemini comparison', async () => {
    const { report } = await createTestReport();
    const issueNumber = 8111;
    await seedVector({
      issueNumber,
      state: 'open',
      title: 'High similarity stored issue',
    });
    let compareCalls = 0;
    const octokit = createMockGitHub({
      issues: [
        {
          number: issueNumber,
          title: 'High similarity live issue',
          body: 'Open issue body',
          state: 'open',
        },
      ],
    });

    const result = await syncReportToGitHub(
      report._id,
      syncDeps(octokit, {
        compareDuplicate: async () => {
          compareCalls += 1;
          return { verdict: 'different', reason: 'Should not run above auto-link threshold.' };
        },
      })
    );

    assert.equal(compareCalls, 0);
    assert.equal(result.duplicateLinked, true);
    assert.equal(result.report.status, 'duplicate_linked');
    assert.equal(result.report.aiPrediction.duplicateMatch.matchedIssueNumber, issueNumber);
    assert.equal(result.report.aiPrediction.duplicateMatch.comparisonVerdict, null);
    assert.equal(octokit._state.createCalls, 0);
    assert.equal(octokit._state.createCommentCalls, 1);
  });

  it('asks Gemini in the 0.82-0.93 gray band and links an open issue when verdict is same', async () => {
    const { report } = await createTestReport();
    const issueNumber = 8121;
    await seedVector({
      issueNumber,
      state: 'open',
      title: 'Gray band stored issue',
      similarityVector: embeddingWithSimilarity(0.88),
    });
    let comparedIssueNumber = null;
    const octokit = createMockGitHub({
      issues: [
        {
          number: issueNumber,
          title: 'Gray band live issue',
          body: 'Open issue body',
          state: 'open',
        },
      ],
    });

    const result = await syncReportToGitHub(
      report._id,
      syncDeps(octokit, {
        compareDuplicate: async (_report, candidate) => {
          comparedIssueNumber = candidate.issueNumber;
          return {
            verdict: 'same',
            reason: 'Both describe the same login failure.',
          };
        },
      })
    );

    assert.equal(comparedIssueNumber, issueNumber);
    assert.equal(result.duplicateLinked, true);
    assert.equal(result.report.status, 'duplicate_linked');
    assert.equal(result.report.aiPrediction.duplicateMatch.matchedIssueNumber, issueNumber);
    assert.equal(result.report.aiPrediction.duplicateMatch.comparisonVerdict, 'same');
    assert.match(result.report.aiPrediction.duplicateMatch.comparisonReason, /same login/);
    assert.equal(octokit._state.createCalls, 0);
    assert.equal(octokit._state.createCommentCalls, 1);
  });

  it('checks every gray-band candidate and creates a new issue when Gemini says different for all', async () => {
    const { report } = await createTestReport({
      title: `All different report ${runMarker}`,
      summary: `Distinct bug summary ${runMarker}`,
    });
    const firstNumber = 8131;
    const secondNumber = 8132;
    await seedVector({
      issueNumber: firstNumber,
      state: 'open',
      title: 'First gray candidate',
      similarityVector: embeddingWithSimilarity(0.9),
    });
    await seedVector({
      issueNumber: secondNumber,
      state: 'open',
      title: 'Second gray candidate',
      similarityVector: embeddingWithSimilarity(0.86),
    });
    const checked = [];
    const octokit = createMockGitHub({ startingIssueNumber: 8600 });

    const result = await syncReportToGitHub(
      report._id,
      syncDeps(octokit, {
        compareDuplicate: async (_report, candidate) => {
          checked.push(candidate.issueNumber);
          return { verdict: 'different', reason: 'Distinct root cause.' };
        },
      })
    );

    assert.deepEqual(checked, [firstNumber, secondNumber]);
    assert.equal(result.report.status, 'synced');
    assert.equal(result.report.github.action, 'created');
    assert.equal(result.report.github.issueNumber, 8600);
    assert.equal(octokit._state.createCalls, 1);
    assert.equal(octokit._state.createCommentCalls, 0);
  });

  it('links a later gray-band candidate when the first is different and a later one is same', async () => {
    const { report } = await createTestReport();
    const firstNumber = 8133;
    const secondNumber = 8134;
    await seedVector({
      issueNumber: firstNumber,
      state: 'open',
      title: 'First different candidate',
      similarityVector: embeddingWithSimilarity(0.9),
    });
    await seedVector({
      issueNumber: secondNumber,
      state: 'open',
      title: 'Second same candidate',
      similarityVector: embeddingWithSimilarity(0.85),
    });
    const checked = [];
    const octokit = createMockGitHub({
      issues: [
        {
          number: firstNumber,
          title: 'First different candidate',
          body: 'Body one',
          state: 'open',
        },
        {
          number: secondNumber,
          title: 'Second same candidate',
          body: 'Body two',
          state: 'open',
        },
      ],
    });

    const result = await syncReportToGitHub(
      report._id,
      syncDeps(octokit, {
        compareDuplicate: async (_report, candidate) => {
          checked.push(candidate.issueNumber);
          return candidate.issueNumber === firstNumber
            ? { verdict: 'different', reason: 'Different issue.' }
            : { verdict: 'same', reason: 'Matches the second issue.' };
        },
      })
    );

    assert.deepEqual(checked, [firstNumber, secondNumber]);
    assert.equal(result.duplicateLinked, true);
    assert.equal(result.report.status, 'duplicate_linked');
    assert.equal(result.report.github.issueNumber, secondNumber);
    assert.equal(result.report.aiPrediction.duplicateMatch.comparisonVerdict, 'same');
    assert.equal(octokit._state.createCalls, 0);
    assert.equal(octokit._state.createCommentCalls, 1);
  });

  it('sends an unsure Gemini comparison to admin review with no GitHub writes', async () => {
    const { report } = await createTestReport();
    const issueNumber = 8141;
    await seedVector({
      issueNumber,
      state: 'open',
      title: 'Unsure candidate',
      similarityVector: embeddingWithSimilarity(0.88),
    });
    const octokit = createMockGitHub({
      issues: [
        {
          number: issueNumber,
          title: 'Unsure candidate',
          body: 'Open issue body',
          state: 'open',
        },
      ],
    });

    const result = await syncReportToGitHub(
      report._id,
      syncDeps(octokit, {
        compareDuplicate: async () => ({
          verdict: 'unsure',
          reason: 'Not enough detail to decide.',
        }),
      })
    );

    assert.equal(result.needsReview, true);
    assert.equal(result.reason, 'duplicate_check_failed');
    assert.equal(result.report.status, 'pending_review');
    assert.equal(result.report.reviewReason, 'duplicate_check_failed');
    assert.equal(result.report.aiPrediction.duplicateMatch.matchedIssueNumber, issueNumber);
    assert.equal(result.report.aiPrediction.duplicateMatch.comparisonVerdict, 'unsure');
    assert.match(result.report.aiPrediction.duplicateMatch.comparisonReason, /Not enough/);
    assert.equal(octokit._state.createCalls, 0);
    assert.equal(octokit._state.createCommentCalls, 0);
    assert.equal(octokit._state.getCalls, 0);
    assert.equal(octokit._state.createLabelCalls, 0);
  });

  it('sends a Gemini comparison API failure to admin review with no GitHub writes', async () => {
    const { report } = await createTestReport();
    const issueNumber = 8151;
    await seedVector({
      issueNumber,
      state: 'open',
      title: 'Comparison failure candidate',
      similarityVector: embeddingWithSimilarity(0.88),
    });
    const octokit = createMockGitHub({
      issues: [
        {
          number: issueNumber,
          title: 'Comparison failure candidate',
          body: 'Open issue body',
          state: 'open',
        },
      ],
    });

    const result = await syncReportToGitHub(
      report._id,
      syncDeps(octokit, {
        compareDuplicate: async () => {
          throw new GeminiServiceError('Temporary comparison failure', {
            code: 'DUPLICATE_COMPARE_UNAVAILABLE',
            statusCode: 503,
            retryable: true,
          });
        },
      })
    );

    assert.equal(result.needsReview, true);
    assert.equal(result.reason, 'duplicate_check_failed');
    assert.equal(result.report.status, 'pending_review');
    assert.equal(result.report.reviewReason, 'duplicate_check_failed');
    assert.equal(result.report.aiPrediction.duplicateMatch.matchedIssueNumber, issueNumber);
    assert.equal(result.report.aiPrediction.duplicateMatch.comparisonVerdict, null);
    assert.equal(octokit._state.createCalls, 0);
    assert.equal(octokit._state.createCommentCalls, 0);
    assert.equal(octokit._state.getCalls, 0);
    assert.equal(octokit._state.createLabelCalls, 0);
  });

  it('serializes two identical reports submitted concurrently so only one GitHub issue is created', async () => {
    const sameFields = {
      title: `Concurrent duplicate bug ${runMarker}`,
      summary: `Same concurrent summary ${runMarker}`,
      steps: ['Open checkout', 'Click pay now'],
      expected: 'Order completes once',
      actual: 'Checkout hangs',
      browser: 'Chrome 130',
      severity: 'high',
      component: 'payments',
    };
    const first = await createTestReport(sameFields);
    const second = await createTestReport(sameFields);
    const octokit = createMockGitHub({ startingIssueNumber: 8400 });

    const [firstResult, secondResult] = await Promise.all([
      syncReportToGitHub(first.report._id, syncDeps(octokit)),
      syncReportToGitHub(second.report._id, syncDeps(octokit)),
    ]);

    assert.equal(octokit._state.createCalls, 1);
    assert.equal(octokit._state.createCommentCalls, 1);
    const createdIssue = octokit._state.issues.get(8400);
    assert.ok(createdIssue, 'First report should create issue #8400');
    assert.equal((octokit._state.comments.get(8400) || []).length, 1);
    assert.equal(firstResult.report.github.issueNumber, 8400);
    assert.equal(secondResult.report.github.issueNumber, 8400);

    const storedReports = await Report.find({
      _id: { $in: [first.report._id, second.report._id] },
    }).lean();
    const statuses = storedReports.map((r) => r.status).sort();
    assert.deepEqual(statuses, ['duplicate_linked', 'synced']);
    assert.deepEqual(
      storedReports.map((r) => r.github.issueNumber),
      [8400, 8400]
    );
  });
});
