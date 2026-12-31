import { useEffect, useRef, useState } from 'react';
import {
  fetchConversation,
  markNotificationsRead,
  sendChatMessage,
} from '../../api/chatApi.js';
import './ChatWidget.css';

const SESSION_STORAGE_KEY = 'ai_bug_router_session_id';

export default function ChatWidget() {
  const [isOpen, setIsOpen] = useState(false);
  const [sessionId, setSessionId] = useState(
    () => localStorage.getItem(SESSION_STORAGE_KEY) || ''
  );
  const [messages, setMessages] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState([]);
  const messagesEndRef = useRef(null);

  // Restore existing conversation & check for issue-closed notifications
  useEffect(() => {
    if (!sessionId) return;

    fetchConversation(sessionId)
      .then((data) => {
        if (!data) {
          localStorage.removeItem(SESSION_STORAGE_KEY);
          setSessionId('');
          return;
        }
        setMessages(data.messages || []);
        setNotifications(data.notifications || []);
      })
      .catch((err) => setError(err.message));
  }, [sessionId]);

  // Auto-scroll to latest message
  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  async function handleToggle() {
    const nextOpen = !isOpen;
    setIsOpen(nextOpen);

    if (nextOpen && unreadCount > 0 && sessionId) {
      try {
        const res = await markNotificationsRead(sessionId);
        setNotifications(res.notifications || []);
      } catch {
        // Non-blocking
      }
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || loading) return;

    setError('');
    setLoading(true);

    try {
      const data = await sendChatMessage(trimmed, sessionId);
      if (data.sessionId && data.sessionId !== sessionId) {
        setSessionId(data.sessionId);
        localStorage.setItem(SESSION_STORAGE_KEY, data.sessionId);
      }
      setMessages(data.messages || []);
      setNotifications(data.notifications || []);
      setWarnings(data.warnings || []);
      setInput('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function handleNewChat() {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    setSessionId('');
    setMessages([]);
    setNotifications([]);
    setWarnings([]);
    setError('');
  }

  return (
    <>
      <button type="button" className="chat-launcher" onClick={handleToggle}>
        <span>{isOpen ? 'Close Support' : 'Report Bug / Help'}</span>
        {unreadCount > 0 && <span className="chat-badge">{unreadCount}</span>}
      </button>

      {isOpen && (
        <section className="chat-panel" aria-label="Support chat">
          <header className="chat-header">
            <h2>Support Assistant</h2>
            <div className="chat-header-actions">
              <button
                type="button"
                className="chat-header-btn"
                onClick={handleNewChat}
              >
                New Chat
              </button>
              <button
                type="button"
                className="chat-header-btn"
                onClick={handleToggle}
              >
                &times;
              </button>
            </div>
          </header>

          {notifications.length > 0 && (
            <div className="chat-notifications">
              {notifications.map((n, idx) => (
                <div key={n._id || idx}>
                  {n.message}{' '}
                  {n.issueUrl && (
                    <a href={n.issueUrl} target="_blank" rel="noreferrer">
                      #{n.issueNumber}
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="chat-safety-banner" role="note">
            Please do not share passwords, OTPs, or secret tokens. Emails,
            passwords, OTPs, and tokens are automatically redacted before saving
            or sending.
          </div>

          {warnings.length > 0 && (
            <div className="chat-redaction-warning" role="status">
              {warnings.join(' ')}
            </div>
          )}

          <div className="chat-messages">
            {messages.length === 0 && (
              <p className="chat-empty">
                Describe a bug, ask a question, or suggest a feature.
              </p>
            )}

            {messages.map((msg, idx) => (
              <div
                key={idx}
                className={`chat-bubble ${
                  msg.role === 'user'
                    ? 'chat-bubble-user'
                    : 'chat-bubble-assistant'
                }`}
              >
                {msg.content}
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>

          {error && <div className="chat-error">{error}</div>}

          <form className="chat-form" onSubmit={handleSubmit}>
            <input
              type="text"
              className="chat-input"
              placeholder="Describe your issue..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={loading}
            />
            <button
              type="submit"
              className="chat-send-btn"
              disabled={loading || !input.trim()}
            >
              {loading ? '...' : 'Send'}
            </button>
          </form>
        </section>
      )}
    </>
  );
}
