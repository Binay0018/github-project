import { env } from '../config/env.js';
import { IssueVector } from '../models/IssueVector.js';
import {
  compareDuplicateCandidate,
} from './duplicateCompare.service.js';
import { embedText as defaultEmbedText, prepareEmbeddingText } from './embedding.service.js';
import { withRetry } from './retry.js';
import { redactSensitiveData } from './redactor.js';

export function getRepoKey(owner, repo) {
  return `${String(owner || '').trim()}/${String(repo || '').trim()}`.toLowerCase();
}

export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) {
    return 0;
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const av = a[i];
    const bv = b[i];
    if (
      typeof av !== 'number' ||
      typeof bv !== 'number' ||
      !Number.isFinite(av) ||
      !Number.isFinite(bv)
    ) {
      return 0;
    }
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }

  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function buildReportEmbeddingText(report) {
  const extracted = report?.extracted || {};
  const steps =
    Array.isArray(extracted.steps) && extracted.steps.length > 0
      ? extracted.steps.map((step, index) => `${index + 1}. ${step}`).join(' ')
      : '';

  return prepareEmbeddingText(
    [
      `Title: ${extracted.title || ''}`,
      `Summary: ${extracted.summary || ''}`,
      steps ? `Steps: ${steps}` : '',
      extracted.expected ? `Expected: ${extracted.expected}` : '',
      extracted.actual ? `Actual: ${extracted.actual}` : '',
      extracted.browser ? `Environment: ${extracted.browser}` : '',
    ]
      .filter(Boolean)
      .join('\n')
  );
}

export function buildIssueEmbeddingText(issue) {
  return prepareEmbeddingText(
    [`Title: ${issue?.title || ''}`, issue?.body || ''].filter(Boolean).join('\n\n')
  );
}

export function buildDuplicateCommentMarker(idempotencyKey) {
  return `<!-- duplicate-report-key: ${idempotencyKey} -->`;
}

export function buildDuplicateCommentBody(report) {
  const extracted = report?.extracted || {};
  const ai = report?.aiPrediction || {};
  const steps =
    Array.isArray(extracted.steps) && extracted.steps.length > 0
      ? extracted.steps.map((step, index) => `${index + 1}. ${step}`).join('\n')
      : '1. Not specified';
  const confidence =
    typeof ai.confidence === 'number'
      ? `${Math.round(ai.confidence * 100)}%`
      : 'N/A';

  const safe = (value) => redactSensitiveData(String(value || ''));

  return `A similar report was submitted through the AI support system and linked here as a possible duplicate.

## Summary
${safe(extracted.summary) || 'No summary provided.'}

## Steps to Reproduce
${steps}

## Expected Result
${safe(extracted.expected) || 'Not specified'}

## Actual Result
${safe(extracted.actual) || 'Not specified'}

## Environment
${safe(extracted.browser) || 'Not specified'}

## AI Classification
- Severity: ${ai.severity || 'medium'}
- Component: ${ai.component || 'other'}
- Confidence: ${confidence}

${buildDuplicateCommentMarker(report.idempotencyKey)}`;
}

function toCandidateMatch(candidate) {
  return {
    matchedIssueNumber: candidate.issueNumber,
    matchedIssueUrl: candidate.issueUrl || '',
    matchedIssueTitle: candidate.title || '',
    matchedIssueState: candidate.state || 'open',
    similarity: Number(candidate.similarity.toFixed(4)),
  };
}

/**
 * Ranks stored issue vectors against an embedding and returns only candidates
 * at or above the supplied threshold, highest similarity first. Tie-breaking
 * by issue number keeps selection deterministic.
 */
export async function findRankedDuplicateCandidates(
  embedding,
  {
    repo,
    vectorModel = IssueVector,
    threshold = env.duplicateReviewThreshold,
    excludeIssueNumber = null,
    embeddingModel = env.geminiEmbeddingModel,
    embeddingDimensions = env.geminiEmbeddingDimensions,
  } = {}
) {
  const filter = {
    repo,
    embeddingModel,
    embeddingDimensions,
  };
  if (excludeIssueNumber) {
    filter.issueNumber = { $ne: excludeIssueNumber };
  }

  let query = vectorModel.find(filter);
  if (typeof query?.select === 'function') query = query.select('+embedding');
  if (typeof query?.lean === 'function') query = query.lean();

  const vectors = await Promise.resolve(query);
  const scored = [];
  for (const candidate of vectors || []) {
    const rawSimilarity = Number(
      cosineSimilarity(embedding, candidate.embedding).toFixed(6)
    );
    scored.push({ candidate, similarity: rawSimilarity });
  }
  scored.sort(
    (a, b) =>
      b.similarity - a.similarity ||
      (a.candidate.issueNumber ?? Number.MAX_SAFE_INTEGER) -
        (b.candidate.issueNumber ?? Number.MAX_SAFE_INTEGER)
  );

  const best = scored[0] || null;
  return {
    bestCandidate: best?.candidate || null,
    bestSimilarity: best?.similarity || 0,
    candidates: scored
      .filter((entry) => entry.similarity >= threshold)
      .map(({ candidate, similarity }) => ({
        issueNumber: candidate.issueNumber,
        issueUrl: candidate.issueUrl || '',
        title: candidate.title || '',
        textSnapshot: candidate.textSnapshot || '',
        body: candidate.body || '',
        state: candidate.state || 'open',
        similarity,
        labels: Array.isArray(candidate.labels) ? candidate.labels : [],
        assignees: Array.isArray(candidate.assignees)
          ? candidate.assignees
          : [],
      })),
  };
}

