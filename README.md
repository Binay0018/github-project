# AI Support System That Automatically Routes Bugs to GitHub

An end-to-end support triage platform built with **React + Vite**, **Node.js + Express**, **MongoDB (Mongoose)**, **Google Gemini (`@google/genai`)**, and **GitHub Octokit**.

> **Status Legend**
> - **Working**: Built and verified by automated tests or build commands (see [Verification Outputs](#verification-outputs)). Note: server tests mock Mongoose models and Octokit so they do not hit live databases or external APIs.
> - **Untested**: Code exists in the repository and passes syntax/build checks, but has not been executed against live MongoDB, Gemini, GitHub, or a browser.
> - **Planned**: Not built yet (scheduled for upcoming phases).

---

## Tech Stack

- **Frontend:** React 19, Vite 6
- **Backend:** Node.js, Express 4, Zod, `express-rate-limit`, `helmet`, `cookie-parser`
- **Database:** MongoDB + Mongoose 8
- **AI:** Google Gemini API (`@google/genai`, model configured via `GEMINI_CHAT_MODEL`)
- **GitHub:** Octokit REST API + Raw-Body HMAC SHA-256 Webhooks
- **Auth:** `bcryptjs` + JWT in `HttpOnly` cookies
- **Testing:** Node.js built-in test runner (`node --test`) + Supertest

---

## Current Architecture (Built in Phases 1–4)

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

## Feature Status Matrix

| Feature | Status | Notes |
| --- | --- | --- |
| PII & Secret Redaction (`server/src/services/redactor.js`) | **Working** | 4/4 unit tests pass (emails, tokens, JWTs, English & Hinglish password phrases, false-positive guards). |
| AI JSON Validation & Max-3 Follow-Up Cap (`server/src/services/aiValidator.js`) | **Working** | 4/4 unit tests pass (bug JSON, grounded FAQ, max-3 cap, invalid field rejection). |
| Admin Auth: Seed, Login, Logout, `HttpOnly` Cookie, `requireAdmin` | **Working** | 4/4 tests pass via Supertest with mocked `AdminUser`. |
| Label & Assignee Mapping (`server/src/config/routingMap.js`) | **Working** | 4/4 unit tests pass (`priority:*`, `component:*`, `bug`/`enhancement`, env assignees). |
| Idempotent GitHub Issue Sync (`server/src/services/github.service.js`) | **Working** | 5/5 tests pass with mocked Octokit & `Report` (issue body marker, recovery, concurrent/repeat protection, question block, reject). |
| GitHub Webhooks (`issues.closed`, `issues.reopened`, HMAC SHA-256) | **Working** | 3/3 tests pass via Supertest with mocked `Report` & `Conversation`. |
| Live Gemini Triage & `faq.md` Q&A (`server/src/services/gemini.service.js`) | **Untested** | Code exists and syntax-checks; not yet run against live Gemini API. |
| Chat API & MongoDB Persistence (`server/src/routes/chat.routes.js`) | **Untested** | Code exists and syntax-checks; not yet tested against live MongoDB or HTTP tests. |
| Admin Dashboard Stats, Search, Filter, Pagination & Modal UI | **Untested** | Code exists and compiles in `npm run build`; not yet tested in a live browser against MongoDB. |
| Chat Widget UI (`client/src/components/ChatWidget/ChatWidget.jsx`) | **Untested** | Code exists and compiles in `npm run build`; not yet tested interactively in a browser. |
| Duplicate Detection via Embeddings (`gemini-embedding-2`, `IssueEmbedding`, `syncGitHubIssues.js`) | **Planned** | Not built yet (Phase 5). |
| Webhook `issues.opened` / `issues.edited` Embedding Sync | **Planned** | Not built yet (Phase 5). |
| AI Accuracy Dashboard, Ground-Truth Labeling & 50-Sample Eval Script | **Planned** | Not built yet (Phase 6). |

---

## API Endpoints & Status

### Public & Webhook Routes
| Method | Endpoint | Status | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/health` | **Untested** | Returns server & MongoDB connection state. |
| `POST` | `/api/chat` | **Untested** | Rate-limited, redacts PII, calls Gemini triage. |
| `GET` | `/api/chat/:sessionId` | **Untested** | Fetches conversation & notifications by UUID. |
| `POST` | `/api/chat/:sessionId/notifications/read` | **Untested** | Marks in-chat notifications as read. |
| `POST` | `/api/webhooks/github` | **Working** | Verified in `webhook.test.js` (HMAC SHA-256, `closed`, `reopened`, idempotency). |

### Admin Auth & Protected Dashboard Routes
| Method | Endpoint | Auth | Status | Notes |
| --- | --- | --- | --- | --- |
| `POST` | `/api/auth/login` | Public (rate-limited) | **Working** | Tested in `auth.test.js` (valid + invalid login). |
| `POST` | `/api/auth/logout` | Public | **Working** | Tested in `auth.test.js`. |
| `GET` | `/api/auth/me` | `requireAdmin` | **Working** | Tested in `auth.test.js` (200 & 401). |
| `GET` | `/api/admin/reports` | `requireAdmin` | **Working (auth) / Untested (query)** | 401 guard tested in `auth.test.js`; live search/filter/pagination untested. |
| `POST` | `/api/admin/reports/:id/approve` | `requireAdmin` | **Working (auth & service)** | 401 guard tested in `auth.test.js`; `approveAndSyncReport` service tested in `githubSync.test.js`. |
| `POST` | `/api/admin/reports/:id/reject` | `requireAdmin` | **Working (service) / Untested (HTTP)** | `rejectReport` service tested in `githubSync.test.js`; HTTP route untested. |
| `GET` | `/api/admin/stats` | `requireAdmin` | **Untested** | Code exists; not yet covered by tests. |
| `GET` | `/api/admin/reports/:id` | `requireAdmin` | **Untested** | Code exists; not yet covered by tests. |
| `GET` | `/api/admin/routing-map` | `requireAdmin` | **Untested** | Code exists; not yet covered by tests. |
| `PATCH` | `/api/admin/reports/:id/label` | `requireAdmin` | **Planned** | Not built yet (Phase 6). |
| `GET` | `/api/admin/accuracy` | `requireAdmin` | **Planned** | Not built yet (Phase 6). |

---

## Commands & Status

| Command | Directory | Status | Notes |
| --- | --- | --- | --- |
| `npm test` | `server/` | **Working** | 24/24 tests pass across 6 suites (mocked Mongoose & Octokit). |
| `npm run build` | `client/` | **Working** | Vite production build succeeds (38 modules transformed). |
| `npm run seed:admin` | `server/` | **Untested** | `seedAdminFromEnv()` logic passes in `auth.test.js`; CLI script not yet run against live MongoDB. |
| `npm run dev` | `server/` & `client/` | **Untested** | Not yet run together as live servers against MongoDB/Gemini/GitHub. |

---

## Verification Outputs

### `cd server; npm test`
```text
> ai-bug-router-server@1.0.0 test
> node --test tests/*.test.js

▶ validateAiDecision
  ✔ validates a well-formed bug JSON response (even with markdown fences) (2.8942ms)
  ✔ validates a grounded question response (0.7679ms)
  ✔ rejects need_info when followUpCount has already reached 3 (0.8161ms)
  ✔ rejects invalid severity or confidence out of range (0.7905ms)
✔ validateAiDecision (6.1517ms)
▶ Admin authentication & protected routes
  ✔ seeds initial admin from environment variables (270.7901ms)
  ✔ logs in with valid credentials, sets HttpOnly cookie, accesses protected route, and logs out (542.518ms)
  ✔ rejects invalid login credentials with 401 (469.174ms)
  ✔ blocks unauthenticated access to protected admin routes (17.703ms)
✔ Admin authentication & protected routes (1301.1398ms)
▶ GitHub sync, idempotency, approval, and rejection
  ✔ formats GitHub issue body with hidden idempotency marker (0.7572ms)
  ✔ creates a GitHub issue with labels and assignees using mocked Octokit (1.3867ms)
  ✔ recovers existing GitHub issue by idempotencyKey without creating a duplicate (0.4245ms)
  ✔ prevents duplicate issues on concurrent or repeated approval requests (0.3794ms)
  ✔ blocks questions from creating GitHub issues and supports rejecting reports (0.7528ms)
✔ GitHub sync, idempotency, approval, and rejection (4.601ms)
▶ redactSensitiveData
  ✔ redacts emails, GitHub tokens, Gemini keys, and JWTs (3.3014ms)
  ✔ redacts key=value and natural English password phrases (0.391ms)
  ✔ redacts Hinglish password phrases (0.2843ms)
  ✔ does NOT redact normal bug descriptions mentioning password (0.2346ms)
✔ redactSensitiveData (5.6184ms)
▶ routingMap
  ✔ maps bug severity, component, and type to GitHub labels (1.7188ms)
  ✔ prefers adminReview overrides when mapping labels (1.8474ms)
  ✔ maps feature_request to enhancement without priority label (0.762ms)
  ✔ maps component to configured assignee or empty array when unset (0.3912ms)
✔ routingMap (6.414ms)
▶ GitHub webhooks & signature verification
  ✔ verifies valid HMAC SHA-256 signature and rejects invalid ones (1.0052ms)
  ✔ rejects webhook requests with invalid signature (401) (30.0374ms)
  ✔ handles issues.closed and issues.reopened idempotently (10.4913ms)
✔ GitHub webhooks & signature verification (42.3195ms)
ℹ tests 24
ℹ suites 6
ℹ pass 24
ℹ fail 0
```

### `cd client; npm run build`
```text
> ai-bug-router-client@1.0.0 build
> vite build

vite v6.4.6 building for production...
transforming...
✓ 38 modules transformed.
rendering chunks...
computing gzip size...
dist/index.html                   0.42 kB │ gzip:  0.29 kB
dist/assets/index-rYb4jxg0.css    7.04 kB │ gzip:  1.94 kB
dist/assets/index-BkQgJpQn.js   242.15 kB │ gzip: 74.34 kB
✓ built in 645ms
```

---

## Local Setup

1. **Install dependencies:**
   ```powershell
   cd server; npm install
   cd ..\client; npm install
   ```
2. **Configure `.env`:** Copy `.env.example` to `.env` in the project root and set `MONGODB_URI`, `GEMINI_API_KEY`, `GITHUB_TOKEN`, `GITHUB_OWNER`, `GITHUB_REPO`, `GITHUB_WEBHOOK_SECRET`, `JWT_SECRET`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD`.
3. **Seed initial admin:**
   ```powershell
   cd server; npm run seed:admin
   ```
4. **Run locally:**
   ```powershell
   # Terminal 1
   cd server; npm run dev
   # Terminal 2
   cd client; npm run dev
   ```
