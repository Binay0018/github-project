import { useEffect, useState } from 'react';
import ChatWidget from './components/ChatWidget/ChatWidget.jsx';

export default function App() {
  const [health, setHealth] = useState(null);
  const [error, setError] = useState('');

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
    <main className="container">
      <div className="card">
        <h1>AI Support System &rarr; GitHub Bug Router</h1>
        <p className="subtitle">Phase 2: Chat Widget, Redaction &amp; Rate Limiting</p>

        <div className="status-box">
          {error && (
            <p>
              Backend Status: <span className="badge badge-err">Offline ({error})</span>
            </p>
          )}
          {!error && !health && <p>Checking backend health...</p>}
          {health && (
            <div>
              <p>
                Backend Status: <span className="badge badge-ok">{health.status}</span>
              </p>
              <p>Database: <strong>{health.db}</strong></p>
              <p>Chat Model: <code>{health.models?.chat}</code></p>
              <p>Embedding Model: <code>{health.models?.embedding}</code></p>
            </div>
          )}
        </div>
      </div>

      <ChatWidget />
    </main>
  );
}
