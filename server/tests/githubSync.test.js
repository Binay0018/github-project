import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Report } from '../src/models/Report.js';
import {
  buildIssueBody,
  syncReportToGitHub,
} from '../src/services/github.service.js';
import {
  approveAndSyncReport,
  rejectReport,
} from '../src/services/report.service.js';
import {
  createMemoryIssueVectorModel,
  fakeEmbedText,
  noDuplicateDetector,
} from './helpers/phase5.js';

describe('GitHub sync, idempotency, approval, and rejection', () => {
  const originalFindOneAndUpdate = Report.findOneAndUpdate;
  const originalFindById = Report.findById;
  const originalFindByIdAndUpdate = Report.findByIdAndUpdate;

  afterEach(() => {
    Report.findOneAndUpdate = originalFindOneAndUpdate;
    Report.findById = originalFindById;
    Report.findByIdAndUpdate = originalFindByIdAndUpdate;
  });

  it('formats GitHub issue body with hidden idempotency marker', () => {
    const body = buildIssueBody({
      idempotencyKey: 'idem-1234',
      extracted: {
        summary: 'Login button hangs',
        steps: ['Open /login', 'Click Submit'],
        expected: 'User logs in',
        actual: 'Spinner spins forever',
        browser: 'Chrome 130',
      },
      aiPrediction: {
        severity: 'high',
        component: 'auth',
        confidence: 0.92,
      },
    });

    assert.match(body, /## Summary/);
    assert.match(body, /1\. Open \/login/);
    assert.match(body, /Confidence: 92%/);
    assert.match(body, /<!-- idempotency-key: idem-1234 -->/);
  });

  it('creates a GitHub issue with labels and assignees using mocked Octokit', async () => {
    const reportDoc = {
      _id: '507f1f77bcf86cd799439022',
      idempotencyKey: 'key-abc',
      status: 'approved',
      extracted: {
        title: 'Auth crash',
        summary: 'Login fails with 500',
        steps: ['Click login'],
        expected: 'Dashboard loads',
        actual: '500 error',
        browser: 'Firefox',
      },
      aiPrediction: {
        type: 'bug',
        severity: 'high',
        component: 'auth',
        confidence: 0.9,
      },
      adminReview: {},
    };

    let createdIssuePayload = null;
    const mockOctokit = {
      rest: {
        search: {
          issuesAndPullRequests: async () => ({ data: { items: [] } }),
        },
        issues: {
          listLabelsForRepo: async () => ({
            data: [{ name: 'bug' }, { name: 'priority:high' }],
          }),
          createLabel: async () => ({ data: {} }),
          create: async (payload) => {
            createdIssuePayload = payload;
            return {
              data: { number: 42, html_url: 'https://github.com/org/repo/issues/42' },
            };
          },
        },
      },
    };

    Report.findOneAndUpdate = async () => reportDoc;
    Report.findByIdAndUpdate = async (_id, update) => ({
      ...reportDoc,
      ...update.$set,
    });

    const result = await syncReportToGitHub(reportDoc._id, {
      owner: 'org',
      repo: 'repo',
      octokit: mockOctokit,
      assigneeMap: { auth: 'alice-auth' },
      routingLock: null,
      duplicateDetector: noDuplicateDetector,
      embedText: fakeEmbedText,
      issueVectorModel: createMemoryIssueVectorModel(),
    });

    assert.equal(result.alreadySynced, false);
    assert.equal(result.report.status, 'synced');
    assert.equal(result.report.github.issueNumber, 42);
    assert.deepEqual(createdIssuePayload.assignees, ['alice-auth']);
    assert.deepEqual(createdIssuePayload.labels.sort(), [
      'bug',
      'component:auth',
      'priority:high',
    ]);
  });

  it('recovers existing GitHub issue by idempotencyKey without creating a duplicate', async () => {
    const reportDoc = {
      _id: '507f1f77bcf86cd799439023',
      idempotencyKey: 'key-retry',
      status: 'approved',
      extracted: { title: 'Duplicate prevention test', summary: 'Test' },
      aiPrediction: { type: 'bug', severity: 'low', component: 'ui', confidence: 0.8 },
    };

    let createCalled = false;
    const mockOctokit = {
      rest: {
        search: {
          issuesAndPullRequests: async () => ({
            data: {
              items: [
                {
                  number: 99,
                  html_url: 'https://github.com/org/repo/issues/99',
                  state: 'open',
                },
              ],
            },
          }),
        },
        issues: {
          create: async () => {
            createCalled = true;
            return { data: {} };
          },
        },
      },
    };

    Report.findOneAndUpdate = async () => reportDoc;
    Report.findByIdAndUpdate = async (_id, update) => ({
      ...reportDoc,
      ...update.$set,
    });

    const result = await syncReportToGitHub(reportDoc._id, {
      owner: 'org',
      repo: 'repo',
      octokit: mockOctokit,
      routingLock: null,
      duplicateDetector: noDuplicateDetector,
      embedText: fakeEmbedText,
      issueVectorModel: createMemoryIssueVectorModel(),
    });

    assert.equal(createCalled, false);
    assert.equal(result.alreadySynced, true);
    assert.equal(result.recovered, true);
    assert.equal(result.report.github.issueNumber, 99);
  });

  it('prevents duplicate issues on concurrent or repeated approval requests', async () => {
    const syncedReport = {
      _id: '507f1f77bcf86cd799439024',
      status: 'synced',
      aiPrediction: { type: 'bug' },
      github: { issueNumber: 77, issueUrl: 'https://github.com/org/repo/issues/77' },
    };

    Report.findById = async () => syncedReport;

    const res = await approveAndSyncReport(syncedReport._id, {}, null);
    assert.equal(res.alreadySynced, true);
    assert.equal(res.report.github.issueNumber, 77);
  });

  it('blocks questions from creating GitHub issues and supports rejecting reports', async () => {
    Report.findById = async () => ({
      _id: '507f1f77bcf86cd799439025',
      status: 'answered',
      aiPrediction: { type: 'question' },
    });

    await assert.rejects(
      () => approveAndSyncReport('507f1f77bcf86cd799439025', {}),
      /Questions are answered directly/
    );

    let saved = false;
    const pendingDoc = {
      _id: '507f1f77bcf86cd799439026',
      status: 'pending_review',
      adminReview: {},
      save: async () => {
        saved = true;
      },
    };
    Report.findById = async () => pendingDoc;

    const rejected = await rejectReport(pendingDoc._id, '507f1f77bcf86cd799439011');
    assert.equal(saved, true);
    assert.equal(rejected.status, 'rejected');
    assert.equal(rejected.adminReview.reviewed, true);
  });
});
