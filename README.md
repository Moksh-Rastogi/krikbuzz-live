# Krikbuzz Live

Full-stack live cricket scoring, ball-by-ball replay, fan predictions, leaderboard, moderated fan chat, and Gemini-powered AI commentary & Q&A platform built with **Next.js 16 (TypeScript)**, **Node.js / Express 5 / MongoDB (Mongoose 9)**, **Socket.IO**, and **`@google/genai`**.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the system diagram, MongoDB data model, core execution flows, and engineering trade-offs.

---

## Feature Status

| Requirement | Feature | Status | Notes |
| --- | --- | --- | --- |
| **M1** | Auth & Roles (`fan` / `admin`) | **Complete** | bcrypt password hashing, Bearer JWT, server-side RBAC, public signup forces `fan`, `seed:admin` script |
| **M2** | Live Feed & Data Model | **Complete** | `Match` & `Ball` models, `uniq_match_innings_seq`, scoreboard derived from persisted `Ball` records (legal balls only) |
| **M3** | Realtime Engine & Replay | **Complete** | Socket.IO `/ws`, `match:<id>` rooms, `type: "ball"` + increasing `seq`, persist-before-broadcast, `50/50` clients `<1s` locally, sequence replay + live buffering |
| **M4** | Predictions & Leaderboard | **Complete** | Buckets `0-5`, `6-10`, `11+`, unique index, server-side lock on over start, `10/3/0` scoring, idempotent recovery, live leaderboard |
| **M5** | Moderated Fan Chat | **Complete** | Realtime `chat:message`, rolling `5/10s` limit (`429`), local + Gemini AI semantic moderation (`422` blocked, fail-closed `503`), `{ text }` & `{ message }` |
| **M6** | AI Commentary & Ask the Match | **Complete** | Durable `CommentaryJob` queue, Gemini primary + Groq fallback (`openai/gpt-oss-20b`), non-blocking `ball:commentary`, grounded `POST /api/matches/:id/ask` (`10/60s` IP limit) |
| **M7** | Product Quality & Accessibility | **Complete** | Responsive across `320px`–`1920px`, loading/empty/error states, `AuthModal` focus trap + Escape, ARIA live regions & dynamic ball-pill labels (`10/10` + Chrome/Edge PASS) |
| **Bonus** | Voice-Enabled Ask the Match | **Complete** | Unified composer w/ Web Speech API STT (editable, never auto-submits) + manual TTS Listen/Stop (`3/3` + Chrome/Edge E2E PASS w/ mocked speech) |
| **Ops** | Production Deployment (Live HTTPS URL) | **Pending** | Render + Vercel config ready (`server.js`/`db.js` fail-fast, multi-origin CORS, `.env.example`); live incognito & WAN 50-client check pending deploy |

---

## Progress Summary

### Completed — Day 1 (Backend Foundation & Simulator)
- **Project Scaffold & Modular Architecture**: `client/` (Next.js App Router, TypeScript, Tailwind CSS 4) and `server/` (Express 5, Mongoose 9, CommonJS) with modular folders.
- **Database & Configuration**:
  - `dotenv` loads `server/.env` at the top of [server/src/server.js](server/src/server.js) before service imports.
  - Connected **MongoDB Atlas** via Mongoose ([server/src/config/db.js](server/src/config/db.js)) with an automatic public DNS (`8.8.8.8`, `1.1.1.1`) fallback for local `querySrv` DNS issues.
  - Health endpoint `GET /api/health` returning exact `{"status":"ok"}`.
- **Authentication & Role-Based Access Control (RBAC)**:
  - `User` model with `bcryptjs` password hashing (`select: false`, redacted from JSON) and `fan` / `admin` roles (unique email index `email_1`).
  - Public signup (`POST /api/auth/signup`) validates inputs, rejects duplicate emails (`409`), and always enforces `role: "fan"`.
  - Login (`POST /api/auth/login`) verifies password and issues signed JWTs (`id`, `role`, expiry from env).
  - `protect` and `adminOnly` middleware for Bearer JWT verification and server-side role enforcement.
  - Idempotent admin seed script (`npm run seed:admin`) reading credentials from environment variables (never hardcoded).
- **Match & Ball Models**:
  - `Match` model using string `_id` (demo match ID: `demo`).
  - `Ball` model with strictly increasing `seq`, `innings`, `over` (0-indexed), `ball`, `runs`, `extras`, `extraType`, `isLegal`, `wicket`, and unique compound index `uniq_match_innings_seq` on `{ matchId: 1, innings: 1, seq: 1 }`.
  - Idempotent `initDemoMatch()` initializer invoked on server startup.
