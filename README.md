# AI Support System That Automatically Routes Bugs to GitHub

An intelligent, production-minded support triage platform built with **React + Vite**, **Node.js + Express**, **MongoDB (Mongoose)**, **Google Gemini (`@google/genai`)**, and **GitHub Octokit**.

It turns unstructured user support chats into validated, deduplication-ready GitHub issues—while enforcing PII redaction, prompt-injection boundaries, confidence-based human review, atomic idempotency, and HMAC-verified GitHub webhooks.

---

## Tech Stack

- **Frontend:** React 19, Vite 6
- **Backend:** Node.js, Express 4, Zod, `express-rate-limit`, `helmet`, `cookie-parser`
- **Database:** MongoDB + Mongoose 8
- **AI:** Google Gemini API (`@google/genai`, model configured via `GEMINI_CHAT_MODEL`)
- **GitHub:** Octokit REST API + Raw-Body HMAC SHA-256 Webhooks
- **Auth:** `bcryptjs` + JWT in `HttpOnly` cookies
- **Testing:** Node.js built-in test runner (`node --test`) + Supertest (mocked Octokit & Mongoose)

---

## System Architecture

```mermaid
flowchart LR
    U[User in Chat Widget] -->|POST /api/chat| RL[Rate Limiter & PII Redactor]
    RL -->|Redacted Data Only| AI[Gemini API + Zod Validator]
    AI -->|Missing Details <= 3| U
    AI -->|Question| FAQ[Grounded Answer from faq.md]
    AI -->|Low Confidence| RQ[Admin Review Queue]
    AI -->|High Confidence Bug / Feature| GH[Octokit: Idempotent Issue Sync]
    ADM[Admin Dashboard] -->|HttpOnly JWT Cookie| API[Protected /api/admin Routes]
    API -->|Edit & Approve| GH
    GH -->|Create Issue + Labels + Assignee| REPO[(GitHub Repository)]
    REPO -->|issues.closed / reopened| WH[Webhook Handler: HMAC SHA-256]
    WH -->|Update Status & Notify| DB[(MongoDB)]
    DB -->|In-Chat Notification| U
```

---

## Key Engineering Highlights

- **PII & Secret Redaction Before Storage (`server/src/services/redactor.js`)**
  Strips emails, GitHub PATs, Gemini/API keys, JWTs, Bearer tokens, and natural English/Hinglish password phrases (e.g., `"my password is ..."`, `"mera password ... hai"`) **before** saving to MongoDB or sending to Gemini/GitHub—while avoiding false positives on phrases like `"password reset is not working"`.
- **Prompt-Injection Defense & Strict Schema Validation (`server/src/services/gemini.service.js`, `aiValidator.js`)**
  Wraps user messages inside `<user_conversation>` data delimiters, enforces a hard cap of **3 follow-up questions**, answers product questions strictly from `server/src/docs/faq.md`, and validates every AI response with **Zod**.
- **Two-Layer Idempotent GitHub Sync (`server/src/services/github.service.js`)**
  1. **Atomic MongoDB Lock:** `Report.findOneAndUpdate` atomically transitions `approved` → `creating_issue` so concurrent approvals cannot race.
  2. **Hidden Marker Recovery:** Every issue body embeds `<!-- idempotency-key: <uuid> -->`. Before creating an issue, the service searches GitHub for that marker so even a lost network response after issue creation will never produce a duplicate issue.
- **Configurable Label & Assignee Routing (`server/src/config/routingMap.js`)**
  Automatically maps severity (`priority:*`), component (`component:*`), and type (`bug` / `enhancement`), creates missing labels safely, and assigns issues via environment variables (`AUTH_ASSIGNEE`, `UI_ASSIGNEE`, etc.).
- **Confidence-Based Human Review & Admin Dashboard**
  Low-confidence reports (`confidence < CONFIDENCE_THRESHOLD`) stay in `pending_review` until an authenticated admin edits and approves or rejects them.
