import mongoose from 'mongoose';
import { Report } from '../models/Report.js';
import { Conversation } from '../models/Conversation.js';
import { IssueVector } from '../models/IssueVector.js';
import {
  linkReportToMatchedIssue,
  syncReportToGitHub,
} from './github.service.js';

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function invalidIdError() {
  const err = new Error('Invalid report ID.');
  err.statusCode = 400;
  return err;
}

function notFoundError() {
  const err = new Error('Report not found.');
  err.statusCode = 404;
  return err;
}

function applyEdits(report, edits) {
  if (edits.title !== undefined) report.extracted.title = edits.title;
  if (edits.summary !== undefined) report.extracted.summary = edits.summary;
  if (edits.severity !== undefined) report.adminReview.severity = edits.severity;
  if (edits.component !== undefined) report.adminReview.component = edits.component;
}

function markReviewed(report, adminId) {
  report.adminReview.reviewed = true;
  report.adminReview.reviewedAt = new Date();
  if (adminId && mongoose.Types.ObjectId.isValid(adminId)) {
    report.adminReview.reviewedBy = adminId;
  }
}

export async function getDashboardStats() {
  const [
    totalReports,
    pendingReview,
    approved,
    githubIssuesCreated,
    rejected,
    answered,
    closed,
    duplicateLinked,
    duplicateReviewPending,
    indexedIssues,
    recentReports,
  ] = await Promise.all([
    Report.countDocuments(),
    Report.countDocuments({ status: 'pending_review' }),
    Report.countDocuments({ status: 'approved' }),
    Report.countDocuments({ status: { $in: ['synced', 'closed'] } }),
    Report.countDocuments({ status: 'rejected' }),
    Report.countDocuments({ status: 'answered' }),
    Report.countDocuments({ status: 'closed' }),
    Report.countDocuments({ status: 'duplicate_linked' }),
    Report.countDocuments({
      status: 'pending_review',
      reviewReason: { $in: ['matched_closed_issue', 'duplicate_check_failed'] },
    }),
    IssueVector.countDocuments(),
    Report.find()
      .sort({ createdAt: -1 })
      .limit(5)
      .select(
        'extracted.title aiPrediction status aiPrediction.duplicateMatch github.issueNumber github.issueUrl createdAt'
      )
      .lean(),
  ]);

  return {
    totalReports,
    pendingReview,
    approved,
    githubIssuesCreated,
    rejected,
    answered,
    closed,
    duplicateLinked,
    duplicateReviewPending,
    indexedIssues,
    recentReports,
  };
}

export async function listReports(filters = {}) {
  const {
    search = '',
    status = '',
    severity = '',
    type = '',
    page = 1,
    limit = 10,
  } = filters;

  const query = {};

  if (status) {
    query.status = status;
  }
  if (severity) {
    query['aiPrediction.severity'] = severity;
  }
  if (type) {
    query['aiPrediction.type'] = type;
  }
  if (search.trim()) {
    const regex = new RegExp(escapeRegex(search.trim()), 'i');
    query.$or = [
      { 'extracted.title': regex },
      { 'extracted.summary': regex },
    ];
  }

  const safeLimit = Math.min(Math.max(Number(limit) || 10, 1), 50);
  const safePage = Math.max(Number(page) || 1, 1);
  const skip = (safePage - 1) * safeLimit;

  const [reports, total] = await Promise.all([
    Report.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(safeLimit)
      .lean(),
    Report.countDocuments(query),
  ]);

  return {
    reports,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(Math.ceil(total / safeLimit), 1),
    },
  };
}

export async function getReportWithConversation(reportId) {
  if (!mongoose.Types.ObjectId.isValid(reportId)) {
    throw invalidIdError();
  }

  const report = await Report.findById(reportId).lean();
  if (!report) {
    throw notFoundError();
  }

  const conversation = report.conversationId
    ? await Conversation.findById(report.conversationId)
        .select('sessionId messages followUpCount status createdAt')
        .lean()
    : null;

  return { report, conversation };
}

export async function approveAndSyncReport(
  reportId,
  edits = {},
  adminId = null,
  githubDeps = {}
) {
  if (!mongoose.Types.ObjectId.isValid(reportId)) {
    throw invalidIdError();
  }

  const report = await Report.findById(reportId);
  if (!report) {
    throw notFoundError();
  }

  if (report.aiPrediction?.type === 'question') {
    const err = new Error('Questions are answered directly and cannot create GitHub issues.');
    err.statusCode = 400;
    throw err;
  }

  if (report.status === 'rejected') {
    const err = new Error('Rejected reports cannot be approved.');
    err.statusCode = 400;
    throw err;
  }

  if (
    report.status === 'synced' ||
    report.status === 'closed' ||
    report.status === 'duplicate_linked'
  ) {
    return { alreadySynced: true, report };
  }

  if (
    report.status === 'creating_issue' ||
    report.status === 'duplicate_linking'
  ) {
    const err = new Error(
      report.status === 'duplicate_linking'
        ? 'GitHub duplicate linking is already in progress for this report.'
        : 'GitHub issue creation is already in progress for this report.'
    );
    err.statusCode = 409;
    throw err;
  }

  if (
    report.status === 'pending_review' &&
    report.reviewReason === 'matched_closed_issue' &&
    !report.adminReview?.duplicateDecision
  ) {
    const err = new Error(
      'The matched issue is closed. Choose Create new issue or Link to matched issue.'
    );
    err.statusCode = 409;
    throw err;
  }

  applyEdits(report, edits);
  markReviewed(report, adminId);

  if (report.status === 'pending_review') {
    report.status = 'approved';
  }

  await report.save();

  if (report.adminReview?.duplicateDecision === 'link_matched') {
    return linkReportToMatchedIssue(report._id, githubDeps);
  }

  return syncReportToGitHub(report._id, githubDeps);
}