- **Always-Live Demo Cricket Simulator & Matches REST APIs**:
  - Continuous background simulator for `demo` (`2.5s` default interval, ≤ 3s cadence) handling dots, 1/2/3/4/6 runs, wides, no-balls, wickets, 10-wicket/overs-limit innings transitions, match completion, and indefinite cycle resets.
  - Aggregation-based scoreboard service deriving runs, wickets, legal balls, overs, run rate, and extras strictly from persisted `Ball` records.
  - Per-match FIFO async mutex (`withMatchLock`) so admin manual `POST /api/matches/:id/simulate` queues safely alongside the live auto-simulator instead of returning `409`.
  - Hardened edge cases: malformed JSON → `400`, non-ObjectId JWT → `401`, whitespace-only password → `400`, `?since=` overflow → `400`.

### Completed — Day 2 (Realtime Engine, Reconnect Replay & Live Frontend)
- **Socket.IO Realtime Engine (`/ws`)**:
  - Attached to the Express HTTP server (`http.createServer(app)`) at path `/ws` with CORS from `CLIENT_URL`.
  - Match-specific rooms (`match:<matchId>`, e.g., `match:demo`) with handshake validation (`matchId`, `since`, optional `innings`).
  - Persists every ball in MongoDB **strictly before** a single non-blocking `io.to(room).emit("ball", payload)` broadcast.
  - Lightweight `ball` payload (`~544–554B`) with `generatedAt`, `persistedAt`, and `broadcastAt` timestamps, plus non-blocking `ball:ack` latency telemetry.
  - Optimizations: zero DB queries on live broadcast path, `5s` TTL cache + in-flight dedup for `Match.exists`, replay in-flight dedup, `perMessageDeflate: false`, and `serveClient: false`.
- **Sequence-Based Reconnect Replay**:
  - Joins the match room before querying MongoDB replay so mid-replay live balls are never lost.
  - Emits `ball:replay` + explicit `ball:replay:complete` (or `ball:replay:error`), sorted `{ innings: 1, seq: 1 }`.
  - Reusable `createReplayProcessor` ([server/src/realtime/replayBuffer.js](server/src/realtime/replayBuffer.js) & [client/src/services/replayBuffer.ts](client/src/services/replayBuffer.ts)) buffers live balls during replay, deduplicates by `(innings, seq)`, and processes strictly ascending `seq > lastProcessedSeq`.
- **Mobile-First Live Match Frontend (`client/`)**:
  - Typed service layer (`types.ts`, `authApi.ts`, `matchApi.ts`, `replayBuffer.ts`, `matchSocket.ts`) using live backend APIs and Socket.IO `/ws` (zero mock data).
  - Core components: `ConnectionBadge`, `ScoreboardCard`, `BallFeed`, and `LiveMatchView` exposed on both `/` and `/matches/demo`.

### Completed — Day 3 (Predictions, Leaderboard, Fan Chat & Gemini AI)
- **Over Predictions (Backend + UI)**:
  - `Prediction` Mongoose model with unique compound index `uniq_user_match_innings_over` on `{ userId: 1, matchId: 1, innings: 1, over: 1 }` (`over` is 0-indexed in backend, displayed 1-indexed in UI).
  - Buckets: `0-5`, `6-10`, `11+`. Scoring: **exact = 10 pts**, **adjacent = 3 pts**, **non-adjacent = 0 pts**.
  - Server-side locking derived from persisted `Ball`/`Match` state — locks as soon as any delivery (legal, wide, or no-ball) is recorded in the target over, or for completed overs/previous innings/finished matches (`409`).
  - Idempotent over scoring (`scoreOverPredictions`) on the 6th legal ball (or innings-ending partial over) using atomic `status: "pending"` conditional updates, plus startup crash recovery (`scorePendingCompletedOvers`).
  - JWT-protected endpoints: `POST /api/matches/:id/predictions` and `GET /api/matches/:id/predictions/me`.
  - Frontend: `AuthContext` + `AuthModal` (Sign In / Sign Up), `PredictionPanel` (all 5 states: **Open**, **Submitted**, **Locked**, **Completed**, **Not logged in**), and `MyPredictionsCard` history table with automatic refresh on over completion/transition.
- **Leaderboard (Backend + UI)**:
  - Public `GET /api/matches/:id/leaderboard` aggregates strictly `status: "scored"` predictions (pending excluded, 0-point scored users included), exposes `User.name` only (no email/password), and assigns standard competition ranks (`1, 1, 3, 4`) for ties on `totalPoints`.
  - Responsive `LeaderboardCard` highlights the logged-in user and auto-refreshes when overs complete.
