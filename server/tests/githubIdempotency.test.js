import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../src/config/env.js';
import { Report } from '../src/models/Report.js';
import {
  createOctokitClient,
  syncReportToGitHub,
} from '../src/services/github.service.js';
import {
  createMemoryIssueVectorModel,
  fakeEmbedText,
  noDuplicateDetector,
} from './helpers/phase5.js';

describe('GitHub idempotency direct inspection and config checks', () => {
  const originalFindOneAndUpdate = Report.findOneAndUpdate;
  const originalFindByIdAndUpdate = Report.findByIdAndUpdate;
  const originalGithubToken = env.githubToken;
  const originalGithubOwner = env.githubOwner;
  const originalGithubRepo = env.githubRepo;

  afterEach(() => {
    Report.findOneAndUpdate = originalFindOneAndUpdate;
    Report.findByIdAndUpdate = originalFindByIdAndUpdate;
    env.githubToken = originalGithubToken;
    env.githubOwner = originalGithubOwner;
    env.githubRepo = originalGithubRepo;
  });

  it('recovers a marker from recent issues directly before using Search', async () => {
    const reportDoc = {
      _id: '507f1f77bcf86cd799439031',
      idempotencyKey: 'key-direct-recovery',
      status: 'approved',
      extracted: { title: 'Direct recovery test', summary: 'Test' },
      aiPrediction: {
        type: 'bug',
        severity: 'high',
        component: 'api',
        confidence: 0.9,
      },
      adminReview: {},
    };
    const marker = '<!-- idempotency-key: key-direct-recovery -->';

    let listParams = null;
    let searchCalls = 0;
    let createCalls = 0;

    const mockOctokit = {
      rest: {
        issues: {
          listForRepo: async (params) => {
            listParams = params;
            return {
              data: [
                {
                  number: 12,
                  html_url: 'https://github.com/org/repo/pull/12',
                  state: 'open',
                  body: marker,
                  pull_request: { url: 'https://api.github.com/repos/org/repo/pulls/12' },
                },
                {
                  number: 55,
                  html_url: 'https://github.com/org/repo/issues/55',
                  state: 'open',
                  body: `Existing issue body\n\n${marker}`,
                },
              ],
            };
          },
          create: async () => {
            createCalls += 1;
            return { data: { number: 999, html_url: 'https://github.com/org/repo/issues/999' } };
          },
        },
        search: {
          issuesAndPullRequests: async () => {
            searchCalls += 1;
            return { data: { items: [] } };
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

    assert.equal(listParams.state, 'all');
    assert.equal(listParams.sort, 'updated');
    assert.equal(listParams.direction, 'desc');
    assert.equal(listParams.per_page, 100);
    assert.equal(searchCalls, 0);
    assert.equal(createCalls, 0);
    assert.equal(result.alreadySynced, true);
    assert.equal(result.recovered, true);
    assert.equal(result.report.github.issueNumber, 55);
    assert.equal(result.report.status, 'synced');
  });

  it('falls back to GitHub Search when direct inspection finds no marker', async () => {
    const reportDoc = {
      _id: '507f1f77bcf86cd799439032',
      idempotencyKey: 'key-search-fallback',
      status: 'approved',
      extracted: { title: 'Search fallback test', summary: 'Test' },
      aiPrediction: {
        type: 'bug',
        severity: 'low',
        component: 'ui',
        confidence: 0.8,
      },
      adminReview: {},
    };

    let directCalls = 0;
    let searchCalls = 0;
    let createCalls = 0;

    const mockOctokit = {
      rest: {
        issues: {
          listForRepo: async () => {
            directCalls += 1;
            return {
              data: [
                {
                  number: 10,
                  html_url: 'https://github.com/org/repo/issues/10',
                  state: 'open',
                  body: 'Unrelated issue',
                },
              ],
            };
          },
          create: async () => {
            createCalls += 1;
            return { data: {} };
          },
        },
        search: {
          issuesAndPullRequests: async () => {
            searchCalls += 1;
            return {
              data: {
                items: [
                  {
                    number: 77,
                    html_url: 'https://github.com/org/repo/issues/77',
                    state: 'open',
                  },
                ],
              },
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
      routingLock: null,
      duplicateDetector: noDuplicateDetector,
      embedText: fakeEmbedText,
      issueVectorModel: createMemoryIssueVectorModel(),
    });

    assert.equal(directCalls, 1);
    assert.equal(searchCalls, 1);
    assert.equal(createCalls, 0);
    assert.equal(result.alreadySynced, true);
    assert.equal(result.recovered, true);
    assert.equal(result.report.github.issueNumber, 77);
  });

  it('rejects placeholder GitHub token and owner/repo configuration safely', async () => {
    env.githubToken = 'your_github_pat_here';
    assert.throws(
      () => createOctokitClient(),
      (err) =>
        err.code === 'GITHUB_NOT_CONFIGURED' &&
        err.statusCode === 503 &&
        /GITHUB_TOKEN is not configured/.test(err.message)
    );

    env.githubOwner = 'your_github_username_or_org';
    env.githubRepo = 'github-project';
    await assert.rejects(
      () => syncReportToGitHub('507f1f77bcf86cd799439033', {}),
      (err) =>
        err.code === 'GITHUB_NOT_CONFIGURED' &&
        err.statusCode === 503 &&
        /GITHUB_OWNER and GITHUB_REPO/.test(err.message)
    );
  });
});
