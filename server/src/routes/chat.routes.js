import { Router } from 'express';
import crypto from 'node:crypto';
import { Conversation } from '../models/Conversation.js';
import { Report } from '../models/Report.js';
import {
  redactSensitiveData,
  redactSensitiveDataDetailed,
} from '../services/redactor.js';
import { analyzeConversation } from '../services/gemini.service.js';
import { syncReportToGitHub } from '../services/github.service.js';
import { chatRateLimiter } from '../middleware/rateLimiter.js';
import { env } from '../config/env.js';
import { isPlaceholderValue } from '../config/envUtils.js';

const router = Router();

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MAX_MESSAGE_LENGTH = 4000;
const REDACTION_WARNING =
  'Sensitive data was detected and redacted before saving or sending it.';

function redactValue(value) {
  return typeof value === 'string' ? redactSensitiveData(value) : value;
}

/**
 * Defense in depth: even AI-generated report fields are redacted before they
 * are persisted or later sent to GitHub.
 */
function redactDecisionFields(decision) {
  if (!decision || typeof decision !== 'object') return decision;
  return {
    ...decision,
    followUpQuestion: redactValue(decision.followUpQuestion),
    answer: redactValue(decision.answer),
    title: redactValue(decision.title),
    summary: redactValue(decision.summary),
    expected: redactValue(decision.expected),
    actual: redactValue(decision.actual),
    browser: redactValue(decision.browser),
    steps: Array.isArray(decision.steps)
      ? decision.steps.map(redactValue)
      : decision.steps,
  };
}

/**
 * POST /api/chat
 * Accepts { message, sessionId? }.
 * Redacts sensitive data before DB storage & AI calls, runs Gemini triage,
 * enforces <= 3 follow-ups, and stores structured Reports.
 */