/**
 * Admin duplicate-review action: create a new GitHub issue, explicitly
 * bypassing duplicate detection so the report cannot loop back to review.
 */
export async function createNewIssueFromReview(
  reportId,
  edits = {},
  adminId = null,
  githubDeps = {}
) {
  if (!mongoose.Types.ObjectId.isValid(reportId)) {
    throw invalidIdError();
  }

  const report = await Report.findById(reportId);
  if (!report) {
    throw notFoundError();
  }

  if (report.aiPrediction?.type === 'question') {
    const err = new Error('Questions are answered directly and cannot create GitHub issues.');
    err.statusCode = 400;
    throw err;
  }

  if (report.status === 'rejected') {
    const err = new Error('Rejected reports cannot create GitHub issues.');
    err.statusCode = 400;
    throw err;
  }

  if (
    report.status === 'synced' ||
    report.status === 'closed' ||
    report.status === 'duplicate_linked'
  ) {
    return { alreadySynced: true, report };
  }

  if (
    report.status === 'creating_issue' ||
    report.status === 'duplicate_linking'
  ) {
    const err = new Error('GitHub routing is already in progress for this report.');
    err.statusCode = 409;
    throw err;
  }

  applyEdits(report, edits);
  markReviewed(report, adminId);
  report.adminReview.duplicateDecision = 'create_new';
  if (report.status === 'pending_review') {
    report.status = 'approved';
  }
  await report.save();

  return syncReportToGitHub(report._id, githubDeps);
}

/**
 * Admin duplicate-review action: link the report to its stored matched issue.
 * Open matched issues get an idempotent duplicate comment; closed matched
 * issues are linked without a GitHub write.
 */
export async function linkMatchedIssueReport(
  reportId,
  adminId = null,
  githubDeps = {}
) {
  if (!mongoose.Types.ObjectId.isValid(reportId)) {
    throw invalidIdError();
  }

  const report = await Report.findById(reportId);
  if (!report) {
    throw notFoundError();
  }

  if (report.aiPrediction?.type === 'question') {
    const err = new Error('Questions are answered directly and cannot link GitHub issues.');
    err.statusCode = 400;
    throw err;
  }

  if (report.status === 'rejected') {
    const err = new Error('Rejected reports cannot be linked to GitHub issues.');
    err.statusCode = 400;
    throw err;
  }

  if (
    report.status === 'synced' ||
    report.status === 'closed' ||
    report.status === 'duplicate_linked'
  ) {
    return { alreadyLinked: true, report };
  }

  if (
    report.status === 'creating_issue' ||
    report.status === 'duplicate_linking'
  ) {
    const err = new Error('GitHub routing is already in progress for this report.');
    err.statusCode = 409;
    throw err;
  }

  if (!report.aiPrediction?.duplicateMatch?.matchedIssueNumber) {
    const err = new Error(
      'No matched GitHub issue is stored for this report. Choose Create new issue instead.'
    );
    err.statusCode = 400;
    throw err;
  }

  markReviewed(report, adminId);
  report.adminReview.duplicateDecision = 'link_matched';
  await report.save();

  return linkReportToMatchedIssue(report._id, githubDeps);
}

export async function rejectReport(reportId, adminId = null) {
  if (!mongoose.Types.ObjectId.isValid(reportId)) {
    throw invalidIdError();
  }

  const report = await Report.findById(reportId);
  if (!report) {
    throw notFoundError();
  }

  if (
    report.status === 'synced' ||
    report.status === 'closed' ||
    report.status === 'duplicate_linked'
  ) {
    const err = new Error(
      'Cannot reject a report that is already synced or linked to GitHub.'
    );
    err.statusCode = 400;
    throw err;
  }

  if (
    report.status === 'creating_issue' ||
    report.status === 'duplicate_linking'
  ) {
    const err = new Error(
      report.status === 'duplicate_linking'
        ? 'Cannot reject a report while GitHub duplicate linking is in progress.'
        : 'Cannot reject a report while GitHub issue creation is in progress.'
    );
    err.statusCode = 409;
    throw err;
  }

  report.status = 'rejected';
  markReviewed(report, adminId);
  await report.save();

  return report;
}
