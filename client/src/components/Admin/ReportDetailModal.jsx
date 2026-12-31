import { useEffect, useState } from 'react';
import {
  approveReport,
  createNewIssueReport,
  fetchReportDetails,
  linkMatchedIssueReport,
  rejectReport,
} from '../../api/adminApi.js';

export default function ReportDetailModal({ reportId, onClose, onUpdated }) {
  const [report, setReport] = useState(null);
  const [conversation, setConversation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [severity, setSeverity] = useState('medium');
  const [component, setComponent] = useState('other');

  function applyReportData(data) {
    setReport(data.report);
    setConversation(data.conversation);
    setTitle(data.report.extracted?.title || '');
    setSummary(data.report.extracted?.summary || '');
    setSeverity(
      data.report.adminReview?.severity ||
        data.report.aiPrediction?.severity ||
        'medium'
    );
    setComponent(
      data.report.adminReview?.component ||
        data.report.aiPrediction?.component ||
        'other'
    );
  }

  async function refreshDetails() {
    try {
      const data = await fetchReportDetails(reportId);
      applyReportData(data);
      return data;
    } catch (err) {
      setError(err.message);
      return null;
    }
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    fetchReportDetails(reportId)
      .then((data) => {
        if (!active) return;
        applyReportData(data);
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reportId]);

  const canReview =
    report &&
    ['pending_review', 'approved'].includes(report.status) &&
    report.aiPrediction?.type !== 'question';

  const duplicateMatch = report?.aiPrediction?.duplicateMatch;
  const isDuplicateReview =
    canReview &&
    ['matched_closed_issue', 'duplicate_check_failed'].includes(
      report.reviewReason
    );
  const hasMatchedIssue = Boolean(duplicateMatch?.matchedIssueNumber);

  function editsPayload() {
    return { title, summary, severity, component };
  }

  async function handleApprove() {
    setError('');
    setNotice('');
    setActionLoading(true);
    try {
      const result = await approveReport(reportId, editsPayload());
      onUpdated();
      if (
        result?.needsReview ||
        result?.report?.status === 'pending_review'
      ) {
        await refreshDetails();
        setNotice(
          result?.reason === 'matched_closed_issue'
            ? 'The matched GitHub issue is closed. Choose Create new issue or Link to matched issue.'
            : 'Duplicate check could not be completed. Choose Create new issue or Link to matched issue.'
        );
      } else {
        onClose();
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setActionLoading(false);
    }
  }

  async function handleCreateNewIssue() {
    setError('');
    setNotice('');
    setActionLoading(true);
    try {
      const result = await createNewIssueReport(reportId, editsPayload());
      onUpdated();
      if (result?.needsReview || result?.report?.status === 'pending_review') {
        await refreshDetails();
        setNotice('Report is still awaiting review. Please retry.');
      } else {
        onClose();
      }
    } catch (err) {
      setError(err.message);
      await refreshDetails();
    } finally {
      setActionLoading(false);
    }
  }

  async function handleLinkMatchedIssue() {
    setError('');
    setNotice('');
    setActionLoading(true);
    try {
      await linkMatchedIssueReport(reportId);
      onUpdated();
      onClose();
    } catch (err) {
      setError(err.message);
      await refreshDetails();
    } finally {
      setActionLoading(false);
    }
  }

  async function handleReject() {
    setError('');
    setNotice('');
    setActionLoading(true);
    try {
      await rejectReport(reportId);
      onUpdated();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setActionLoading(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <h3>Report Details</h3>
          <button type="button" className="btn-ghost" onClick={onClose}>
            &times;
          </button>
        </header>

        {loading && <p className="modal-body">Loading report...</p>}
        {error && <div className="alert-error">{error}</div>}
        {notice && <div className="alert-info">{notice}</div>}

        {!loading && report && (
          <div className="modal-body">
            <div className="meta-row">
              <span className="pill">Status: {report.status}</span>
              <span className="pill">Type: {report.aiPrediction?.type}</span>
              <span className="pill">
                Confidence: {Math.round((report.aiPrediction?.confidence || 0) * 100)}%
              </span>
              {report.reviewReason && report.reviewReason !== 'none' && (
                <span className="pill">Review: {report.reviewReason}</span>
              )}
              {report.github?.issueUrl && (
                <a
                  href={report.github.issueUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="issue-link"
                >
                  GitHub Issue #{report.github.issueNumber}
                </a>
              )}
            </div>

            {(duplicateMatch?.isDuplicate || duplicateMatch?.matchedIssueNumber) && (
              <div className="duplicate-box">
                <h4>Duplicate Match</h4>
                <p>
                  <strong>Matched issue:</strong>{' '}
                  {duplicateMatch.matchedIssueUrl ? (
                    <a
                      href={duplicateMatch.matchedIssueUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="issue-link"
                    >
                      #{duplicateMatch.matchedIssueNumber}
                    </a>
                  ) : (
                    `#${duplicateMatch.matchedIssueNumber || 'N/A'}`
                  )}
                  {duplicateMatch.matchedIssueTitle
                    ? ` — ${duplicateMatch.matchedIssueTitle}`
                    : ''}
                </p>
                <p>
                  <strong>Similarity:</strong>{' '}
                  {Math.round((duplicateMatch.similarity || 0) * 100)}%
                </p>
                <p>
                  <strong>GitHub state at check:</strong>{' '}
                  {duplicateMatch.matchedIssueState || 'unknown'}
                </p>
                {duplicateMatch.comparisonVerdict && (
                  <p>
                    <strong>Gemini comparison:</strong>{' '}
                    {duplicateMatch.comparisonVerdict}
                    {duplicateMatch.comparisonReason
                      ? ` — ${duplicateMatch.comparisonReason}`
                      : ''}
                  </p>
                )}
              </div>
            )}

            <div className="detail-grid">
              <label className="field-label">
                Title
                <input
                  type="text"
                  className="field-input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  disabled={!canReview}
                />
              </label>

              <label className="field-label">
                Summary
                <textarea
                  rows={3}
                  className="field-input"
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  disabled={!canReview}
                />
              </label>

              <div className="two-col">
                <label className="field-label">
                  Severity
                  <select
                    className="field-input"
                    value={severity}
                    onChange={(e) => setSeverity(e.target.value)}
                    disabled={!canReview}
                  >
                    <option value="low">low</option>
                    <option value="medium">medium</option>
                    <option value="high">high</option>
                    <option value="critical">critical</option>
                  </select>
                </label>

                <label className="field-label">
                  Component
                  <select
                    className="field-input"
                    value={component}
                    onChange={(e) => setComponent(e.target.value)}
                    disabled={!canReview}
                  >
                    <option value="auth">auth</option>
                    <option value="ui">ui</option>
                    <option value="api">api</option>
                    <option value="payments">payments</option>
                    <option value="other">other</option>
                  </select>
                </label>
              </div>
            </div>

            {report.aiPrediction?.type === 'bug' && (
              <div className="extracted-box">
                <h4>Extracted Bug Details</h4>
                <p>
                  <strong>Steps:</strong>{' '}
                  {report.extracted?.steps?.length
                    ? report.extracted.steps.join(' -> ')
                    : 'Not specified'}
                </p>
                <p>
                  <strong>Expected:</strong> {report.extracted?.expected || 'Not specified'}
                </p>
                <p>
                  <strong>Actual:</strong> {report.extracted?.actual || 'Not specified'}
                </p>
                <p>
                  <strong>Browser:</strong> {report.extracted?.browser || 'Not specified'}
                </p>
              </div>
            )}

            {conversation?.messages?.length > 0 && (
              <div className="transcript-box">
                <h4>Original Conversation</h4>
                {conversation.messages.map((m, idx) => (
                  <div key={idx} className="transcript-msg">
                    <strong>{m.role}:</strong> {m.content}
                  </div>
                ))}
              </div>
            )}

            {isDuplicateReview ? (
              <div className="modal-actions modal-actions-wrap">
                <button
                  type="button"
                  className="btn-danger"
                  onClick={handleReject}
                  disabled={actionLoading}
                >
                  Reject
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleLinkMatchedIssue}
                  disabled={actionLoading || !hasMatchedIssue}
                  title={
                    hasMatchedIssue
                      ? 'Link this report to the matched GitHub issue'
                      : 'No matched issue is stored for this report'
                  }
                >
                  {actionLoading ? 'Working...' : 'Link to matched issue'}
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={handleCreateNewIssue}
                  disabled={actionLoading}
                >
                  {actionLoading ? 'Working...' : 'Create new issue'}
                </button>
              </div>
            ) : canReview ? (
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn-danger"
                  onClick={handleReject}
                  disabled={actionLoading}
                >
                  Reject
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={handleApprove}
                  disabled={actionLoading}
                >
                  {actionLoading ? 'Syncing...' : 'Approve & Create GitHub Issue'}
                </button>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