- **Timing-Safe GitHub Webhooks (`server/src/services/webhook.service.js`)**
  Verifies `X-Hub-Signature-256` against the raw request buffer using `crypto.timingSafeEqual`, validates repository owner/name, and handles `issues.closed` and `issues.reopened` idempotently—pushing an in-chat notification to the user when their issue is closed.

---

## Project Structure

```text
github-project/
├── client/
│   ├── src/
│   │   ├── api/
│   │   │   ├── adminApi.js
│   │   │   └── chatApi.js
│   │   ├── components/
│   │   │   ├── Admin/
│   │   │   │   ├── AdminDashboard.css
│   │   │   │   ├── AdminDashboard.jsx
│   │   │   │   ├── AdminLogin.jsx
│   │   │   │   └── ReportDetailModal.jsx
│   │   │   └── ChatWidget/
│   │   │       ├── ChatWidget.css
│   │   │       └── ChatWidget.jsx
│   │   ├── context/
│   │   │   └── AuthContext.jsx
│   │   ├── App.jsx
│   │   ├── index.css
│   │   └── main.jsx
│   ├── index.html
│   ├── package.json
│   └── vite.config.js
├── server/
│   ├── src/
│   │   ├── config/
│   │   │   ├── db.js
│   │   │   ├── env.js
│   │   │   └── routingMap.js
│   │   ├── docs/
│   │   │   └── faq.md
│   │   ├── middleware/
│   │   │   ├── auth.js
│   │   │   ├── errorHandler.js
│   │   │   └── rateLimiter.js
│   │   ├── models/
│   │   │   ├── AdminUser.js
│   │   │   ├── Conversation.js
│   │   │   └── Report.js
│   │   ├── routes/
│   │   │   ├── admin.routes.js
│   │   │   ├── auth.routes.js
│   │   │   ├── chat.routes.js
│   │   │   └── webhook.routes.js
│   │   ├── scripts/
│   │   │   └── seedAdmin.js
│   │   ├── services/
│   │   │   ├── aiValidator.js
│   │   │   ├── auth.service.js
│   │   │   ├── gemini.service.js
│   │   │   ├── github.service.js
│   │   │   ├── redactor.js
│   │   │   ├── report.service.js
│   │   │   ├── retry.js
│   │   │   └── webhook.service.js
│   │   └── app.js
│   ├── tests/
│   │   ├── aiValidator.test.js
│   │   ├── auth.test.js
│   │   ├── githubSync.test.js
│   │   ├── redactor.test.js
│   │   ├── routingMap.test.js
│   │   └── webhook.test.js
│   ├── package.json
│   └── server.js
├── .env.example
├── .gitignore
└── README.md
```

---

## API Endpoints

### Public & Webhook Routes
| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Server & MongoDB healthcheck |
| `POST` | `/api/chat` | Send chat message (rate-limited, redacted, AI triaged) |
| `GET` | `/api/chat/:sessionId` | Fetch conversation history & in-chat notifications |
| `POST` | `/api/chat/:sessionId/notifications/read` | Mark in-chat notifications as read |
| `POST` | `/api/webhooks/github` | Raw-body HMAC SHA-256 verified GitHub `issues` webhook |

