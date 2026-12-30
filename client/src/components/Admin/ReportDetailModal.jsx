import { useEffect, useState } from 'react';
import {
  approveReport,
  fetchReportDetails,
  rejectReport,
} from '../../api/adminApi.js';

export default function ReportDetailModal({ reportId, onClose, onUpdated }) {
  const [report, setReport] = useState(null);
  const [conversation, setConversation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState('');

  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [severity, setSeverity] = useState('medium');
  const [component, setComponent] = useState('other');

  useEffect(() => {
    setLoading(true);
    setError('');
    fetchReportDetails(reportId)
      .then((data) => {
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
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [reportId]);

  const canReview =
    report &&
    ['pending_review', 'approved'].includes(report.status) &&
    report.aiPrediction?.type !== 'question';

  async function handleApprove() {
    setError('');
    setActionLoading(true);
    try {
      await approveReport(reportId, { title, summary, severity, component });
      onUpdated();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setActionLoading(false);
    }
  }

  async function handleReject() {
    setError('');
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

        {!loading && report && (
          <div className="modal-body">
            <div className="meta-row">
              <span className="pill">Status: {report.status}</span>
              <span className="pill">Type: {report.aiPrediction?.type}</span>
              <span className="pill">
                Confidence: {Math.round((report.aiPrediction?.confidence || 0) * 100)}%
              </span>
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

            {canReview && (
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
            )}
          </div>
        )}
      </div>
    </div>
  );
}