- **Moderated & Rate-Limited Fan Chat (Backend + Realtime + UI)**:
  - `Chat` model with match/user indexes.
  - Rolling sliding-window server-side rate limiter ([server/src/utils/chatRateLimiter.js](server/src/utils/chatRateLimiter.js)): **5 messages per user per rolling 10-second window** (`429` + `Retry-After`).
  - HTML/control-char sanitization and two-layer moderation ([server/src/services/moderationService.js](server/src/services/moderationService.js)) run **strictly before** saving or broadcasting:
    - **Layer 1 (local pre-filter)**: catches spam, known blocked terms (`DEFAULT_BLOCKED_TERMS` + `CHAT_BLOCKED_TERMS`), and leetspeak/obfuscation immediately (`422`) without calling Gemini.
    - **Layer 2 (Gemini AI semantic moderation)**: uses structured JSON output (`{ allowed, category, reason, confidence }`) via `geminiService.generateText` and `AI_MODERATION_TIMEOUT_MS` (`6000ms` default) to block subtle harassment, threats, hate speech, sexual content, and abuse while allowing legitimate cricket criticism.
    - **Fail-safe**: timeouts, quota errors, or malformed AI responses return **`503`** — unchecked messages are never saved or broadcast.
  - Accepted messages are saved and broadcast as `chat:message` to `match:<matchId>`.
  - `POST /api/matches/:id/chat` accepts `{ text }` primarily with `{ message }` fallback.
  - Responsive `FanChatCard` deduplicates sender POST + room broadcast by `_id` and displays loading, unauthenticated, disconnected/reconnecting, empty, moderation (`422`), rate-limit (`429`), and error states.
- **Official Gemini SDK Wrapper (`@google/genai`)**:
  - Installed `@google/genai` (`^3.12.0`) in `server/`.
  - Reusable wrapper [server/src/services/geminiService.js](server/src/services/geminiService.js) lazily initializes `GoogleGenAI` from `GEMINI_API_KEY` and `GEMINI_MODEL` (default `gemini-3.5-flash-lite`), redacts secrets from errors, and maps missing/invalid keys (`503`), HTTP `429`/quota (`503`), model-not-found (`502`), timeouts (`504`), network errors (`502`), and empty/invalid responses (`502`).
  - Verified standalone with `npm run test:gemini` before feature integration. All API keys remain strictly backend-only (`server/.env` gitignored; `0` client references).
- **AI-Generated Live Commentary (Gemini + Groq Fallback + Durable Queue)**:
  - **Provider layer** (`server/src/services/ai/`): Gemini primary (`@google/genai`, `gemini-3.5-flash-lite`) with automatic **Groq fallback** (`openai/gpt-oss-20b`, zero-dep OpenAI-compatible `fetch`) on `429`/`503`/timeout/network/invalid-key errors, configured via `COMMENTARY_PROVIDERS=gemini,groq` with per-provider circuit breakers and exponential cooldowns (`Retry-After` respected).
  - **Durable MongoDB queue** (`CommentaryJob` model + [commentaryQueueWorker.js](server/src/services/commentaryQueueWorker.js)): every persisted ball enqueues one durable job (unique index `uniq_commentary_ball_id` on `ballId`) with a frozen single-ball snapshot. Never drops jobs on API errors or restarts — atomic `findOneAndUpdate` claiming recovers expired `processing` leases (`30s`), paces calls via `COMMENTARY_MAX_RPM` (`12` default), retries with exponential backoff, and keeps exhausted jobs recoverable as `status: "failed"` (`requeueFailedJobs()`).
  - **Exactly-once & non-blocking**: updates `Ball` strictly by `_id` (`commentarySource: { $ne: "ai" }`) and emits `ball:commentary` only when `modifiedCount === 1` — eliminates duplicate broadcasts and cross-cycle overwrites on `demo` resets. `broadcastBall` (`type: "ball"`) fires immediately before enqueueing.
  - Strictly grounded single-ball facts + hallucination validator; preserves pre-transition teams on the 10th wicket.
- **Ask the Match AI Q&A (`POST /api/matches/:id/ask`)**:
  - [server/src/services/askMatchService.js](server/src/services/askMatchService.js) validates & sanitizes `question` (`1..300` chars), retrieves authoritative MongoDB match/ball statistics first, and instructs Gemini to answer strictly from supplied facts.
  - Protected by lightweight in-memory per-IP rate limiting (**10 requests / 60s**, `429` + `Retry-After`, configurable via `ASK_RATE_LIMIT_MAX` / `ASK_RATE_LIMIT_WINDOW_MS`, `trust proxy` enabled) executed strictly before calling MongoDB/Gemini.
  - Dynamic team-name resolution from `match.teams.teamA`/`teamB` plus generic references (`the batting team`, `the bowling team`, `batting side`, `bowling side`, `the team`, etc.) — no hardcoded team names.
  - Parses explicit (`"over N"`, `"Nth over"`) and relative (`"last completed over"`, `"previous over"`, `"last over"`) overs using authoritative `Ball`-derived `legalBalls`, fetches full persisted deliveries for that over (never truncated by `recentDeliveries` limit 6), handles innings transitions (`fromPreviousInnings: true`), and refuses empty matches, unbowled overs, first-over relative queries, unknown teams, and unsupported categories (bowler stats, individual batter scores, venue, weather, toss, umpires, history) **without calling Gemini**.
  - Responsive `AskMatchCard` with quick-suggestion chips, double-submit guard, recent Q&A history (up to 5), and loading/answer/error states.
