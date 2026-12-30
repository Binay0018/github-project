import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { Report } from '../models/Report.js';
import { Conversation } from '../models/Conversation.js';

/**
 * Verifies GitHub X-Hub-Signature-256 against the raw request body Buffer
 * using a timing-safe comparison.
 */
export function verifyWebhookSignature(
  rawBody,
  signatureHeader,
  secret = env.githubWebhookSecret
) {
  if (!secret || secret === 'your_webhook_secret_here') {
    return false;
  }
  if (!signatureHeader || typeof signatureHeader !== 'string') {
    return false;
  }
  if (!signatureHeader.startsWith('sha256=')) {
    return false;
  }
  if (!Buffer.isBuffer(rawBody) && typeof rawBody !== 'string') {
    return false;
  }

  const expectedDigest = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');

  const expectedSig = Buffer.from(`sha256=${expectedDigest}`, 'utf8');
  const providedSig = Buffer.from(signatureHeader, 'utf8');

  if (expectedSig.length !== providedSig.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedSig, providedSig);
}

/**
 * Processes verified GitHub `issues` webhook payloads idempotently.
 */
export async function handleGitHubIssueEvent(payload, config = {}) {
  const expectedOwner = (config.owner || env.githubOwner || '').toLowerCase();
  const expectedRepo = (config.repo || env.githubRepo || '').toLowerCase();

  const repoOwner = (payload?.repository?.owner?.login || '').toLowerCase();
  const repoName = (payload?.repository?.name || '').toLowerCase();

  if (!expectedOwner || !expectedRepo || repoOwner !== expectedOwner || repoName !== expectedRepo) {
    const err = new Error('Webhook repository does not match configured repository.');
    err.statusCode = 403;
    throw err;
  }

  const action = payload?.action;
  const issueNumber = payload?.issue?.number;
  const issueUrl = payload?.issue?.html_url || '';

  if (!issueNumber || !['closed', 'reopened'].includes(action)) {
    return { ignored: true, action };
  }

  const report = await Report.findOne({ 'github.issueNumber': issueNumber });
  if (!report) {
    return { matched: false, issueNumber, action };
  }

  if (action === 'closed') {
    const alreadyClosed =
      report.status === 'closed' && report.github?.state === 'closed';

    if (!alreadyClosed) {
      report.status = 'closed';
      report.github.state = 'closed';
      report.github.closedAt = new Date();
      await report.save();

      if (report.conversationId) {
        const conversation = await Conversation.findById(report.conversationId);
        if (conversation) {
          const alreadyNotified = conversation.notifications.some(
            (n) => n.issueNumber === issueNumber && n.message.includes('closed')
          );
          if (!alreadyNotified) {
            conversation.status = 'resolved';
            conversation.notifications.push({
              message: `Your reported issue has been closed on GitHub:`,
              issueNumber,
              issueUrl: issueUrl || report.github.issueUrl,
              read: false,
            });
            await conversation.save();
          }
        }
      }
    }

    return { matched: true, idempotent: alreadyClosed, issueNumber, state: 'closed' };
  }

  if (action === 'reopened') {
    const alreadyOpen =
      report.status === 'synced' && report.github?.state === 'open';

    if (!alreadyOpen) {
      report.status = 'synced';
      report.github.state = 'open';
      report.github.closedAt = null;
      await report.save();
    }

    return { matched: true, idempotent: alreadyOpen, issueNumber, state: 'open' };
  }

  return { ignored: true, action };
}
