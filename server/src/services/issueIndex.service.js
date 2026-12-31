import { env } from '../config/env.js';
import { IssueVector } from '../models/IssueVector.js';
import {
  buildIssueEmbeddingText,
  getRepoKey,
} from './duplicate.service.js';
import {
  embedText as defaultEmbedText,
  hashEmbeddingText,
} from './embedding.service.js';
import { withRetry } from './retry.js';

function issueUrlFor(owner, repo, issue) {
  return (
    issue?.html_url ||
    `https://github.com/${owner}/${repo}/issues/${issue?.number}`
  );
}

function normalizeLabels(labels) {
  return (Array.isArray(labels) ? labels : [])
    .map((label) => (typeof label === 'string' ? label : label?.name))
    .filter((label) => typeof label === 'string' && label.length > 0);
}

function normalizeAssignees(assignees) {
  return (Array.isArray(assignees) ? assignees : [])
    .map((assignee) => (typeof assignee === 'string' ? assignee : assignee?.login))
    .filter((assignee) => typeof assignee === 'string' && assignee.length > 0);
}

async function findExistingVector(vectorModel, repo, issueNumber) {
  let query = vectorModel.findOne({ repo, issueNumber });
  if (typeof query?.select === 'function') query = query.select('+embedding');
  if (typeof query?.lean === 'function') query = query.lean();
  return Promise.resolve(query);
}

async function upsertIssueVector(vectorModel, repo, issueNumber, fields) {
  let query = vectorModel.findOneAndUpdate(
    { repo, issueNumber },
    { $set: fields },
    {
      upsert: true,
      new: true,
      runValidators: true,
      setDefaultsOnInsert: true,
    }
  );
  if (typeof query?.lean === 'function') query = query.lean();
  return Promise.resolve(query);
}

/**
 * Indexes or refreshes one GitHub issue. Re-embeds only when the normalized
 * text changed, embedding model/dimensions changed, or the vector is missing.
 */
export async function indexIssue({
  owner,
  repo,
  issue,
  embedText = defaultEmbedText,
  embeddingClient,
  vectorModel = IssueVector,
  now = new Date(),
}) {
  if (!issue || !Number.isInteger(issue.number) || issue.number < 1) {
    throw new Error('A valid GitHub issue is required for indexing.');
  }

  const repoKey = getRepoKey(owner, repo);
  const issueNumber = issue.number;
  const textSnapshot = buildIssueEmbeddingText(issue);
  const contentHash = hashEmbeddingText(textSnapshot);
  const existing = await findExistingVector(vectorModel, repoKey, issueNumber);

  const sameEmbeddingConfig =
    existing &&
    Array.isArray(existing.embedding) &&
    existing.embedding.length === env.geminiEmbeddingDimensions &&
    existing.embeddingModel === env.geminiEmbeddingModel &&
    existing.embeddingDimensions === env.geminiEmbeddingDimensions;
  const sameContent = existing?.contentHash === contentHash;
  const needsEmbedding = !(sameContent && sameEmbeddingConfig);

  let embedding = existing?.embedding;
  if (needsEmbedding) {
    embedding = await embedText(textSnapshot, { client: embeddingClient });
    if (
      !Array.isArray(embedding) ||
      embedding.length !== env.geminiEmbeddingDimensions ||
      !embedding.every((value) => typeof value === 'number' && Number.isFinite(value))
    ) {
      const err = new Error('Embedding service returned an invalid issue vector.');
      err.code = 'EMBEDDING_INVALID_RESPONSE';
      err.statusCode = 502;
      throw err;
    }
  }

  const state = issue.state === 'closed' ? 'closed' : 'open';
  const fields = {
    repo: repoKey,
    issueNumber,
    issueUrl: issueUrlFor(owner, repo, issue),
    title: issue.title || '',
    textSnapshot,
    contentHash,
    embedding,
    embeddingModel: env.geminiEmbeddingModel,
    embeddingDimensions: env.geminiEmbeddingDimensions,
    state,
    labels: normalizeLabels(issue.labels),
    assignees: normalizeAssignees(issue.assignees),
    lastIndexedAt: now,
  };

  await upsertIssueVector(vectorModel, repoKey, issueNumber, fields);

  return {
    action: needsEmbedding
      ? existing
        ? 'reindexed'
        : 'indexed'
      : 'metadata_updated',
    repo: repoKey,
    issueNumber,
    issueUrl: fields.issueUrl,
    title: fields.title,
    state: fields.state,
    contentChanged: !sameContent,
    lastIndexedAt: now,
  };
}

export async function refreshIssueVectorFromIssue(options) {
  return indexIssue(options);
}

/**
 * Fetches the latest issue state/text from GitHub before a duplicate comment
 * and refreshes the stored vector for that matched issue.
 */
export async function fetchAndRefreshIssueVector({
  octokit,
  owner,
  repo,
  issueNumber,
  embedText = defaultEmbedText,
  embeddingClient,
  vectorModel = IssueVector,
}) {
  const response = await withRetry(() =>
    octokit.rest.issues.get({
      owner,
      repo,
      issue_number: issueNumber,
    })
  );
  const issue = response?.data;
  if (!issue) {
    const err = new Error(`GitHub issue #${issueNumber} was not found.`);
    err.statusCode = 502;
    err.code = 'GITHUB_ISSUE_CHECK_FAILED';
    throw err;
  }

  const indexResult = await indexIssue({
    owner,
    repo,
    issue: { ...issue, number: issue.number || issueNumber },
    embedText,
    embeddingClient,
    vectorModel,
  });

  return { issue, indexResult };
}

/**
 * Fetches every repository issue (including directly-created GitHub issues)
 * and indexes/refreshes it. One failed issue does not abort the whole run.
 */
export async function syncAllGitHubIssues({
  octokit,
  owner,
  repo,
  embedText = defaultEmbedText,
  embeddingClient,
  vectorModel = IssueVector,
  onProgress,
}) {
  const summary = {
    repo: getRepoKey(owner, repo),
    totalIssues: 0,
    indexed: 0,
    reindexed: 0,
    metadataUpdated: 0,
    failed: [],
  };

  const maxPages = 100;
  for (let page = 1; page <= maxPages; page += 1) {
    const response = await withRetry(() =>
      octokit.rest.issues.listForRepo({
        owner,
        repo,
        state: 'all',
        sort: 'updated',
        direction: 'desc',
        per_page: 100,
        page,
      })
    );
    const issues = response?.data || [];

    for (const issue of issues) {
      if (!issue || issue.pull_request || !Number.isInteger(issue.number)) continue;
      summary.totalIssues += 1;
      try {
        const result = await indexIssue({
          owner,
          repo,
          issue,
          embedText,
          embeddingClient,
          vectorModel,
        });
        if (result.action === 'indexed') summary.indexed += 1;
        else if (result.action === 'reindexed') summary.reindexed += 1;
        else summary.metadataUpdated += 1;
        if (typeof onProgress === 'function') {
          onProgress(result);
        }
      } catch (err) {
        summary.failed.push({
          issueNumber: issue.number,
          code: err?.code || 'INDEX_FAILED',
          message: err?.message || 'Failed to index issue.',
        });
      }
    }

    if (issues.length < 100) break;
  }

  return summary;
}