- **Bonus — Voice-Enabled Ask the Match (`client/`)**:
  - Unified ChatGPT-style input composer inside `AskMatchCard`: single auto-resizing `<textarea>` (`placeholder="Ask anything about this match..."`, `Enter` submits, `Shift + Enter` inserts a newline) with **microphone** and **send** buttons inside the composer.
  - Speech-to-Text via Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`) in [client/src/services/speech.ts](client/src/services/speech.ts) populates the same editable `question` state (**never auto-submits**), reuses the exact same `POST /api/matches/:id/ask` endpoint (zero backend changes, zero new dependencies), and handles permission denial, missing mic, errors, and unsupported browsers gracefully.
  - Optional manual Text-to-Speech **Listen / Stop** button per AI response via `window.speechSynthesis` (cancels prior playback when switching responses, cleans up on unmount).
  - *Production note*: Web Speech API requires **HTTPS** (or `localhost`) and user microphone permission; Firefox desktop lacks default `SpeechRecognition` support and falls back to text input.
- **M7 Product Quality & Accessibility (`client/`)**:
  - `AuthModal` supports `Escape` close (blocked while submitting), `Tab`/`Shift+Tab` focus trapping, initial input focus, focus restoration to the triggering button, `aria-describedby`, `role="alert"` errors linked to inputs, and small-screen scrolling.
  - Polite ARIA live regions (`role="status" aria-live="polite" aria-atomic="true"`) on `ScoreboardCard`, `ConnectionBadge`, `BallFeed` (latest delivery only), `FanChatCard` (newest message only), `PredictionPanel`, and `AskMatchCard`; `role="alert"` on errors; `aria-busy="true"` on loading skeletons.
  - Dynamic ball-pill & badge `aria-label`s via [client/src/services/ballLabels.ts](client/src/services/ballLabels.ts) (defensive against missing/unexpected fields), with decorative symbols hidden (`aria-hidden="true"`).
  - Semantic landmarks (`<header>`, `<nav>`, `<main>`, `<footer>`), clean heading hierarchy (`1` `<h1>`, `6` `<h2>`), and global `:focus-visible` outlines.
  - Verified in **Google Chrome** and **Microsoft Edge** (headless CDP) across all 6 viewports (`320×568` through `1920×1080`) with **0 horizontal overflow**.

### Remaining / Day 4 Pre-Deploy Checklist
- Deploy backend (**Render**) and frontend (**Vercel** HTTPS), configure env vars, verify the live URL in an **incognito window**, and run the 50-client test against the live public URL.
- Ensure the latest branch (`phase2-critical-fixes`) is merged into `main` so the default branch reflects all completed work.
- Optional: test on **Firefox** (not installed in current environment), real physical microphone capture, and manual NVDA/JAWS/VoiceOver screen-reader audio playback.
- Optional: add Groq fallback to **Ask the Match** and **Fan Chat moderation**, admin simulation control panel in `client/`, and Redis adapter/rate-limiter/circuit-breaker for multi-instance scaling.
- Note: on free tiers, continuous `24 balls/min` simulation outpaces `COMMENTARY_MAX_RPM=12` (backlog grows predictably without dropping jobs until quota/tier headroom increases or demo pauses when idle).

---

## Project Structure

```text
krikbuzz-live/
├── client/
│   ├── scripts/
│   │   ├── testBallLabels.mjs
│   │   └── testSpeech.mjs
│   ├── src/
│   │   ├── app/
│   │   │   ├── matches/demo/page.tsx
│   │   │   ├── globals.css
│   │   │   ├── layout.tsx
│   │   │   └── page.tsx
│   │   ├── components/
│   │   │   ├── AskMatchCard.tsx
│   │   │   ├── AuthContext.tsx
│   │   │   ├── AuthModal.tsx
│   │   │   ├── BallFeed.tsx
│   │   │   ├── ConnectionBadge.tsx
│   │   │   ├── FanChatCard.tsx
│   │   │   ├── LeaderboardCard.tsx
│   │   │   ├── LiveMatchView.tsx
│   │   │   ├── MyPredictionsCard.tsx
│   │   │   ├── PredictionPanel.tsx
│   │   │   └── ScoreboardCard.tsx
│   │   └── services/
│   │       ├── authApi.ts
│   │       ├── ballLabels.ts
│   │       ├── matchApi.ts
│   │       ├── matchSocket.ts
│   │       ├── replayBuffer.ts
│   │       ├── speech.ts
│   │       └── types.ts
│   ├── eslint.config.mjs
│   ├── next.config.ts
│   ├── package.json
│   └── tsconfig.json
├── server/
│   ├── src/
│   │   ├── config/
│   │   │   └── db.js
│   │   ├── controllers/
│   │   │   ├── askController.js
│   │   │   ├── authController.js
│   │   │   ├── chatController.js
│   │   │   ├── health.controller.js
│   │   │   ├── matchController.js
│   │   │   └── predictionController.js
│   │   ├── middleware/
│   │   │   └── authMiddleware.js
│   │   ├── models/
│   │   │   ├── Ball.js
│   │   │   ├── Chat.js
│   │   │   ├── CommentaryJob.js
│   │   │   ├── Match.js
│   │   │   ├── Prediction.js
│   │   │   └── User.js
│   │   ├── realtime/
│   │   │   ├── replayBuffer.js
│   │   │   └── socketServer.js
│   │   ├── routes/
│   │   │   ├── authRoutes.js
│   │   │   ├── health.routes.js
│   │   │   └── matchRoutes.js
│   │   ├── scripts/
│   │   │   ├── loadTestSocket.js
│   │   │   ├── seedAdmin.js
│   │   │   ├── testAskMatch.js
│   │   │   ├── testChat.js
│   │   │   ├── testCommentary.js
│   │   │   ├── testCommentaryQueue.js
│   │   │   ├── testGemini.js
│   │   │   ├── testLeaderboard.js
│   │   │   ├── testPredictions.js
│   │   │   ├── testProviders.js
│   │   │   └── testReplay.js
│   │   ├── services/
│   │   │   ├── ai/
│   │   │   │   ├── providers/
│   │   │   │   │   ├── geminiProvider.js
│   │   │   │   │   └── groqProvider.js
│   │   │   │   └── commentaryProviderRouter.js
│   │   │   ├── aiCommentaryService.js
│   │   │   ├── askMatchService.js
│   │   │   ├── chatService.js
│   │   │   ├── commentaryQueueWorker.js
│   │   │   ├── geminiService.js
│   │   │   ├── matchService.js
│   │   │   ├── moderationService.js
│   │   │   ├── predictionService.js
│   │   │   └── scoreboardService.js
│   │   ├── simulator/
│   │   │   ├── ballGenerator.js
│   │   │   └── demoSimulator.js
│   │   ├── utils/
│   │   │   ├── chatRateLimiter.js
│   │   │   └── cors.js
│   │   ├── app.js
│   │   └── server.js
│   ├── .env                 # gitignored (create locally)
│   ├── .env.example         # template (no secrets)
│   ├── .gitignore
│   └── package.json
├── ARCHITECTURE.md          # System diagram, data model, flows & trade-offs
├── PROJECT_CONTEXT.md       # Detailed architecture, QA & verification log
└── README.md
```

---

## Setup & Running Locally

### 1. Configure Environment Variables

Create `server/.env` (never commit this file — ignored by `server/.gitignore`):

```env
PORT=5000
MONGO_URI=your_mongodb_connection_string
CLIENT_URL=http://localhost:3000
NODE_ENV=development
JWT_SECRET=your_strong_random_secret
JWT_EXPIRES_IN=7d

