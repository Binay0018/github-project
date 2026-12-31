import { Octokit } from 'octokit';
import { env } from '../config/env.js';
import { isPlaceholderValue } from '../config/envUtils.js';
import {
  LABEL_COLORS,
  getAssigneesForComponent,
  getLabelsForReport,
} from '../config/routingMap.js';
import { Report } from '../models/Report.js';
import { withRetry } from './retry.js';
import {
  buildDuplicateCommentBody,
  detectDuplicateForReport,
  findExistingDuplicateComment,
  getRepoKey,
} from './duplicate.service.js';
import {
  fetchAndRefreshIssueVector,
  refreshIssueVectorFromIssue,
} from './issueIndex.service.js';
import {
  acquireRepoRoutingLock,
  releaseRepoRoutingLock,
} from './routingLock.service.js';

function configError(message, code = 'GITHUB_NOT_CONFIGURED') {
  const err = new Error(message);
  err.statusCode = 503;
  err.code = code;
  return err;
}

function safeLogError(err) {
  return err?.code || err?.message || 'unknown error';
}

export function createOctokitClient(token = env.githubToken) {
  if (isPlaceholderValue(token)) {
    throw configError('GITHUB_TOKEN is not configured in .env');
  }
  return new Octokit({ auth: token.trim() });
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
 * Inspects recent repository issues directly for the hidden idempotency marker.
 * This avoids relying solely on GitHub's Search index, which can lag or miss
 * freshly created issues.
 */
export async function findExistingIssueByDirectInspection(
  octokit,
  owner,
  repo,
  idempotencyKey
) {
  // Existing unit-test doubles may not define this optional method; real
  // Octokit clients always provide it.
  if (typeof octokit?.rest?.issues?.listForRepo !== 'function') {
    return null;
  }

  const marker = `<!-- idempotency-key: ${idempotencyKey} -->`;
  const resp = await withRetry(() =>
    octokit.rest.issues.listForRepo({
      owner,
      repo,
      state: 'all',
      sort: 'updated',
      direction: 'desc',
      per_page: 100,
    })
  );

  const match = (resp?.data || []).find(
    (issue) =>
      issue &&
      !issue.pull_request &&
      typeof issue.body === 'string' &&
      issue.body.includes(marker)
  );

  if (!match) return null;

  return {
    issueNumber: match.number,
    issueUrl: match.html_url,
    state: match.state === 'closed' ? 'closed' : 'open',
  };
}

/**
 * Checks GitHub Search for an existing issue containing the hidden idempotency
 * marker as a fallback for issues older than the direct-inspection window.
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

function buildDuplicateMatchField(match) {
  return {
    isDuplicate: Boolean(match?.isDuplicate),
    matchedIssueNumber: Number.isInteger(match?.matchedIssueNumber)
      ? match.matchedIssueNumber
      : null,
    matchedIssueUrl: match?.matchedIssueUrl || '',
    matchedIssueTitle: match?.matchedIssueTitle || '',
    matchedIssueState: ['open', 'closed'].includes(match?.matchedIssueState)
      ? match.matchedIssueState
      : null,
    similarity: typeof match?.similarity === 'number' ? match.similarity : 0,
    comparisonVerdict: ['same', 'different', 'unsure'].includes(
      match?.comparisonVerdict
    )
      ? match.comparisonVerdict
      : null,
    comparisonReason:
      typeof match?.comparisonReason === 'string'
        ? match.comparisonReason.slice(0, 500)
        : '',
    checkedAt: new Date(),
  };
}

function matchFromFreshIssue(baseMatch, freshIssue, owner, repo) {
  const issueNumber = freshIssue.number || baseMatch.matchedIssueNumber;
  return {
    isDuplicate: true,
    matchedIssueNumber: issueNumber,
    matchedIssueUrl:
      freshIssue.html_url ||
      baseMatch.matchedIssueUrl ||
      `https://github.com/${owner}/${repo}/issues/${issueNumber}`,
    matchedIssueTitle: freshIssue.title || baseMatch.matchedIssueTitle || '',
    matchedIssueState: freshIssue.state === 'closed' ? 'closed' : 'open',
    similarity: baseMatch.similarity ?? 0,
    comparisonVerdict: ['same', 'different', 'unsure'].includes(
      baseMatch.comparisonVerdict
    )
      ? baseMatch.comparisonVerdict
      : null,
    comparisonReason: baseMatch.comparisonReason || '',
  };
}

function buildCommentedGithubField(match) {
  return {
    issueNumber: match.matchedIssueNumber,
    issueUrl: match.matchedIssueUrl,
    action: 'commented',
    labels: [],
    assignees: [],
    state: 'open',
    closedAt: null,
  };
}

/**
 * Posts a duplicate comment, re-checking for this report's hidden marker before
 * every retry attempt so a transient response failure after a successful write
 * cannot create a second comment.
 */
async function postDuplicateCommentIdempotently({
  octokit,
  owner,
  repo,
  issueNumber,
  idempotencyKey,
  body,
}) {
  return withRetry(async () => {
    const existing = await findExistingDuplicateComment(
      octokit,
      owner,
      repo,
      issueNumber,
      idempotencyKey
    );
    if (existing) return existing;
    return octokit.rest.issues.createComment({
      owner,
      repo,
      issue_number: issueNumber,
      body,
    });
  });
}

async function markDuplicateReview(reportId, reviewReason, match) {
  return Report.findByIdAndUpdate(
    reportId,
    {
      $set: {
        status: 'pending_review',
        reviewReason,
        'aiPrediction.duplicateMatch': buildDuplicateMatchField(match),
      },
    },
    { new: true }
  );
}

async function handleDuplicateCandidate(claimed, match, context) {
  const { owner, repo, octokit, deps } = context;

  const previousNumber = claimed.aiPrediction?.duplicateMatch?.matchedIssueNumber;
  const targets = [];
  if (Number.isInteger(match.matchedIssueNumber) && match.matchedIssueNumber > 0) {
    targets.push(match.matchedIssueNumber);
  }
  if (
    Number.isInteger(previousNumber) &&
    previousNumber > 0 &&
    !targets.includes(previousNumber)
  ) {
    targets.push(previousNumber);
  }

  if (targets.length === 0) {
    const updated = await markDuplicateReview(
      claimed._id,
      'duplicate_check_failed',
      { ...match, isDuplicate: false, matchedIssueNumber: null }
    );
    return { needsReview: true, reason: 'duplicate_check_failed', report: updated };
  }

  // 1. Check idempotency markers before any GitHub write so retries never post
  // a second duplicate comment.
  let existingTarget = null;
  for (const targetNumber of targets) {
    try {
      const existing = await findExistingDuplicateComment(
        octokit,
        owner,
        repo,
        targetNumber,
        claimed.idempotencyKey
      );
      if (existing) {
        existingTarget = targetNumber;
        break;
      }
    } catch (err) {
      console.error(
        `Duplicate comment check failed for issue #${targetNumber}:`,
        safeLogError(err)
      );
      const updated = await markDuplicateReview(
        claimed._id,
        'duplicate_check_failed',
        { ...match, isDuplicate: true, matchedIssueNumber: targetNumber }
      );
      return { needsReview: true, reason: 'duplicate_check_failed', report: updated };
    }
  }

  // 2. Fetch fresh current state/text for an already-linked target before
  // returning success. This also refreshes the stored vector.
  if (existingTarget) {
    let refreshed;
    try {
      refreshed = await fetchAndRefreshIssueVector({
        octokit,
        owner,
        repo,
        issueNumber: existingTarget,
        embedText: deps.embedText,
        embeddingClient: deps.embeddingClient,
        vectorModel: deps.issueVectorModel,
      });
    } catch (err) {
      console.error(
        `Could not refresh matched issue #${existingTarget}:`,
        safeLogError(err)
      );
      const updated = await markDuplicateReview(
        claimed._id,
        'duplicate_check_failed',
        { ...match, isDuplicate: true, matchedIssueNumber: existingTarget }
      );
      return { needsReview: true, reason: 'duplicate_check_failed', report: updated };
    }

    const freshMatch = matchFromFreshIssue(
      { ...match, matchedIssueNumber: existingTarget },
      refreshed.issue,
      owner,
      repo
    );
    if (refreshed.issue.state !== 'open') {
      const updated = await markDuplicateReview(
        claimed._id,
        'matched_closed_issue',
        freshMatch
      );
      return { needsReview: true, reason: 'matched_closed_issue', report: updated };
    }

    const updated = await Report.findByIdAndUpdate(
      claimed._id,
      {
        $set: {
          status: 'duplicate_linked',
          'aiPrediction.duplicateMatch': buildDuplicateMatchField(freshMatch),
          github: buildCommentedGithubField(freshMatch),
        },
      },
      { new: true }
    );
    return { duplicateLinked: true, recovered: true, report: updated };
  }

  // 3. Fetch the matched issue's live state from GitHub. If this fails, do not
  // write anything to GitHub and send the report to admin review.
  const targetNumber = match.matchedIssueNumber;
  let refreshed;
  try {
    refreshed = await fetchAndRefreshIssueVector({
      octokit,
      owner,
      repo,
      issueNumber: targetNumber,
      embedText: deps.embedText,
      embeddingClient: deps.embeddingClient,
      vectorModel: deps.issueVectorModel,
    });
  } catch (err) {
    console.error(
      `Could not verify matched issue #${targetNumber} state:`,
      safeLogError(err)
    );
    const updated = await markDuplicateReview(
      claimed._id,
      'duplicate_check_failed',
      { ...match, isDuplicate: true, matchedIssueNumber: targetNumber }
    );
    return { needsReview: true, reason: 'duplicate_check_failed', report: updated };
  }

  const freshMatch = matchFromFreshIssue(match, refreshed.issue, owner, repo);
  if (refreshed.issue.state !== 'open') {
    const updated = await markDuplicateReview(
      claimed._id,
      'matched_closed_issue',
      freshMatch
    );
    return { needsReview: true, reason: 'matched_closed_issue', report: updated };
  }

  // 4. Persist the intended target/state before posting the comment so retries
  // can inspect the right issue and avoid duplicate comments.
  await Report.findByIdAndUpdate(
    claimed._id,
    {
      $set: {
        status: 'duplicate_linking',
        'aiPrediction.duplicateMatch': buildDuplicateMatchField(freshMatch),
      },
    },
    { new: true }
  );

  await postDuplicateCommentIdempotently({
    octokit,
    owner,
    repo,
    issueNumber: freshMatch.matchedIssueNumber,
    idempotencyKey: claimed.idempotencyKey,
    body: buildDuplicateCommentBody(claimed),
  });

  const updated = await Report.findByIdAndUpdate(
    claimed._id,
    {
      $set: {
        status: 'duplicate_linked',
        'aiPrediction.duplicateMatch': buildDuplicateMatchField(freshMatch),
        github: buildCommentedGithubField(freshMatch),
      },
    },
    { new: true }
  );

  return { duplicateLinked: true, alreadySynced: false, report: updated };
}

async function indexCreatedIssueBestEffort(created, context) {
  const issueData = created?.data;
  if (!issueData || !Number.isInteger(issueData.number)) return;
  try {
    await refreshIssueVectorFromIssue({
      owner: context.owner,
      repo: context.repo,
      issue: issueData,
      embedText: context.deps.embedText,
      embeddingClient: context.deps.embeddingClient,
      vectorModel: context.deps.issueVectorModel,
    });
  } catch (err) {
    console.error(
      `Issue #${issueData.number} was created but could not be indexed:`,
      safeLogError(err)
    );
  }
}

async function runSyncReportToGitHub(reportId, deps, { owner, repo, repoKey }) {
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
    if (
      existing.status === 'synced' ||
      existing.status === 'closed' ||
      existing.status === 'duplicate_linked'
    ) {
      return { alreadySynced: true, report: existing };
    }
    if (
      existing.status === 'creating_issue' ||
      existing.status === 'duplicate_linking'
    ) {
      const err = new Error(
        existing.status === 'duplicate_linking'
          ? 'Duplicate linking to GitHub is already in progress for this report.'
          : 'GitHub issue creation is already in progress for this report.'
      );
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
    // Recover existing issue if a previous attempt succeeded on GitHub but failed before DB save.
    // Inspect recent issues directly first, then fall back to Search for older issues.
    const recovered =
      (await findExistingIssueByDirectInspection(
        octokit,
        owner,
        repo,
        claimed.idempotencyKey
      )) ||
      (await findExistingIssueByIdempotencyKey(
        octokit,
        owner,
        repo,
        claimed.idempotencyKey
      ));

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

    const duplicateDecision = claimed.adminReview?.duplicateDecision;
    if (duplicateDecision !== 'create_new') {
      let duplicateResult;
      try {
        const duplicateDetector =
          deps.duplicateDetector || detectDuplicateForReport;
        duplicateResult = await duplicateDetector(claimed, {
          repo: repoKey,
          embedText: deps.embedText,
          embeddingClient: deps.embeddingClient,
          issueVectorModel: deps.issueVectorModel,
          threshold: deps.duplicateThreshold,
          reviewThreshold:
            deps.duplicateReviewThreshold ?? deps.duplicateThreshold,
          autoLinkThreshold: deps.duplicateAutoLinkThreshold,
          compareDuplicate: deps.compareDuplicate,
          compareClient: deps.compareDuplicateClient,
        });
      } catch (err) {
        console.error(
          'Duplicate detection failed; moving report to admin review:',
          safeLogError(err)
        );
        const updated = await markDuplicateReview(
          claimed._id,
          'duplicate_check_failed',
          null
        );
        return {
          needsReview: true,
          reason: 'duplicate_check_failed',
          report: updated,
        };
      }

      if (duplicateResult?.decision === 'review') {
        const reviewReason =
          duplicateResult.reviewReason || 'duplicate_check_failed';
        if (duplicateResult.comparisonErrorCode) {
          console.error(
            'Duplicate comparison failed; moving report to admin review:',
            duplicateResult.comparisonErrorCode
          );
        }
        const updated = await markDuplicateReview(
          claimed._id,
          reviewReason,
          duplicateResult
        );
        return {
          needsReview: true,
          reason: reviewReason,
          report: updated,
        };
      }

      if (
        duplicateResult?.decision === 'link' ||
        duplicateResult?.isDuplicate
      ) {
        return await handleDuplicateCandidate(claimed, duplicateResult, {
          owner,
          repo,
          octokit,
          deps,
        });
      }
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

    // Best-effort indexing keeps app-created issues immediately searchable as
    // duplicates, including during concurrent submissions.
    await indexCreatedIssueBestEffort(created, { owner, repo, deps });

    return { alreadySynced: false, report: updated };
  } catch (err) {
    // Revert only in-progress states back to approved so failures are retryable
    // and reports that were deliberately moved to review are not overwritten.
    await Report.findOneAndUpdate(
      {
        _id: claimed._id,
        status: { $in: ['creating_issue', 'duplicate_linking'] },
      },
      { $set: { status: 'approved' } }
    );
    throw err;
  }
}

/**
 * Atomically claims an approved bug/feature_request report and routes it:
 * confident open duplicate -> idempotent comment on existing issue,
 * closed duplicate / failed check -> admin review,
 * unique report -> creates a GitHub issue.
 */
export async function syncReportToGitHub(reportId, deps = {}) {
  const owner = deps.owner || env.githubOwner;
  const repo = deps.repo || env.githubRepo;

  if (isPlaceholderValue(owner) || isPlaceholderValue(repo)) {
    throw configError(
      'GITHUB_OWNER and GITHUB_REPO must be configured in .env'
    );
  }

  const repoKey = getRepoKey(owner, repo);
  const routingLock =
    deps.routingLock === null
      ? null
      : deps.routingLock || {
          acquire: acquireRepoRoutingLock,
          release: releaseRepoRoutingLock,
        };
  let lockToken = null;

  if (routingLock) {
    lockToken = await routingLock.acquire(repoKey, {
      ttlMs: deps.lockTtlMs,
      waitMs: deps.lockWaitMs,
    });
  }

  try {
    return await runSyncReportToGitHub(reportId, deps, { owner, repo, repoKey });
  } finally {
    if (routingLock && lockToken) {
      try {
        await routingLock.release(repoKey, lockToken);
      } catch (err) {
        console.error('Failed to release GitHub routing lock:', safeLogError(err));
      }
    }
  }
}

/**
 * Admin-selected "Link to matched issue" action. Refreshes the matched issue
 * from GitHub before doing anything. Open issues get an idempotent duplicate
 * comment; closed issues are linked in our database without a GitHub write.
 * Failures leave the report approved (not back in pending review) for retry.
 */
export async function linkReportToMatchedIssue(reportId, deps = {}) {
  const owner = deps.owner || env.githubOwner;
  const repo = deps.repo || env.githubRepo;

  if (isPlaceholderValue(owner) || isPlaceholderValue(repo)) {
    throw configError(
      'GITHUB_OWNER and GITHUB_REPO must be configured in .env'
    );
  }

  const repoKey = getRepoKey(owner, repo);
  const routingLock =
    deps.routingLock === null
      ? null
      : deps.routingLock || {
          acquire: acquireRepoRoutingLock,
          release: releaseRepoRoutingLock,
        };
  let lockToken = null;
  if (routingLock) {
    lockToken = await routingLock.acquire(repoKey, {
      ttlMs: deps.lockTtlMs,
      waitMs: deps.lockWaitMs,
    });
  }

  try {
    const claimed = await Report.findOneAndUpdate(
      {
        _id: reportId,
        status: { $in: ['pending_review', 'approved'] },
        'aiPrediction.type': { $in: ['bug', 'feature_request'] },
      },
      { $set: { status: 'duplicate_linking' } },
      { new: true }
    );

    if (!claimed) {
      const existing = await Report.findById(reportId);
      if (!existing) {
        const err = new Error('Report not found.');
        err.statusCode = 404;
        throw err;
      }
      if (
        existing.status === 'duplicate_linked' ||
        existing.status === 'synced' ||
        existing.status === 'closed'
      ) {
        return { alreadyLinked: true, report: existing };
      }
      if (
        existing.status === 'creating_issue' ||
        existing.status === 'duplicate_linking'
      ) {
        const err = new Error('GitHub routing is already in progress for this report.');
        err.statusCode = 409;
        throw err;
      }
      const err = new Error(
        `Report with status "${existing.status}" is not eligible to link to a matched issue.`
      );
      err.statusCode = 400;
      throw err;
    }

    const matchedIssueNumber =
      claimed.aiPrediction?.duplicateMatch?.matchedIssueNumber;
    if (
      !Number.isInteger(matchedIssueNumber) ||
      matchedIssueNumber < 1
    ) {
      await Report.findOneAndUpdate(
        { _id: claimed._id, status: 'duplicate_linking' },
        { $set: { status: 'approved' } }
      );
      const err = new Error(
        'No matched GitHub issue is stored for this report. Choose Create new issue instead.'
      );
      err.statusCode = 400;
      throw err;
    }

    const octokit = deps.octokit || createOctokitClient();
    try {
      const refreshed = await fetchAndRefreshIssueVector({
        octokit,
        owner,
        repo,
        issueNumber: matchedIssueNumber,
        embedText: deps.embedText,
        embeddingClient: deps.embeddingClient,
        vectorModel: deps.issueVectorModel,
      });
      const priorMatch = claimed.aiPrediction?.duplicateMatch || {};
      const freshMatch = matchFromFreshIssue(
        {
          isDuplicate: true,
          matchedIssueNumber,
          matchedIssueUrl: priorMatch.matchedIssueUrl || '',
          matchedIssueTitle: priorMatch.matchedIssueTitle || '',
          similarity: priorMatch.similarity || 0,
          comparisonVerdict: priorMatch.comparisonVerdict ?? null,
          comparisonReason: priorMatch.comparisonReason || '',
        },
        refreshed.issue,
        owner,
        repo
      );
      const isOpen = refreshed.issue.state === 'open';

      let existingComment = null;
      if (isOpen) {
        existingComment = await findExistingDuplicateComment(
          octokit,
          owner,
          repo,
          matchedIssueNumber,
          claimed.idempotencyKey
        );
        if (!existingComment) {
          await postDuplicateCommentIdempotently({
            octokit,
            owner,
            repo,
            issueNumber: matchedIssueNumber,
            idempotencyKey: claimed.idempotencyKey,
            body: buildDuplicateCommentBody(claimed),
          });
        }
      }

      const updated = await Report.findByIdAndUpdate(
        claimed._id,
        {
          $set: {
            status: 'duplicate_linked',
            'aiPrediction.duplicateMatch': buildDuplicateMatchField(freshMatch),
            github: {
              issueNumber: freshMatch.matchedIssueNumber,
              issueUrl: freshMatch.matchedIssueUrl,
              action: isOpen ? 'commented' : 'none',
              labels: [],
              assignees: [],
              state: isOpen ? 'open' : 'closed',
              closedAt:
                !isOpen && refreshed.issue.closed_at
                  ? new Date(refreshed.issue.closed_at)
                  : null,
            },
          },
        },
        { new: true }
      );

      return {
        linked: true,
        commented: isOpen ? !existingComment : false,
        alreadyLinked: false,
        report: updated,
      };
    } catch (err) {
      await Report.findOneAndUpdate(
        { _id: claimed._id, status: 'duplicate_linking' },
        { $set: { status: 'approved' } }
      );
      throw err;
    }
  } finally {
    if (routingLock && lockToken) {
      try {
        await routingLock.release(repoKey, lockToken);
      } catch (err) {
        console.error('Failed to release GitHub routing lock:', safeLogError(err));
      }
    }
  }
}