router.post('/', chatRateLimiter, async (req, res, next) => {
  try {
    // app.locals lets tests inject deterministic AI/GitHub dependencies while
    // production always uses the imported services.
    const analyze =
      req.app.locals.analyzeConversation || analyzeConversation;
    const syncToGitHub =
      req.app.locals.syncReportToGitHub || syncReportToGitHub;

    const { message, sessionId: incomingSessionId } = req.body || {};

    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'Message is required.' });
    }

    if (message.length > MAX_MESSAGE_LENGTH) {
      return res.status(400).json({
        error: `Message is too long (max ${MAX_MESSAGE_LENGTH} characters).`,
      });
    }

    if (incomingSessionId && !UUID_V4_REGEX.test(incomingSessionId)) {
      return res.status(400).json({ error: 'Invalid sessionId format.' });
    }

    // Redact emails, passwords, OTPs, and tokens BEFORE saving to MongoDB or sending to AI
    const redaction = redactSensitiveDataDetailed(message.trim());
    const redactedMessage = redaction.text;
    const warnings = redaction.redacted ? [REDACTION_WARNING] : [];

    let conversation = null;
    if (incomingSessionId) {
      conversation = await Conversation.findOne({ sessionId: incomingSessionId });
    }

    if (!conversation) {
      conversation = new Conversation({
        sessionId: crypto.randomUUID(),
        messages: [],
      });
    }

    if (conversation.status !== 'active') {
      return res.json({
        sessionId: conversation.sessionId,
        status: conversation.status,
        followUpCount: conversation.followUpCount,
        maxFollowUps: env.maxFollowUps,
        messages: [
          ...conversation.messages,
          {
            role: 'assistant',
            content:
              'This ticket is already submitted. Click "New Chat" to report another issue.',
          },
        ],
        notifications: conversation.notifications,
        warnings: [],
        redaction: { applied: false, categories: [] },
      });
    }

    conversation.messages.push({
      role: 'user',
      content: redactedMessage,
      redacted: redaction.redacted,
    });

    const decision = redactDecisionFields(
      await analyze(conversation.messages, conversation.followUpCount)
    );

    let reportSummary = null;

    if (decision.intent === 'need_info') {
      if (conversation.followUpCount >= env.maxFollowUps) {
        const err = new Error(
          `Follow-up limit reached (${env.maxFollowUps}).`
        );
        err.statusCode = 502;
        throw err;
      }
      conversation.followUpCount += 1;
      conversation.messages.push({
        role: 'assistant',
        content: redactSensitiveData(decision.followUpQuestion),
      });
    } else if (decision.intent === 'question') {
      const report = await Report.create({
        conversationId: conversation._id,
        status: 'answered',
        reviewReason: 'none',
        extracted: {
          title: 'Support Question',
          summary: redactedMessage,
        },
        aiPrediction: {
          type: 'question',
          severity: 'low',
          component: 'other',
          confidence: decision.confidence,
        },
      });

      conversation.status = 'answered';
      conversation.reportId = report._id;
      conversation.messages.push({
        role: 'assistant',
        content: redactSensitiveData(decision.answer),
      });
      reportSummary = {
        id: report._id,
        type: 'question',
        status: report.status,
        confidence: decision.confidence,
      };
    } else {
      // "bug" or "feature_request"
      const isLowConfidence = decision.confidence < env.confidenceThreshold;
      const report = await Report.create({
        conversationId: conversation._id,
        status: isLowConfidence ? 'pending_review' : 'approved',
        reviewReason: isLowConfidence ? 'low_confidence' : 'none',
        extracted: {
          title: decision.title,
          summary: decision.summary,
          steps: decision.intent === 'bug' ? decision.steps : [],
          expected: decision.intent === 'bug' ? decision.expected : '',
          actual: decision.intent === 'bug' ? decision.actual : '',
          browser: decision.intent === 'bug' ? decision.browser : '',
        },
        aiPrediction: {
          type: decision.intent,
          severity: decision.intent === 'bug' ? decision.severity : 'low',
          component: decision.component,
          confidence: decision.confidence,
        },
      });

      conversation.status = isLowConfidence ? 'needs_review' : 'submitted';
      conversation.reportId = report._id;

      let finalReport = report;
      const githubConfigured =
        !isPlaceholderValue(env.githubToken) &&
        !isPlaceholderValue(env.githubOwner) &&
        !isPlaceholderValue(env.githubRepo);

      if (!isLowConfidence && githubConfigured) {
        try {
          const syncDeps = {};
          if (req.app.locals.githubOctokit) {
            syncDeps.octokit = req.app.locals.githubOctokit;
          }
          if (req.app.locals.duplicateDetector) {
            syncDeps.duplicateDetector = req.app.locals.duplicateDetector;
          }
          if (req.app.locals.embedText) syncDeps.embedText = req.app.locals.embedText;
          if (req.app.locals.embeddingClient) {
            syncDeps.embeddingClient = req.app.locals.embeddingClient;
          }
          if (req.app.locals.issueVectorModel) {
            syncDeps.issueVectorModel = req.app.locals.issueVectorModel;
          }
          if (req.app.locals.routingLock !== undefined) {
            syncDeps.routingLock = req.app.locals.routingLock;
          }
          if (req.app.locals.duplicateThreshold !== undefined) {
            syncDeps.duplicateThreshold = req.app.locals.duplicateThreshold;
          }
          if (req.app.locals.duplicateReviewThreshold !== undefined) {
            syncDeps.duplicateReviewThreshold =
              req.app.locals.duplicateReviewThreshold;
          }
          if (req.app.locals.duplicateAutoLinkThreshold !== undefined) {
            syncDeps.duplicateAutoLinkThreshold =
              req.app.locals.duplicateAutoLinkThreshold;
          }
          if (req.app.locals.compareDuplicate) {
            syncDeps.compareDuplicate = req.app.locals.compareDuplicate;
          }
          if (req.app.locals.compareDuplicateClient) {
            syncDeps.compareDuplicateClient =
              req.app.locals.compareDuplicateClient;
          }

          const syncResult = await syncToGitHub(report._id, syncDeps);
          if (syncResult?.report) {
            finalReport = syncResult.report;
          }
        } catch (syncErr) {
          console.error('Auto GitHub sync failed (report remains approved for retry):', syncErr.message);
        }
      }

      if (finalReport.status === 'pending_review') {
        conversation.status = 'needs_review';
      }

      const label = decision.intent === 'bug' ? 'bug report' : 'feature request';
      let replyText;
      if (isLowConfidence) {
        replyText = `Thanks! I logged your ${label} ("${decision.title}") and placed it in our admin review queue for verification.`;
      } else if (
        finalReport.status === 'duplicate_linked' &&
        finalReport.github?.issueUrl
      ) {
        replyText = `Thanks! I logged your ${label} ("${decision.title}") and linked it to existing GitHub issue #${finalReport.github.issueNumber}: ${finalReport.github.issueUrl}`;
      } else if (finalReport.github?.issueUrl) {
        replyText = `Thanks! I logged your ${label} ("${decision.title}") and created GitHub issue #${finalReport.github.issueNumber}: ${finalReport.github.issueUrl}`;
      } else if (finalReport.status === 'pending_review') {
        replyText = `Thanks! I logged your ${label} ("${decision.title}") and sent it to our admin review queue for a duplicate check.`;
      } else {
        replyText = `Thanks! I extracted your ${label} ("${decision.title}", component: ${decision.component}, severity: ${report.aiPrediction.severity}).`;
      }

      conversation.messages.push({
        role: 'assistant',
        content: redactSensitiveData(replyText),
      });

      reportSummary = {
        id: finalReport._id,
        type: decision.intent,
        status: finalReport.status,
        component: decision.component,
        severity: finalReport.aiPrediction.severity,
        confidence: decision.confidence,
        issueNumber: finalReport.github?.issueNumber || null,
        issueUrl: finalReport.github?.issueUrl || '',
      };
    }

    await conversation.save();

    res.json({
      sessionId: conversation.sessionId,
      status: conversation.status,
      followUpCount: conversation.followUpCount,
      maxFollowUps: env.maxFollowUps,
      messages: conversation.messages,
      notifications: conversation.notifications,
      report: reportSummary,
      warnings,
      redaction: {
        applied: redaction.redacted,
        categories: redaction.categories,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/chat/:sessionId
 */
router.get('/:sessionId', async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    if (!UUID_V4_REGEX.test(sessionId)) {
      return res.status(400).json({ error: 'Invalid sessionId format.' });
    }

    const conversation = await Conversation.findOne({ sessionId }).lean();
    if (!conversation) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }

    res.json({
      sessionId: conversation.sessionId,
      status: conversation.status,
      followUpCount: conversation.followUpCount,
      maxFollowUps: env.maxFollowUps,
      messages: conversation.messages,
      notifications: conversation.notifications,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/chat/:sessionId/notifications/read
 */
router.post('/:sessionId/notifications/read', async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    if (!UUID_V4_REGEX.test(sessionId)) {
      return res.status(400).json({ error: 'Invalid sessionId format.' });
    }

    const conversation = await Conversation.findOne({ sessionId });
    if (!conversation) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }

    conversation.notifications.forEach((n) => {
      n.read = true;
    });
    await conversation.save();

    res.json({ ok: true, notifications: conversation.notifications });
  } catch (err) {
    next(err);
  }
});

export default router;