export async function findBestDuplicateMatch(
  embedding,
  {
    repo,
    vectorModel = IssueVector,
    threshold = env.duplicateReviewThreshold,
    excludeIssueNumber = null,
    embeddingModel = env.geminiEmbeddingModel,
    embeddingDimensions = env.geminiEmbeddingDimensions,
  } = {}
) {
  const ranked = await findRankedDuplicateCandidates(embedding, {
    repo,
    vectorModel,
    threshold,
    excludeIssueNumber,
    embeddingModel,
    embeddingDimensions,
  });

  if (!ranked.bestCandidate || ranked.bestSimilarity < threshold) {
    return {
      isDuplicate: false,
      similarity: Number(ranked.bestSimilarity.toFixed(4)),
      threshold,
    };
  }

  return {
    isDuplicate: true,
    ...toCandidateMatch({
      ...ranked.bestCandidate,
      similarity: ranked.bestSimilarity,
    }),
    threshold,
  };
}

/**
 * Two-stage duplicate decision:
 * - similarity >= autoLinkThreshold: link automatically (no Gemini call).
 * - reviewThreshold <= similarity < autoLinkThreshold: ask Gemini to compare
 *   the report and candidate, validated as same/different/unsure.
 *   "same" links; "different" checks the next candidate then creates;
 *   "unsure" or a comparison/API failure goes to admin review.
 * - below reviewThreshold: create a new issue.
 */
export async function detectDuplicateForReport(report, options = {}) {
  const repo = options.repo || getRepoKey(env.githubOwner, env.githubRepo);
  const embed = options.embedText || defaultEmbedText;
  const reviewThreshold =
    options.reviewThreshold ??
    options.threshold ??
    env.duplicateReviewThreshold ??
    env.duplicateThreshold;
  const autoLinkThreshold =
    options.autoLinkThreshold ?? env.duplicateAutoLinkThreshold;
  const text = buildReportEmbeddingText(report);
  const embedding = await embed(text, { client: options.embeddingClient });
  const ranked = await findRankedDuplicateCandidates(embedding, {
    repo,
    vectorModel: options.issueVectorModel || IssueVector,
    threshold: reviewThreshold,
    excludeIssueNumber: options.excludeIssueNumber || null,
    embeddingModel: env.geminiEmbeddingModel,
    embeddingDimensions: env.geminiEmbeddingDimensions,
  });

  const thresholds = {
    threshold: reviewThreshold,
    reviewThreshold,
    autoLinkThreshold,
  };

  if (ranked.candidates.length === 0) {
    return {
      isDuplicate: false,
      decision: 'create',
      similarity: Number(ranked.bestSimilarity.toFixed(4)),
      ...thresholds,
    };
  }

  const compare = options.compareDuplicate || compareDuplicateCandidate;
  const checkedCandidates = [];

  for (const candidate of ranked.candidates) {
    const match = toCandidateMatch(candidate);

    if (candidate.similarity >= autoLinkThreshold) {
      return {
        isDuplicate: true,
        decision: 'link',
        linkBy: 'similarity',
        ...match,
        ...thresholds,
      };
    }

    let comparison;
    try {
      comparison = await compare(report, candidate, {
        client: options.compareClient,
      });
    } catch (err) {
      return {
        isDuplicate: true,
        decision: 'review',
        reviewReason: 'duplicate_check_failed',
        ...match,
        ...thresholds,
        comparisonVerdict: null,
        comparisonReason: '',
        comparisonErrorCode:
          typeof err?.code === 'string'
            ? err.code
            : 'DUPLICATE_COMPARE_FAILED',
      };
    }

    const verdict = comparison?.verdict;
    const reason =
      typeof comparison?.reason === 'string'
        ? comparison.reason.trim().slice(0, 500)
        : '';

    if (!['same', 'different', 'unsure'].includes(verdict)) {
      return {
        isDuplicate: true,
        decision: 'review',
        reviewReason: 'duplicate_check_failed',
        ...match,
        ...thresholds,
        comparisonVerdict: null,
        comparisonReason: '',
        comparisonErrorCode: 'DUPLICATE_COMPARE_INVALID_RESPONSE',
      };
    }

    if (verdict === 'same') {
      return {
        isDuplicate: true,
        decision: 'link',
        linkBy: 'gemini_compare',
        ...match,
        ...thresholds,
        comparisonVerdict: 'same',
        comparisonReason: reason,
      };
    }

    if (verdict === 'unsure') {
      return {
        isDuplicate: true,
        decision: 'review',
        reviewReason: 'duplicate_check_failed',
        ...match,
        ...thresholds,
        comparisonVerdict: 'unsure',
        comparisonReason: reason,
      };
    }

    checkedCandidates.push({
      ...match,
      comparisonVerdict: 'different',
      comparisonReason: reason,
    });
  }

  return {
    isDuplicate: false,
    decision: 'create',
    similarity: Number(ranked.bestSimilarity.toFixed(4)),
    ...thresholds,
    checkedCandidates,
  };
}

export async function findExistingDuplicateComment(
  octokit,
  owner,
  repo,
  issueNumber,
  idempotencyKey
) {
  if (typeof octokit?.rest?.issues?.listComments !== 'function') {
    return null;
  }

  const marker = buildDuplicateCommentMarker(idempotencyKey);
  for (let page = 1; page <= 20; page += 1) {
    const response = await withRetry(() =>
      octokit.rest.issues.listComments({
        owner,
        repo,
        issue_number: issueNumber,
        per_page: 100,
        page,
      })
    );
    const comments = response?.data || [];
    const existing = comments.find(
      (comment) =>
        comment && typeof comment.body === 'string' && comment.body.includes(marker)
    );
    if (existing) return existing;
    if (comments.length < 100) break;
  }
  return null;
}
