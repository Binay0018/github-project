import mongoose from 'mongoose';
import crypto from 'node:crypto';

const reportSchema = new mongoose.Schema(
  {
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
      index: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
      unique: true,
      default: () => crypto.randomUUID(),
    },
    status: {
      type: String,
      enum: [
        'pending_review',
        'approved',
        'creating_issue',
        'duplicate_linking',
        'duplicate_linked',
        'synced',
        'closed',
        'rejected',
        'answered',
      ],
      default: 'pending_review',
      index: true,
    },
    reviewReason: {
      type: String,
      enum: [
        'none',
        'low_confidence',
        'matched_closed_issue',
        'duplicate_check_failed',
        'random_audit',
      ],
      default: 'none',
      index: true,
    },
    extracted: {
      title: { type: String, default: '' },
      summary: { type: String, default: '' },
      steps: { type: [String], default: [] },
      expected: { type: String, default: '' },
      actual: { type: String, default: '' },
      browser: { type: String, default: '' },
    },
    aiPrediction: {
      type: {
        type: String,
        enum: ['bug', 'question', 'feature_request'],
        required: true,
      },
      severity: {
        type: String,
        enum: ['low', 'medium', 'high', 'critical'],
        default: 'medium',
      },
      component: {
        type: String,
        enum: ['auth', 'ui', 'api', 'payments', 'other'],
        default: 'other',
      },
      confidence: {
        type: Number,
        min: 0,
        max: 1,
        required: true,
      },
      duplicateMatch: {
        isDuplicate: { type: Boolean, default: false },
        matchedIssueNumber: { type: Number, default: null },
        matchedIssueUrl: { type: String, default: '' },
        matchedIssueTitle: { type: String, default: '' },
        matchedIssueState: {
          type: String,
          enum: ['open', 'closed', null],
          default: null,
        },
        similarity: { type: Number, default: 0 },
        comparisonVerdict: {
          type: String,
          enum: ['same', 'different', 'unsure', null],
          default: null,
        },
        comparisonReason: { type: String, default: '' },
        checkedAt: { type: Date, default: null },
      },
    },
    adminReview: {
      reviewed: { type: Boolean, default: false, index: true },
      reviewedAt: { type: Date, default: null },
      reviewedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'AdminUser',
        default: null,
      },
      type: { type: String, default: null },
      severity: { type: String, default: null },
      component: { type: String, default: null },
      duplicateOutcome: {
        type: String,
        enum: [
          'correct_unique',
          'correct_duplicate',
          'false_duplicate',
          'missed_duplicate',
          null,
        ],
        default: null,
      },
      duplicateDecision: {
        type: String,
        enum: ['create_new', 'link_matched', null],
        default: null,
      },
      actualIssueNumber: { type: Number, default: null },
    },
    github: {
      issueNumber: { type: Number, default: null },
      issueUrl: { type: String, default: '' },
      action: {
        type: String,
        enum: ['created', 'commented', 'none'],
        default: 'none',
      },
      labels: { type: [String], default: [] },
      assignees: { type: [String], default: [] },
      state: {
        type: String,
        enum: ['open', 'closed', null],
        default: null,
      },
      closedAt: { type: Date, default: null },
    },
  },
  { timestamps: true }
);

export const Report = mongoose.model('Report', reportSchema);