### Admin Auth & Protected Dashboard Routes
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/auth/login` | Public (rate-limited) | Authenticate admin & set `HttpOnly` JWT cookie |
| `POST` | `/api/auth/logout` | Public | Clear auth cookie |
| `GET` | `/api/auth/me` | `requireAdmin` | Get current authenticated admin |
| `GET` | `/api/admin/stats` | `requireAdmin` | Report counts & recent reports |
| `GET` | `/api/admin/reports` | `requireAdmin` | Search, filter (`status`, `severity`, `type`), paginate |
| `GET` | `/api/admin/reports/:id` | `requireAdmin` | Report details + conversation transcript |
| `POST` | `/api/admin/reports/:id/approve` | `requireAdmin` | Edit fields, approve, and sync to GitHub |
| `POST` | `/api/admin/reports/:id/reject` | `requireAdmin` | Reject a report without creating a GitHub issue |
| `GET` | `/api/admin/routing-map` | `requireAdmin` | View label & assignee routing configuration |

---

## Local Setup & Installation

### 1. Prerequisites
- **Node.js 20+**
- **MongoDB** (local instance or MongoDB Atlas)
- **Google Gemini API Key**
- **GitHub Personal Access Token** (with `repo` scope)

### 2. Install Dependencies
```powershell
cd server; npm install
cd ..\client; npm install
```

### 3. Configure `.env`
Copy `.env.example` to `.env` in the project root and configure your values:

| Variable | Description |
| --- | --- |
| `PORT` | Backend port (default `5000`) |
| `CLIENT_URL` | Frontend origin for CORS (default `http://localhost:5173`) |
| `MONGODB_URI` | MongoDB connection URI |
| `GEMINI_API_KEY` | Google Gemini API key |
| `GEMINI_CHAT_MODEL` | Chat model name (default `gemini-3.8-flash`) |
| `GEMINI_EMBEDDING_MODEL` | Embedding model name (default `gemini-embedding-2`) |
| `GITHUB_TOKEN` | GitHub PAT (`repo` scope) |
| `GITHUB_OWNER` | GitHub repository owner or organization |
| `GITHUB_REPO` | Target GitHub repository name |
| `GITHUB_WEBHOOK_SECRET` | Secret configured on the GitHub webhook |
| `AUTH_ASSIGNEE`, `UI_ASSIGNEE`, `API_ASSIGNEE`, `PAYMENTS_ASSIGNEE`, `OTHER_ASSIGNEE` | Optional GitHub usernames per component |
| `CONFIDENCE_THRESHOLD` | Minimum confidence for auto-approval (default `0.75`) |
| `JWT_SECRET` | Long random secret for signing admin JWTs |
| `ADMIN_EMAIL` | Initial admin email for seeding |
| `ADMIN_PASSWORD` | Initial admin password for seeding |
| `AUTH_COOKIE_NAME` | Cookie name (default `admin_token`) |
| `AUTH_COOKIE_SECURE` | `true` for HTTPS production, `false` for local HTTP |
| `AUTH_COOKIE_SAME_SITE` | `lax`, `strict`, or `none` |
| `AUTH_COOKIE_DOMAIN` | Optional cookie domain |
| `AUTH_TOKEN_EXPIRES_IN` | JWT expiration (default `1d`) |
| `AUTH_LOGIN_RATE_LIMIT` | Max login attempts per 15 min (default `10`) |

### 4. Seed the Initial Admin Account
```powershell
cd server
npm run seed:admin
```

### 5. GitHub Webhook Setup (Local Testing)
1. Start a webhook proxy (e.g., [smee.io](https://smee.io) or `ngrok`) forwarding to `http://localhost:5000/api/webhooks/github`.
2. In your GitHub repo **Settings → Webhooks → Add webhook**:
   - **Payload URL:** Your proxy URL
   - **Content type:** `application/json`
   - **Secret:** Matches `GITHUB_WEBHOOK_SECRET` in `.env`
   - **Events:** Select **Issues**

### 6. Run the Application
```powershell
# Terminal 1 — Backend
cd server; npm run dev

# Terminal 2 — Frontend
cd client; npm run dev
```
Open **http://localhost:5173** to use the Support Portal & Chat Widget, and click **Admin Dashboard** in the top navigation bar to sign in.

---

## Testing & Verification

```powershell
# Run all 24 server unit & integration tests (Octokit and DB mocked)
cd server
npm test

# Build frontend for production
cd ..\client
npm run build
```

---

## Roadmap (Upcoming Phases)
- **Phase 5 — Duplicate Detection:** Embedding-based similarity search (`gemini-embedding-2`) against existing open/closed GitHub issues + first-time backfill script.
- **Phase 6 — AI Accuracy Dashboard:** Ground-truth admin labeling, per-field accuracy, confidence-bucket analysis, false/missed duplicate tracking, and a 50-sample offline evaluation script.
