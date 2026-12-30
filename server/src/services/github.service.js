import { Octokit } from 'octokit';
import { env } from '../config/env.js';
import {
  LABEL_COLORS,
  getAssigneesForComponent,
  getLabelsForReport,
} from '../config/routingMap.js';
import { Report } from '../models/Report.js';
import { withRetry } from './retry.js';

export function createOctokitClient(token = env.githubToken) {
  if (!token || token === 'your_github_pat_here') {
    throw new Error('GITHUB_TOKEN is not configured in .env');
  }
  return new Octokit({ auth: token });
}

export function buildIssueBody(report) {
  const extracted = report.extracted || {};
  const ai = report.aiPrediction || {};

  const stepsLines =
    Array.isArray(extracted.steps) && extracted.steps.length > 0
      ? extracted.steps.map((s, idx) => `${idx + 1}. ${s}`).join('\n')
      : '1. Not specified';

  const confidencePct =
    typeof ai.confidence === 'number'
      ? `${Math.round(ai.confidence * 100)}%`
      : 'N/A';

  return `## Summary
${extracted.summary || 'No summary provided.'}

## Steps to Reproduce
${stepsLines}

## Expected Result
${extracted.expected || 'Not specified'}

## Actual Result
${extracted.actual || 'Not specified'}

## Environment
${extracted.browser || 'Not specified'}

## AI Classification
- Severity: ${ai.severity || 'medium'}
- Component: ${ai.component || 'other'}
- Confidence: ${confidencePct}

<!-- idempotency-key: ${report.idempotencyKey} -->`;
}

/**
 * Ensures all required labels exist in the repository before creating an issue.
 * Safely ignores 422 "already_exists" responses, but propagates real failures.
 */
export async function ensureLabelsExist(octokit, owner, repo, labels) {
  if (!labels.length) return;

  const existingResp = await withRetry(() =>
    octokit.rest.issues.listLabelsForRepo({
      owner,
      repo,
      per_page: 100,
    })
  );

  const existingNames = new Set(
    (existingResp.data || []).map((l) => l.name.toLowerCase())
  );

  for (const label of labels) {
    if (existingNames.has(label.toLowerCase())) continue;

    try {
      await withRetry(() =>
        octokit.rest.issues.createLabel({
          owner,
          repo,
          name: label,
          color: LABEL_COLORS[label] || 'ededed',
        })
      );
    } catch (err) {
      const status = err?.status || err?.response?.status;
      if (status !== 422) {
        throw err;
      }
    }
  }
}

/**
 * Checks GitHub for an existing issue containing the hidden idempotency marker
 * so partial failures (issue created, response lost) never create duplicates.
 */
export async function findExistingIssueByIdempotencyKey(
  octokit,
  owner,
  repo,
  idempotencyKey
) {
  const query = `repo:${owner}/${repo} is:issue "idempotency-key: ${idempotencyKey}" in:body`;
  const resp = await withRetry(() =>
    octokit.rest.search.issuesAndPullRequests({
      q: query,
      per_page: 1,
    })
  );

  const match = resp?.data?.items?.[0];
  if (!match) return null;

  return {
    issueNumber: match.number,
    issueUrl: match.html_url,
    state: match.state === 'closed' ? 'closed' : 'open',
  };
}

/**
 * Atomically claims an approved bug/feature_request report and creates a GitHub issue.
 * Idempotent under concurrent requests and partial network failures.
 */
export async function syncReportToGitHub(reportId, deps = {}) {
  const owner = deps.owner || env.githubOwner;
  const repo = deps.repo || env.githubRepo;

  if (!owner || !repo || owner === 'your_github_username_or_org') {
    throw new Error('GITHUB_OWNER and GITHUB_REPO must be configured in .env');
  }

  // Atomic claim: only transition approved bug/feature_request reports -> creating_issue
  const claimed = await Report.findOneAndUpdate(
    {
      _id: reportId,
      status: 'approved',
      'aiPrediction.type': { $in: ['bug', 'feature_request'] },
    },
    { $set: { status: 'creating_issue' } },
    { new: true }
  );

  if (!claimed) {
    const existing = await Report.findById(reportId);
    if (!existing) {
      const err = new Error('Report not found.');
      err.statusCode = 404;
      throw err;
    }
    if (existing.status === 'synced' || existing.status === 'closed') {
      return { alreadySynced: true, report: existing };
    }
    if (existing.status === 'creating_issue') {
      const err = new Error('GitHub issue creation is already in progress for this report.');
      err.statusCode = 409;
      throw err;
    }
    const err = new Error(
      `Report with status "${existing.status}" and type "${existing.aiPrediction?.type}" is not eligible for GitHub issue creation.`
    );
    err.statusCode = 400;
    throw err;
  }

  const octokit = deps.octokit || createOctokitClient();
  const labels = getLabelsForReport(claimed);
  const effectiveComponent =
    claimed.adminReview?.component || claimed.aiPrediction?.component;
  const assignees = getAssigneesForComponent(
    effectiveComponent,
    deps.assigneeMap
  );

  try {
    // Recover existing issue if a previous attempt succeeded on GitHub but failed before DB save
    const recovered = await findExistingIssueByIdempotencyKey(
      octokit,
      owner,
      repo,
      claimed.idempotencyKey
    );

    if (recovered) {
      const updated = await Report.findByIdAndUpdate(
        claimed._id,
        {
          $set: {
            status: recovered.state === 'closed' ? 'closed' : 'synced',
            github: {
              issueNumber: recovered.issueNumber,
              issueUrl: recovered.issueUrl,
              action: 'created',
              labels,
              assignees,
              state: recovered.state,
            },
          },
        },
        { new: true }
      );
      return { alreadySynced: true, recovered: true, report: updated };
    }

    await ensureLabelsExist(octokit, owner, repo, labels);

    const title = claimed.extracted?.title || 'Untitled Support Report';
    const body = buildIssueBody(claimed);

    const created = await withRetry(() =>
      octokit.rest.issues.create({
        owner,
        repo,
        title,
        body,
        labels,
        ...(assignees.length > 0 ? { assignees } : {}),
      })
    );

    const updated = await Report.findByIdAndUpdate(
      claimed._id,
      {
        $set: {
          status: 'synced',
          github: {
            issueNumber: created.data.number,
            issueUrl: created.data.html_url,
            action: 'created',
            labels,
            assignees,
            state: 'open',
          },
        },
      },
      { new: true }
    );

    return { alreadySynced: false, report: updated };
  } catch (err) {
    // Revert status back to approved so it can be retried safely
    await Report.findByIdAndUpdate(claimed._id, {
      $set: { status: 'approved' },
    });
    throw err;
  }
}
