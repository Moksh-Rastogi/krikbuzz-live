# Krikbuzz Live

Full-stack live cricket scoring and ball-by-ball replay platform built with **Next.js (TypeScript)**, **Node.js / Express / MongoDB (Mongoose)**, and **Socket.IO**.

---

## Progress Summary

### Completed — Day 1 (Backend Foundation & Simulator)
- **Project Scaffold & Modular Architecture**: Set up `client/` (Next.js App Router, TypeScript, Tailwind CSS) and `server/` (Express 5, Mongoose 9, CommonJS) with modular folders.
- **Database & Configuration**:
  - Configured `dotenv` and connected **MongoDB Atlas** via Mongoose ([server/src/config/db.js](server/src/config/db.js)) with an automatic public DNS (`8.8.8.8`, `1.1.1.1`) fallback for local `querySrv` DNS issues.
  - Added health check endpoint `GET /api/health` returning `{"status":"ok"}`.
- **Authentication & Role-Based Access Control (RBAC)**:
  - `User` Mongoose model with `bcryptjs` password hashing (`select: false`, stripped from JSON responses) and `fan` / `admin` roles.
  - Public signup (`POST /api/auth/signup`) validates inputs, prevents duplicate emails (`409`), and always enforces `role: "fan"`.
  - Login (`POST /api/auth/login`) verifies password and issues signed JWTs (`id`, `role`, expiry from env).
  - `protect` and `adminOnly` middleware for Bearer JWT verification and server-side role enforcement.
  - Idempotent admin seed script (`npm run seed:admin`) reading credentials from environment variables (never hardcoded).
- **Match & Ball Models**:
  - `Match` model using string `_id` (demo match ID: `demo`).
  - `Ball` model with strictly increasing `seq`, `innings`, `over`, `ball`, `runs`, `extras`, `extraType`, `isLegal`, `wicket`, and a unique compound index on `{ matchId: 1, innings: 1, seq: 1 }`.
  - Idempotent `initDemoMatch()` initializer invoked on server startup.
- **Always-Live Demo Cricket Simulator**:
  - Weighted delivery generator supporting dots, 1/2/3/4/6 runs, wides, no-balls, and wickets with commentary.
  - Continuous background simulator for `demo` (`2.5s` default interval, ≤ 3s cadence) persisting every delivery with increasing `seq`.
  - Automatically transitions to innings 2 after 10 wickets or overs exhausted, marks the match completed, and resets cleanly for indefinite live play.
  - Aggregation-based scoreboard service deriving runs, wickets, legal balls, overs, run rate, and extras strictly from persisted `Ball` records.
- **Matches & Replay REST APIs**:
  - `GET /api/matches` — returns all matches with scores derived from persisted `Ball` records.
  - `GET /api/matches/:id/balls?since=:seq` — replays stored balls with `seq > since` in ascending order (`{ balls: [...] }`), supporting optional `?innings=1|2`.
  - `POST /api/matches/:id/simulate` — admin-only manual delivery trigger returning `201` with `{ message, ball, score, match, transitioned }`.
- **Concurrency & Hardening**:
  - Per-match FIFO async mutex (`withMatchLock`) so admin manual simulation queues cleanly alongside the live auto-simulator instead of returning `409` (background ticks skip cleanly if busy).
  - Fixed edge cases: malformed JSON → `400`, non-ObjectId JWT → `401`, whitespace-only password → `400`, `?since=` integer overflow → `400`, and safe server error handling.
- **Git Cleanup**: Removed nested `client/.git` repository and converted `client/` from an embedded gitlink (`160000`) into normal tracked files.