# Required only for running npm run seed:admin
ADMIN_NAME=Admin
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=your_strong_admin_password

# Google Gemini AI (primary provider — backend-only, never expose to client/)
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-3.5-flash-lite
AI_COMMENTARY_TIMEOUT_MS=10000
AI_MODERATION_TIMEOUT_MS=6000

# Groq AI (fallback provider for commentary — OpenAI-compatible, backend-only)
GROQ_API_KEY=your_groq_api_key
GROQ_MODEL=openai/gpt-oss-20b

# Commentary Provider Routing & Rate Control
COMMENTARY_PROVIDERS=gemini,groq
COMMENTARY_MAX_RPM=12
```

*(See [server/.env.example](server/.env.example) and [client/.env.example](client/.env.example). Optional env overrides: `SIMULATOR_INTERVAL_MS` capped at `3000`ms, `AI_TIMEOUT_MS`, `AI_ASK_TIMEOUT_MS`, `ASK_RATE_LIMIT_MAX`, `ASK_RATE_LIMIT_WINDOW_MS`, and comma-separated `CHAT_BLOCKED_TERMS`. `CLIENT_URL` supports comma-separated origins for both Express REST and Socket.IO.)*

**Frontend (`client/.env.local` for local overrides, or Vercel project env vars in production):**

```env
# Base URL of the Express backend (no trailing slash, no /api suffix)
NEXT_PUBLIC_API_URL=http://localhost:5000

