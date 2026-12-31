import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../src/config/env.js';
import {
  buildDuplicateCommentBody,
  buildDuplicateCommentMarker,
  cosineSimilarity,
  findBestDuplicateMatch,
  findExistingDuplicateComment,
  getRepoKey,
} from '../src/services/duplicate.service.js';
import {
  embedText,
  hashEmbeddingText,
  prepareEmbeddingText,
} from '../src/services/embedding.service.js';
import {
  indexIssue,
  syncAllGitHubIssues,
} from '../src/services/issueIndex.service.js';
import {
  createMemoryIssueVectorModel,
  fakeEmbedding,
} from './helpers/phase5.js';

function unitVector(index = 0, dims = env.geminiEmbeddingDimensions) {
  const vector = Array(dims).fill(0);
  vector[index] = 1;
  return vector;
}

describe('Phase 5 embedding, similarity, and issue indexing units', () => {
  it('computes cosine similarity and handles invalid/zero vectors', () => {
    assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
    assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
    assert.equal(cosineSimilarity([1, 0], [-1, 0]), -1);
    assert.equal(cosineSimilarity([0, 0], [1, 0]), 0);
    assert.equal(cosineSimilarity([1], [1, 0]), 0);
  });

  it('redacts, removes hidden markers, and truncates embedding input', () => {
    const prepared = prepareEmbeddingText(
      `Contact alice@example.com password=supersecret123 <!-- idempotency-key: secret -->`,
      90
    );
    assert.doesNotMatch(prepared, /alice@example\.com/);
    assert.doesNotMatch(prepared, /supersecret123/);
    assert.doesNotMatch(prepared, /idempotency-key/);
    assert.match(prepared, /\[REDACTED_EMAIL\]/);
    assert.ok(prepared.length <= 90);
    assert.equal(hashEmbeddingText(prepared), hashEmbeddingText(prepared));
  });

  it('calls Gemini embedding client with env model/dimensions and returns vector', async () => {
    let captured = null;
    const vector = unitVector(2);
    const client = {
      models: {
        embedContent: async (params) => {
          captured = params;
          return { embeddings: [{ values: vector }] };
        },
      },
    };

    const result = await embedText('Login page crashes', { client });
    assert.deepEqual(result, vector);
    assert.equal(captured.model, env.geminiEmbeddingModel);
    assert.equal(captured.config.outputDimensionality, env.geminiEmbeddingDimensions);
    assert.equal(captured.contents, 'Login page crashes');
  });

  it('maps embedding provider errors safely without leaking raw provider text', async () => {
    const client = {
      models: {
        embedContent: async () => {
          const err = new Error('quota exceeded for secret-provider-detail');
          err.status = 429;
          throw err;
        },
      },
    };

    await assert.rejects(
      () => embedText('Login page crashes', { client }),
      (err) =>
        err.code === 'EMBEDDING_QUOTA_EXCEEDED' &&
        err.statusCode === 429 &&
        /quota or rate limit/.test(err.message) &&
        !/secret-provider-detail/.test(err.message)
    );
  });

  it('rejects invalid embedding dimensions safely', async () => {
    const client = {
      models: {
        embedContent: async () => ({ embeddings: [{ values: [1, 2, 3] }] }),
      },
    };
    await assert.rejects(
      () => embedText('Login page crashes', { client }),
      (err) => err.code === 'EMBEDDING_INVALID_RESPONSE'
    );
  });

  it('selects the highest similarity above threshold and preserves stored metadata', async () => {
    const repo = getRepoKey('org', 'repo');
    const vectorModel = createMemoryIssueVectorModel();
    const base = {
      repo,
      embeddingModel: env.geminiEmbeddingModel,
      embeddingDimensions: env.geminiEmbeddingDimensions,
    };
    vectorModel.docs.set(`${repo}:10`, {
      ...base,
      issueNumber: 10,
      issueUrl: 'https://github.com/org/repo/issues/10',
      title: 'Login crash',
      state: 'closed',
      embedding: unitVector(0),
    });
    vectorModel.docs.set(`${repo}:11`, {
      ...base,
      issueNumber: 11,
      issueUrl: 'https://github.com/org/repo/issues/11',
      title: 'Half match',
      state: 'open',
      embedding: [0.6, 0.8, ...Array(env.geminiEmbeddingDimensions - 2).fill(0)],
    });

    const match = await findBestDuplicateMatch(unitVector(0), {
      repo,
      vectorModel,
      threshold: 0.82,
    });
    assert.equal(match.isDuplicate, true);
    assert.equal(match.matchedIssueNumber, 10);
    assert.equal(match.matchedIssueState, 'closed');
    assert.equal(match.matchedIssueTitle, 'Login crash');

    const none = await findBestDuplicateMatch(unitVector(5), {
      repo,
      vectorModel,
      threshold: 0.82,
    });
    assert.equal(none.isDuplicate, false);
  });

  it('builds a duplicate comment with hidden marker and redacted fields', () => {
    const report = {
      idempotencyKey: 'key-dup-1',
      extracted: {
        summary: 'Email alice@example.com crashes login',
        steps: ['Open login'],
        expected: 'Dashboard',
        actual: '500 error',
        browser: 'Chrome',
      },
      aiPrediction: { severity: 'high', component: 'auth', confidence: 0.91 },
    };
    const body = buildDuplicateCommentBody(report);
    assert.doesNotMatch(body, /alice@example\.com/);
    assert.match(body, /\[REDACTED_EMAIL\]/);
    assert.ok(body.includes(buildDuplicateCommentMarker('key-dup-1')));
    assert.doesNotMatch(body, /<!-- idempotency-key:/);
  });

  it('detects existing duplicate comments across comment pages', async () => {
    const calls = [];
    const octokit = {
      rest: {
        issues: {
          listComments: async (params) => {
            calls.push(params.page);
            if (params.page === 1) {
              return {
                data: Array.from({ length: 100 }, (_, i) => ({ body: `comment ${i}` })),
              };
            }
            return {
              data: [{ body: `Existing\n${buildDuplicateCommentMarker('key-1')}` }],
            };
          },
        },
      },
    };
    const found = await findExistingDuplicateComment(
      octokit,
      'org',
      'repo',
      10,
      'key-1'
    );
    assert.ok(found);
    assert.deepEqual(calls, [1, 2]);
  });

  it('indexes direct GitHub issues, skips PRs, and refreshes metadata without re-embedding unchanged text', async () => {
    const vectorModel = createMemoryIssueVectorModel();
    let embedCalls = 0;
    const embedText = async () => {
      embedCalls += 1;
      return fakeEmbedding(0.02);
    };
    const octokit = {
      rest: {
        issues: {
          listForRepo: async ({ page }) => ({
            data:
              page === 1
                ? [
                    {
                      number: 5,
                      title: 'Directly created issue',
                      body: 'Created on GitHub UI',
                      html_url: 'https://github.com/org/repo/issues/5',
                      state: 'open',
                      labels: [{ name: 'bug' }],
                      assignees: [{ login: 'alice' }],
                    },
                    {
                      number: 6,
                      title: 'A pull request',
                      body: 'PR body',
                      pull_request: { url: 'https://api.github.com/repos/org/repo/pulls/6' },
                    },
                  ]
                : [],
          }),
        },
      },
    };

    const first = await syncAllGitHubIssues({
      octokit,
      owner: 'org',
      repo: 'repo',
      vectorModel,
      embedText,
    });
    assert.equal(first.totalIssues, 1);
    assert.equal(first.indexed, 1);
    assert.equal(embedCalls, 1);

    const repo = getRepoKey('org', 'repo');
    const stored = await vectorModel.findOne({ repo, issueNumber: 5 }).select('+embedding').lean();
    assert.equal(stored.state, 'open');
    assert.deepEqual(stored.labels, ['bug']);
    assert.deepEqual(stored.assignees, ['alice']);
    assert.equal(stored.embedding.length, env.geminiEmbeddingDimensions);

    // Second run with same text: metadata-only update, no re-embed.
    octokit.rest.issues.listForRepo = async ({ page }) => ({
      data:
        page === 1
          ? [
              {
                number: 5,
                title: 'Directly created issue',
                body: 'Created on GitHub UI',
                html_url: 'https://github.com/org/repo/issues/5',
                state: 'closed',
                labels: [{ name: 'bug' }],
                assignees: [],
              },
            ]
          : [],
    });
    const second = await syncAllGitHubIssues({
      octokit,
      owner: 'org',
      repo: 'repo',
      vectorModel,
      embedText,
    });
    assert.equal(second.metadataUpdated, 1);
    assert.equal(embedCalls, 1);
    const refreshed = await vectorModel.findOne({ repo, issueNumber: 5 }).select('+embedding').lean();
    assert.equal(refreshed.state, 'closed');

    // Changed body: re-embed and replace text snapshot.
    octokit.rest.issues.listForRepo = async ({ page }) => ({
      data:
        page === 1
          ? [
              {
                number: 5,
                title: 'Directly created issue',
                body: 'Updated description on GitHub',
                html_url: 'https://github.com/org/repo/issues/5',
                state: 'open',
                labels: [],
                assignees: [],
              },
            ]
          : [],
    });
    const third = await syncAllGitHubIssues({
      octokit,
      owner: 'org',
      repo: 'repo',
      vectorModel,
      embedText,
    });
    assert.equal(third.reindexed, 1);
    assert.equal(embedCalls, 2);
    const reindexed = await vectorModel.findOne({ repo, issueNumber: 5 }).select('+embedding').lean();
    assert.match(reindexed.textSnapshot, /Updated description/);
  });

  it('indexIssue creates a new vector document for a directly-created issue', async () => {
    const vectorModel = createMemoryIssueVectorModel();
    const result = await indexIssue({
      owner: 'org',
      repo: 'repo',
      issue: {
        number: 77,
        title: 'Direct issue',
        body: 'Reported directly on GitHub',
        state: 'open',
      },
      vectorModel,
      embedText: async () => fakeEmbedding(0.03),
    });
    assert.equal(result.action, 'indexed');
    assert.equal(result.issueNumber, 77);
    assert.equal(vectorModel.docs.size, 1);
  });
});
