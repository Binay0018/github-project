import { useCallback, useEffect, useState } from 'react';
import {
  fetchDashboardStats,
  fetchReports,
} from '../../api/adminApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import ReportDetailModal from './ReportDetailModal.jsx';
import './AdminDashboard.css';

export default function AdminDashboard() {
  const { admin, logout } = useAuth();
  const [stats, setStats] = useState(null);
  const [reports, setReports] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [severity, setSeverity] = useState('');
  const [page, setPage] = useState(1);

  const [selectedReportId, setSelectedReportId] = useState(null);
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    setError('');
    try {
      const [statsData, reportsData] = await Promise.all([
        fetchDashboardStats(),
        fetchReports({ search, status, severity, page, limit: 10 }),
      ]);
      setStats(statsData);
      setReports(reportsData.reports || []);
      setPagination(reportsData.pagination || { page: 1, totalPages: 1, total: 0 });
    } catch (err) {
      setError(err.message);
    }
  }, [search, status, severity, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  return (
    <div className="admin-wrap">
      <div className="admin-header">
        <div>
          <h1>Admin Dashboard</h1>
          <p className="subtitle">Signed in as {admin?.email}</p>
        </div>
        <button type="button" className="btn-secondary" onClick={logout}>
          Sign Out
        </button>
      </div>

      {error && <div className="alert-error">{error}</div>}

      {stats && (
        <>
          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-label">Total Reports</div>
              <div className="stat-value">{stats.totalReports}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Pending Review</div>
              <div className="stat-value">{stats.pendingReview}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Approved</div>
              <div className="stat-value">{stats.approved}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">GitHub Issues Created</div>
              <div className="stat-value">{stats.githubIssuesCreated}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Rejected</div>
              <div className="stat-value">{stats.rejected}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Duplicate Linked</div>
              <div className="stat-value">{stats.duplicateLinked ?? 0}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Duplicate Review</div>
              <div className="stat-value">{stats.duplicateReviewPending ?? 0}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Indexed Issues</div>
              <div className="stat-value">{stats.indexedIssues ?? 0}</div>
            </div>
          </div>

          {stats.recentReports?.length > 0 && (
            <div className="recent-list">
              <h3>Recent Reports</h3>
              <div className="recent-items">
                {stats.recentReports.map((r) => (
                  <div key={r._id}>
                    <strong>{r.extracted?.title || 'Untitled'}</strong> &middot;{' '}
                    <span>{r.status}</span>
                    {r.github?.issueUrl && (
                      <>
                        {' '}
                        &middot;{' '}
                        <a
                          href={r.github.issueUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="issue-link"
                        >
                          #{r.github.issueNumber}
                        </a>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <div className="filters-bar">
        <input
          type="search"
          className="field-input search-input"
          placeholder="Search title or summary..."
          value={search}
          onChange={(e) => {
            setPage(1);
            setSearch(e.target.value);
          }}
        />

        <select
          className="field-input"
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
        >
          <option value="">All Statuses</option>
          <option value="pending_review">pending_review</option>
          <option value="approved">approved</option>
          <option value="creating_issue">creating_issue</option>
          <option value="duplicate_linking">duplicate_linking</option>
          <option value="duplicate_linked">duplicate_linked</option>
          <option value="synced">synced</option>
          <option value="closed">closed</option>
          <option value="rejected">rejected</option>
          <option value="answered">answered</option>
        </select>

        <select
          className="field-input"
          value={severity}
          onChange={(e) => {
            setPage(1);
            setSeverity(e.target.value);
          }}
        >
          <option value="">All Severities</option>
          <option value="low">low</option>
          <option value="medium">medium</option>
          <option value="high">high</option>
          <option value="critical">critical</option>
        </select>
      </div>

      <div className="table-card">
        <table className="reports-table">
          <thead>
            <tr>
              <th>Title</th>
              <th>Type</th>
              <th>Severity</th>
              <th>Component</th>
              <th>Confidence</th>
              <th>Status</th>
              <th>Created</th>
              <th>GitHub</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {reports.length === 0 ? (
              <tr>
                <td colSpan={9}>No reports found.</td>
              </tr>
            ) : (
              reports.map((r) => (
                <tr key={r._id}>
                  <td>{r.extracted?.title || 'Untitled'}</td>
                  <td>{r.aiPrediction?.type}</td>
                  <td>{r.adminReview?.severity || r.aiPrediction?.severity}</td>
                  <td>{r.adminReview?.component || r.aiPrediction?.component}</td>
                  <td>{Math.round((r.aiPrediction?.confidence || 0) * 100)}%</td>
                  <td>
                    <span className={`status-pill status-${r.status}`}>
                      {r.status}
                    </span>
                  </td>
                  <td>{new Date(r.createdAt).toLocaleDateString()}</td>
                  <td>
                    {r.github?.issueUrl ? (
                      <a
                        href={r.github.issueUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="issue-link"
                      >
                        #{r.github.issueNumber}
                      </a>
                    ) : r.aiPrediction?.duplicateMatch?.matchedIssueUrl ? (
                      <a
                        href={r.aiPrediction.duplicateMatch.matchedIssueUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="issue-link"
                      >
                        matched #{r.aiPrediction.duplicateMatch.matchedIssueNumber}
                      </a>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setSelectedReportId(r._id)}
                    >
                      Details
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="pagination">
        <button
          type="button"
          className="btn-secondary"
          disabled={pagination.page <= 1}
          onClick={() => setPage((p) => Math.max(p - 1, 1))}
        >
          Previous
        </button>
        <span>
          Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
        </span>
        <button
          type="button"
          className="btn-secondary"
          disabled={pagination.page >= pagination.totalPages}
          onClick={() => setPage((p) => p + 1)}
        >
          Next
        </button>
      </div>

      {selectedReportId && (
        <ReportDetailModal
          reportId={selectedReportId}
          onClose={() => setSelectedReportId(null)}
          onUpdated={loadData}
        />
      )}
    </div>
  );
}