# Optional: Socket.IO backend origin (no /ws suffix; defaults to NEXT_PUBLIC_API_URL)
NEXT_PUBLIC_WS_URL=http://localhost:5000
```

### 2. Run the Backend (`server/`)

```bash
cd server
npm install
npm run seed:admin   # optional: creates admin account if not present
npm run dev          # development (nodemon src/server.js)
# or: npm start      # production (node src/server.js)
```

Server binds `0.0.0.0:5000` with Socket.IO at path `/ws`. On startup it requires `MONGO_URI` and connects to MongoDB (failing fast with exit code `1` if missing or unreachable), ensures the `demo` match exists, recovers any pending completed over predictions, starts the live demo simulator, and starts the durable commentary queue worker.

### 3. Run the Frontend (`client/`)

```bash
cd client
npm install
npm run dev
```

Open `http://localhost:3000` or `http://localhost:3000/matches/demo`.

### Test Logins & Role Setup

No credentials or passwords are hardcoded or committed to this repository:

- **Fan account (self-service):** Use the **Sign In / Sign Up** modal on the live match page (or `POST /api/auth/signup` with `{ "name", "email", "password" }`). Public signup always assigns `role: "fan"`, even if `"role": "admin"` is sent in the request body.
- **Admin account (for `POST /api/matches/:id/simulate`):** Configure `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` in `server/.env` (or your host's environment) and run `npm run seed:admin` inside `server/`. The script is idempotent and never exposes public admin registration.
- **Local / evaluator testing:** Log in with any seeded admin credentials or register a fresh fan account via `POST /api/auth/signup` — for live grading, provide reviewer credentials privately or via submission notes rather than committing secrets to Git.

---

## API & Realtime Reference

### REST Endpoints

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/health` | Public | Returns `200` `{"status":"ok"}` |
| `POST` | `/api/auth/signup` | Public | Creates a `fan` account (`201` / `400` / `409`) |
| `POST` | `/api/auth/login` | Public | Returns `200` `{ token, user: { name, email, role } }` (`400` / `401`) |
| `GET` | `/api/matches` | Public | Returns `{ matches: [...] }` with scores derived from `Ball` records |
| `GET` | `/api/matches/:id/balls?since=:seq` | Public | Replays stored balls with `seq > since` ascending (`{ balls: [...] }`; optional `&innings=1\|2`) |
| `POST` | `/api/matches/:id/simulate` | Bearer JWT + `admin` | Triggers next delivery (`201` `{ message, ball, score, match, transitioned }`) |
| `POST` | `/api/matches/:id/predictions` | Bearer JWT | Submits over prediction (`bucket`: `0-5`/`6-10`/`11+`, 0-indexed `over`; `201` / `400` / `401` / `404` / `409`) |
| `GET` | `/api/matches/:id/predictions/me` | Bearer JWT | Returns caller's predictions for the match (`{ matchId, matchTitle, predictions }`) |
| `GET` | `/api/matches/:id/leaderboard` | Public | Ranked totals from scored predictions (`rank`, `username`, `totalPoints`, `correctPredictions`, `scoredPredictions`) |
| `GET` | `/api/matches/:id/chat?limit=:n` | Bearer JWT | Chronological chat history (`limit` 1–100, default `50`) |
| `POST` | `/api/matches/:id/chat` | Bearer JWT | Body `{ text }` (or `{ message }`); sanitizes, rate-limits (`429`), runs local + Gemini AI moderation (`422` blocked / `503` unavailable), saves & broadcasts (`201`) |
| `POST` | `/api/matches/:id/ask` | Public (10/60s IP limit) | Grounded Q&A from MongoDB facts + Gemini (`{ question }` → `{ answer }`; `429` + `Retry-After`) |

### Socket.IO Events (`path: "/ws"`)

- **Connect query params**: `matchId` (required, e.g. `demo`), `since` (optional non-negative integer), `innings` (optional `1`/`2`).
- **Room**: `match:<matchId>` (e.g., `match:demo`).
- **Server → Client**:
  - `ball` — live delivery (`type: "ball"`) + updated scoreboard snapshot + timestamps (`generatedAt`, `persistedAt`, `broadcastAt`).
  - `ball:replay` — missed deliveries when `since` is supplied (`{ matchId, since, innings, balls, count, lastSeq, replayComplete: true }`).
  - `ball:replay:complete` — explicit replay-complete signal.
  - `ball:replay:error` — emitted if a replay DB query fails.
  - `chat:message` — accepted & persisted fan chat message (`{ _id, matchId, userId, username, role, message, createdAt }`).
  - `ball:commentary` — asynchronous AI commentary (`{ matchId, innings, seq, over, ball, commentary, source: "ai", generatedAt }`).
- **Client → Server**:
  - `ball:ack` — non-blocking delivery acknowledgement (`{ matchId, innings, seq, receivedAt }`) for server latency telemetry.

---

## Verification & Test Commands

```bash
# Backend
cd server
npm run test:providers     # Gemini/Groq adapters, 429/503 fallback & cooldown circuit breaker
npm run test:queue         # CommentaryJob unique index, retries, lease recovery, single-commit broadcast
npm run test:predictions   # unique index, locking, wides/no-balls, scoring matrix, idempotency
npm run test:leaderboard   # ranking, tie handling, privacy, pending exclusion
npm run test:chat          # auth, {text}/{message}, 5/10s limit, local+Gemini AI moderation (422/503), isolation
npm run test:gemini        # @google/genai config, redaction, error classification, live check
npm run test:commentary    # grounding validator, non-blocking async AI, outage safety
npm run test:ask           # validation, refusals, MongoDB facts, 10/60s per-IP limit, live Gemini check
npm run test:replay        # sequence replay, race buffering & cricket scoring validation
npm run test:ws            # 50 simultaneous Socket.IO clients load, latency & type="ball" contract test

# Frontend
cd ../client
npm run test:a11y          # dynamic ball-pill aria-label & announcement unit tests
npm run test:speech        # speech recognition/synthesis helper unit tests
npx tsc --noEmit
npm run lint
npm run build
```

*(Stop any running server on port `5000` before running `npm run test:ws` so two simulators do not write to `demo` simultaneously.)*

### Latest Verified Results (against live MongoDB Atlas, Gemini & Groq)
- **AI Providers (`npm run test:providers`)**: **8/8 passed** (live Groq `openai/gpt-oss-20b` verified HTTP `200`, `576ms`; cooldowns & fallback verified).
- **Durable Commentary Queue (`npm run test:queue`)**: **9/9 passed** (unique `uniq_commentary_ball_id` index, dedup, `429`/`503` Groq fallback, backoff + `Retry-After`, stale-lease recovery, single-commit broadcast, `demo` reset `ballId` guard).
- **Queue Backlog & Recovery Stress (`testQueueStress.js`)**: **passed** (`12/12` drained after outage, `gemini: 6 / groq: 6`, `0` duplicates, Ask & Moderation isolated).
- **Predictions (`npm run test:predictions`)**: **10/10 passed** (unique index `uniq_user_match_innings_over` confirmed in Atlas).
- **Leaderboard (`npm run test:leaderboard`)**: **5/5 passed** (competition ties `1, 1, 3, 4`, pending excluded, 0-point scored user included, no email/password leaked).
- **Fan Chat + Gemini AI Moderation (`npm run test:chat`)**: **9/9 passed** (local pre-filter skips Gemini on obvious abuse; structured JSON validation; 5/5 abuse categories blocked `422` with `DB=0`/`emits=0`; 5/5 AI failure scenarios fail safely `503`; `{ text }` & `{ message }` contracts; 5/10s rolling limit `429`; room isolation; live Gemini check: cricket criticism → `allowed=true, source=ai`, keyword-free threat → `allowed=false, category=threat, source=ai`).
- **Gemini SDK (`npm run test:gemini`)**: **4/4 passed** (live `gemini-3.5-flash-lite` HTTP `200`, `807ms`; invalid key `503` redacted, missing key `503`).
- **AI Commentary (`npm run test:commentary`)**: **6/6 passed** (non-blocking simulator returned in `216–740ms` while slow AI took `700ms`; outage safety; innings-transition team preservation).
- **Ask the Match (`npm run test:ask` + targeted bugfix suite)**: **6/6 passed** (incl. `10/60s` per-IP rate limit) + **8/8 bugfix checks passed** + live Gemini HTTP `200`.
- **50-Client Socket.IO Load & Latency (`npm run test:ws`)**: **8/8 passed** — `50/50` clients connected in `73–92ms`, `250/250` deliveries received (`type="ball"` & int `seq` valid, `0` missing/duplicates/out-of-order), `broadcast → client` localhost latency `min=1–3ms`, `avg=3.21–7.08ms`, `max=6–12ms` (`250/250` within `1000ms`), manual simulate `50/50` (`max=6–11ms`).
- **Replay (`npm run test:replay`)**: **7/7 passed** (3/3 consecutive clean runs after removing fixed `400ms` wait).
- **Multi-origin Express CORS (`testCors.js`)**: **3/3 passed**.
- **Frontend, M7 Accessibility & Bonus Voice Ask (`client/`)**:
  - `npm run test:a11y`: **10/10 passed**
  - `npm run test:speech`: **3/3 passed**
  - `npx tsc --noEmit`: **passed** (`0` errors)
  - `npm run lint`: **passed** (`0` errors/warnings)
  - `npm run build` (Next.js `16.5.3` Turbopack): **passed** (`/`, `/_not-found`, `/matches/demo` prerendered)
  - **Cross-browser & Responsive (headless CDP)**: **Google Chrome PASS**, **Microsoft Edge PASS** — landmarks, polite ARIA live regions, dynamic ball-pill `aria-label`s, `AuthModal` focus/Tab/`Shift+Tab`/`Escape`/focus-restoration, and **0 horizontal overflow across all 6 viewports** (`320×568`, `375×812`, `430×932`, `768×1024`, `1366×768`, `1920×1080`). Firefox not installed.
  - **Voice-Enabled Ask the Match E2E (headless CDP w/ mock SpeechRecognition/SpeechSynthesis + live backend/Gemini)**: **Google Chrome PASS**, **Microsoft Edge PASS** — unified composer, mic start/stop & listening banner, transcript inserted without auto-submit, manual edit + real Gemini answers (voice+Send & `Enter`), `Shift+Enter` newline, permission-denied error, TTS play/switch-cancel/stop, `320×568` no overflow, and unsupported-browser text fallback. *(Real physical mic capture not tested in headless mode.)*

See [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) for detailed architecture notes, payload contracts, Day 3 QA report, known limitations, and full verification logs.

---

## AI Usage Log

### Runtime AI Features in the Application

| Feature | Provider & Model | Guardrails & Failure Behavior |
| --- | --- | --- |
| **Ball-by-Ball Commentary** | Primary: Google Gemini (`gemini-3.5-flash-lite` via `@google/genai`) · Fallback: Groq (`openai/gpt-oss-20b`, OpenAI-compatible HTTP) | Durable `CommentaryJob` MongoDB queue, single-ball frozen snapshot, contradiction validator, non-blocking async emission after ball broadcast, circuit breakers + `Retry-After` cooldowns, committed once by `Ball._id` |
| **Fan Chat Moderation** | Layer 1: local spam/keyword/leetspeak filter · Layer 2: Google Gemini (`gemini-3.5-flash-lite`) structured JSON output | Runs before saving or broadcasting; `422` for blocked content; fail-closed `503` on provider timeout, quota exhaustion, or malformed JSON |
| **Ask the Match Q&A** | Google Gemini (`gemini-3.5-flash-lite`) | Facts computed from MongoDB `Ball`/`Match` records first; refuses empty/unknown/unsupported questions without calling Gemini; `10/60s` per-IP rate limit (`429`) |
| **Voice Ask (Bonus)** | Browser Web Speech API (`SpeechRecognition` / `SpeechSynthesis`) | Client-side only; transcript populates editable input and never auto-submits; graceful text fallback when unsupported |

### AI-Assisted Development Log

AI coding assistance (Antigravity) was used iteratively across Days 1–4 for scaffolding, implementation reviews, debugging, test authoring, and documentation, with all claims verified against real test runs in this repository:

- **Day 1 (2026-12-23):** Project scaffold, Express/Mongoose setup, Auth/RBAC (`User`, bcrypt, JWT, `seed:admin`), `Match`/`Ball` models + compound unique index, continuous demo simulator, FIFO mutex fixing `409` on concurrent manual simulation, REST APIs.
- **Day 2 (2026-12-23):** Socket.IO `/ws` realtime engine, persist-before-broadcast, `50`-client load & latency harness, sequence-based reconnect replay buffering, mobile-first Next.js live scoreboard & ball feed.
- **Day 3 (2026-12-24):** Over predictions & locking/scoring (`10/3/0`), leaderboard rankings & tie handling, rate-limited Fan Chat + two-layer Gemini AI moderation (`422`/`503`), `@google/genai` wrapper, async commentary, Ask the Match dynamic-team & previous-over bugfixes, M7 accessibility & headless Chrome/Edge verification, Bonus Voice Ask the Match.
- **Day 4 (2026-12-25):** Phase 1 audit, Phase 2 fixes (`type: "ball"` WS payload, shared multi-origin CORS helper, deterministic replay test sync, Ask `10/60s` per-IP rate limiter, `AI_COMMENTARY_TIMEOUT_MS=10000`), Gemini + Groq fallback provider router, durable `CommentaryJob` queue & stress testing, Render fail-fast MongoDB startup (`db.js` / `server.js`), `ARCHITECTURE.md`, and `client/.env.example`.

*All runtime secrets (`MONGO_URI`, `JWT_SECRET`, `ADMIN_PASSWORD`, `GEMINI_API_KEY`, `GROQ_API_KEY`) stay strictly in gitignored `server/.env` / hosting env vars and are verified absent from Git history.*
