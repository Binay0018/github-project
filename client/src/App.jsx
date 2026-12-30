import { useEffect, useState } from 'react';
import ChatWidget from './components/ChatWidget/ChatWidget.jsx';
import AdminLogin from './components/Admin/AdminLogin.jsx';
import AdminDashboard from './components/Admin/AdminDashboard.jsx';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';

function AppContent() {
  const [view, setView] = useState('support');
  const [health, setHealth] = useState(null);
  const [error, setError] = useState('');
  const { admin, loading } = useAuth();

  useEffect(() => {
    fetch('/api/health')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => setHealth(data))
      .catch((err) => setError(err.message));
  }, []);

  return (
    <>
      <nav className="topbar">
        <span className="topbar-brand">AI Bug Router</span>
        <div className="topbar-nav">
          <button
            type="button"
            className={`nav-btn ${view === 'support' ? 'active' : ''}`}
            onClick={() => setView('support')}
          >
            Support Portal
          </button>
          <button
            type="button"
            className={`nav-btn ${view === 'admin' ? 'active' : ''}`}
            onClick={() => setView('admin')}
          >
            Admin Dashboard
          </button>
        </div>
      </nav>

      {view === 'support' ? (
        <main className="container">
          <div className="card">
            <h1>AI Support System &rarr; GitHub Bug Router</h1>
            <p className="subtitle">
              Phase 4: Admin Authentication, Review Queue &amp; GitHub Issues
            </p>

            <div className="status-box">
              {error && (
                <p>
                  Backend Status:{' '}
                  <span className="badge badge-err">Offline ({error})</span>
                </p>
              )}
              {!error && !health && <p>Checking backend health...</p>}
              {health && (
                <div>
                  <p>
                    Backend Status:{' '}
                    <span className="badge badge-ok">{health.status}</span>
                  </p>
                  <p>
                    Database: <strong>{health.db}</strong>
                  </p>
                  <p>
                    Chat Model: <code>{health.models?.chat}</code>
                  </p>
                  <p>
                    Embedding Model: <code>{health.models?.embedding}</code>
                  </p>
                </div>
              )}
            </div>
          </div>
        </main>
      ) : loading ? (
        <div className="container">Checking session...</div>
      ) : admin ? (
        <AdminDashboard />
      ) : (
        <AdminLogin />
      )}

      <ChatWidget />
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}
