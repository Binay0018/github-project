import mongoose from 'mongoose';
import { Report } from '../models/Report.js';
import { Conversation } from '../models/Conversation.js';
import { syncReportToGitHub } from './github.service.js';

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
    recentReports,
  ] = await Promise.all([
    Report.countDocuments(),
    Report.countDocuments({ status: 'pending_review' }),
    Report.countDocuments({ status: 'approved' }),
    Report.countDocuments({ status: { $in: ['synced', 'closed'] } }),
    Report.countDocuments({ status: 'rejected' }),
    Report.countDocuments({ status: 'answered' }),
    Report.countDocuments({ status: 'closed' }),
    Report.find()
      .sort({ createdAt: -1 })
      .limit(5)
      .select('extracted.title aiPrediction status github.issueNumber github.issueUrl createdAt')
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
    const err = new Error('Invalid report ID.');
    err.statusCode = 400;
    throw err;
  }

  const report = await Report.findById(reportId).lean();
  if (!report) {
    const err = new Error('Report not found.');
    err.statusCode = 404;
    throw err;
  }

  const conversation = report.conversationId
    ? await Conversation.findById(report.conversationId)
        .select('sessionId messages followUpCount status createdAt')
        .lean()
    : null;

  return { report, conversation };
}

export async function approveAndSyncReport(reportId, edits = {}, adminId = null, githubDeps = {}) {
  if (!mongoose.Types.ObjectId.isValid(reportId)) {
    const err = new Error('Invalid report ID.');
    err.statusCode = 400;
    throw err;
  }

  const report = await Report.findById(reportId);
  if (!report) {
    const err = new Error('Report not found.');
    err.statusCode = 404;
    throw err;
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

  if (report.status === 'synced' || report.status === 'closed') {
    return { alreadySynced: true, report };
  }

  if (edits.title !== undefined) report.extracted.title = edits.title;
  if (edits.summary !== undefined) report.extracted.summary = edits.summary;
  if (edits.severity !== undefined) report.adminReview.severity = edits.severity;
  if (edits.component !== undefined) report.adminReview.component = edits.component;

  report.adminReview.reviewed = true;
  report.adminReview.reviewedAt = new Date();
  if (adminId && mongoose.Types.ObjectId.isValid(adminId)) {
    report.adminReview.reviewedBy = adminId;
  }

  if (report.status === 'pending_review') {
    report.status = 'approved';
  }

  await report.save();

  return syncReportToGitHub(report._id, githubDeps);
}

export async function rejectReport(reportId, adminId = null) {
  if (!mongoose.Types.ObjectId.isValid(reportId)) {
    const err = new Error('Invalid report ID.');
    err.statusCode = 400;
    throw err;
  }

  const report = await Report.findById(reportId);
  if (!report) {
    const err = new Error('Report not found.');
    err.statusCode = 404;
    throw err;
  }

  if (report.status === 'synced' || report.status === 'closed') {
    const err = new Error('Cannot reject a report that is already synced to GitHub.');
    err.statusCode = 400;
    throw err;
  }

  report.status = 'rejected';
  report.adminReview.reviewed = true;
  report.adminReview.reviewedAt = new Date();
  if (adminId && mongoose.Types.ObjectId.isValid(adminId)) {
    report.adminReview.reviewedBy = adminId;
  }
  await report.save();

  return report;
}