### Completed — Day 2 (Realtime Engine, Reconnect Replay & Live Frontend)
- **Socket.IO Realtime Engine (`/ws`)**:
  - Attached Socket.IO to the Express HTTP server (`http.createServer(app)`) at path `/ws` with CORS configured from `CLIENT_URL`.
  - Match-specific rooms (`match:<matchId>`, e.g., `match:demo`) with handshake validation for `matchId`, `since`, and optional `innings` (`1`/`2`).
  - Integrated with `demoSimulator.js` via `setBallBroadcastHandler` so every ball (automatic or manual admin trigger) is persisted in MongoDB **strictly before** a single non-blocking room broadcast.
  - Lightweight `ball` payload (`~544B`) with `generatedAt`, `persistedAt`, and `broadcastAt` timestamps, plus non-blocking `ball:ack` latency telemetry (rolling 100-event window).
  - Performance optimizations: zero DB queries on live broadcast path, `5s` TTL cache + in-flight dedup for `Match.exists`, in-flight dedup for identical replay queries, `perMessageDeflate: false`, and `serveClient: false`.
  - Added reproducible 50-client load test script (`npm run test:ws`).
- **Sequence-Based Reconnect Replay**:
  - Joins the match room before querying MongoDB replay so mid-replay live balls are never lost.
  - Emits `ball:replay` (`{ matchId, since, innings, balls, count, lastSeq, replayComplete: true }`) followed by `ball:replay:complete` (or `ball:replay:error` on DB failure), sorted `{ innings: 1, seq: 1 }`.
  - Reusable `createReplayProcessor` state machine ([server/src/realtime/replayBuffer.js](server/src/realtime/replayBuffer.js) & [client/src/services/replayBuffer.ts](client/src/services/replayBuffer.ts)) buffers live `ball` events during replay, merges & deduplicates by `(innings, seq)`, and processes strictly ascending `seq > lastProcessedSeq`.
  - Added comprehensive replay & cricket validation suite (`npm run test:replay`).
- **Mobile-First Live Match Frontend (`client/`)**:
  - Installed `socket.io-client` and built typed service layer (`types.ts`, `matchApi.ts`, `replayBuffer.ts`, `matchSocket.ts`) using live backend APIs and Socket.IO `/ws` (zero mock data).
  - Built responsive components: `ConnectionBadge`, `ScoreboardCard` (teams, runs/wickets, overs, CRR, extras, seq, target/result, recent balls strip), `BallFeed` (clear styling for wickets, sixes, fours, extras, and ordinary balls), and `LiveMatchView` (loading, live, disconnected, reconnecting, empty history, error/retry states, manual Disconnect/Reconnect toggle, and indefinite demo cycle reset handling).
  - Exposed on both `/` ([client/src/app/page.tsx](client/src/app/page.tsx)) and `/matches/demo` ([client/src/app/matches/demo/page.tsx](client/src/app/matches/demo/page.tsx)).

### Remaining / Upcoming
- Visual browser verification (two-tab UI rendering, Disconnect/Reconnect clicks, `375×812` mobile viewport)
- Frontend authentication UI (signup/login) and admin simulation control panel
- Production `next build` with internet access (for `next/font/google`)
- Optional future scaling: Redis Socket.IO adapter + distributed locking for multi-instance deployment

---

## Project Structure

```text
krikbuzz-live/
├── client/
│   ├── src/
│   │   ├── app/
│   │   │   ├── matches/demo/page.tsx
│   │   │   ├── globals.css
│   │   │   ├── layout.tsx
│   │   │   └── page.tsx
│   │   ├── components/
│   │   │   ├── BallFeed.tsx
│   │   │   ├── ConnectionBadge.tsx
│   │   │   ├── LiveMatchView.tsx
│   │   │   └── ScoreboardCard.tsx
│   │   └── services/
│   │       ├── matchApi.ts
│   │       ├── matchSocket.ts
│   │       ├── replayBuffer.ts
│   │       └── types.ts
│   ├── next.config.ts
│   ├── package.json
│   └── tsconfig.json
├── server/
│   ├── src/
│   │   ├── config/
│   │   │   └── db.js
│   │   ├── controllers/
│   │   │   ├── authController.js
│   │   │   ├── health.controller.js
│   │   │   └── matchController.js
│   │   ├── middleware/
│   │   │   └── authMiddleware.js
│   │   ├── models/
│   │   │   ├── Ball.js
│   │   │   ├── Match.js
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
│   │   │   └── testReplay.js
│   │   ├── services/
│   │   │   ├── matchService.js
│   │   │   └── scoreboardService.js
│   │   ├── simulator/
│   │   │   ├── ballGenerator.js
│   │   │   └── demoSimulator.js
│   │   ├── utils/
│   │   ├── app.js
│   │   └── server.js
│   ├── .env                 # gitignored (create locally)
│   ├── .gitignore
│   └── package.json
├── PROJECT_CONTEXT.md       # Detailed architecture & verification log
└── README.md
```

---

## Setup & Running Locally

### 1. Configure Environment Variables

Create `server/.env` (never commit this file):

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
```

*(Optional: `SIMULATOR_INTERVAL_MS` to customize the demo simulator interval, capped at `3000`ms. Frontend defaults to `http://localhost:5000`, override with `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_WS_URL` in `client/.env.local` if needed.)*

### 2. Run the Backend (`server/`)

```bash
cd server
npm install
npm run seed:admin   # optional: creates admin account if not present
npm run dev          # development (nodemon src/server.js)
# or: npm start      # production (node src/server.js)
```

Server runs on `http://localhost:5000` with Socket.IO at path `/ws`. On startup it connects to MongoDB, ensures the `demo` match exists, and starts the live demo simulator.

### 3. Run the Frontend (`client/`)

```bash
cd client
npm install
npm run dev
```

Open `http://localhost:3000` or `http://localhost:3000/matches/demo`.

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
| `POST` | `/api/matches/:id/simulate` | Bearer JWT + `admin` | Triggers next delivery and returns `201` `{ message, ball, score, match, transitioned }` |

### Socket.IO Events (`path: "/ws"`)

- **Connect query params**: `matchId` (required, e.g. `demo`), `since` (optional non-negative integer), `innings` (optional `1`/`2`).
- **Room**: `match:<matchId>` (e.g., `match:demo`).
- **Server → Client**:
  - `ball` — lightweight live delivery + updated scoreboard snapshot + timestamps (`generatedAt`, `persistedAt`, `broadcastAt`).
  - `ball:replay` — missed deliveries when `since` is supplied (`{ matchId, since, innings, balls, count, lastSeq, replayComplete: true }`).
  - `ball:replay:complete` — explicit replay-complete signal.
  - `ball:replay:error` — emitted if a replay DB query fails.
- **Client → Server**:
  - `ball:ack` — non-blocking delivery acknowledgement (`{ matchId, innings, seq, receivedAt }`) for server latency telemetry.

---

## Verification & Load Testing

```bash
cd server
npm run test:replay   # sequence replay, race buffering & cricket scoring validation
npm run test:ws       # 50 simultaneous Socket.IO clients load & latency test
```

*(Stop any running server on port `5000` before running `npm run test:ws` so two simulators do not write to `demo` simultaneously.)*

### Latest Results (against live MongoDB Atlas)
- **Authentication & RBAC**: **14/14 passed**
- **`Match` & `Ball` models, unique index & idempotency**: **11/11 passed**
- **Demo simulator**: **7/7 passed**
- **Matches & replay REST APIs**: **15/15 passed**
- **Full backend audit (post-fixes)**: **12/12 passed**
- **Auto + manual simulation concurrency**: **4/4 passed**
- **Sequence-based reconnect replay & cricket validation (`npm run test:replay`)**: **7/7 passed** (`18` deliveries w/ `3` wides & `2` no-balls → `13` legal balls, `33/1` in `2.1` ov, `RR = 15.23`)
- **50-client Socket.IO load & latency (`npm run test:ws`)**: **8/8 passed**
  - `50/50` clients connected in `218ms`
  - `250/250` deliveries received (`0` missing, `0` duplicates, `0` out-of-order, payload `544B`)
  - `broadcast → client` latency (localhost): `min=2ms`, `avg=5.47ms`, `p95=8ms`, `max=10ms` (**`250/250` within `1000ms`**)
  - Manual admin `POST /simulate` broadcast reached `50/50` clients (`max=11ms`)
- **Frontend (`client/`)**: `tsc --noEmit` passed (`0` errors), `eslint` passed (`0` errors/warnings), `/` and `/matches/demo` verified returning HTTP `200` SSR HTML, live CORS + two-client sync + disconnect/reconnect recovery verified (`replayed=[67, 68]`, contiguous `1..68`).

See [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) for detailed architecture notes, payload schemas, known limitations, and full verification logs.
