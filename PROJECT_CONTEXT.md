# Krikbuzz Live — Project Context

## Overview

Initial full-stack foundation for `krikbuzz-live`, consisting of a Next.js (TypeScript) frontend in `client/` and a modular Node.js/Express/Mongoose backend in `server/`.

## Project Structure

```text
krikbuzz-live/
├── client/
│   ├── scripts/
│   │   ├── testBallLabels.mjs
│   │   └── testSpeech.mjs
│   ├── src/
│   │   ├── app/
│   │   │   ├── matches/
│   │   │   │   └── demo/
│   │   │   │       └── page.tsx
│   │   │   ├── favicon.ico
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
│   ├── .env
│   ├── .env.example
│   ├── .gitignore
│   └── package.json
├── PROJECT_CONTEXT.md
└── README.md
```

## Tech Stack (verified installed versions)

- **Client**: Next.js `16.5.3` (Turbopack, App Router), React `19.3.1`, TypeScript `^5`, Tailwind CSS `4.3.3` (`@tailwindcss/turbopack`), `socket.io-client`, ESLint `^10`
- **Server**: Node.js `v24.16.0` (CommonJS), Express `5.3.0`, Mongoose `9.13.6`, `@google/genai` `^3.12.0`, `socket.io`, `socket.io-client` (dev), `dotenv` `18.0.10`, `cors` `2.8.6`, `cookie-parser` `^1.4.7`, `bcryptjs` `^3.0.3`, `jsonwebtoken` `^9.0.3`, `nodemon` `^3.1.14`

## Implementation Status

### Completed

- **Client (`client/`)** — Implemented the mobile-first live match page for `demo` (no mock data; reads strictly from backend APIs and Socket.IO):
  - Installed `socket.io-client` in `client/`.
  - **Services (`client/src/services/`)**:
    - `types.ts`: Strict TypeScript interfaces matching backend REST & Socket.IO contracts.
    - `matchApi.ts`: Fetches `GET /api/matches` and `GET /api/matches/:id/balls?since=:seq&innings=:inn` (configurable via `NEXT_PUBLIC_API_URL`, defaults to `http://localhost:5000`).
    - `replayBuffer.ts`: TypeScript port of the sequence-based live+replay coordinator (buffers live `ball` events during replay, merges and deduplicates by `(innings, seq)`, processes strictly ascending `seq > lastSeq`).
    - `matchSocket.ts`: Socket.IO client wrapper (`path: "/ws"`, `query: { matchId, since, innings }`, refreshes `since` cursor before every reconnect attempt, emits non-blocking `ball:ack` latency telemetry, handles `ball:replay`, `ball:replay:complete`, and `ball:replay:error`).
  - **Components (`client/src/components/`)**:
    - `ConnectionBadge.tsx`: Crisp status badge for `Connecting`, `Live`, `Reconnecting`, `Disconnected`, and `Error`.
    - `ScoreboardCard.tsx`: Mobile-first scoreboard displaying team names, match format/status, runs/wickets, overs, CRR, extras, seq, target/result context, 1st innings summary, and color-coded recent balls strip (last 12).
    - `BallFeed.tsx`: Ball-by-ball commentary list with clear visual distinction for wickets (`W`), sixes (`6`), fours (`4`), extras (`WD`/`NB`), and ordinary deliveries, plus empty state.
    - `LeaderboardCard.tsx`: Mobile-first responsive leaderboard table (`Rank`, `Player`, `Correct`, `Points`) backed by `GET /api/matches/:id/leaderboard`, highlights currently logged-in user (`You` badge + emerald row), includes loading skeleton, empty state, error/retry state, and manual Refresh button.
    - `AuthContext.tsx` & `AuthModal.tsx`: Client auth context backed by `localStorage` (`token` + `user`, synced via `useSyncExternalStore` and custom event) with Sign In / Sign Up modal calling `POST /api/auth/login` and `POST /api/auth/signup` (`services/authApi.ts`).
    - `PredictionPanel.tsx`: Fan over-prediction UI with all 5 states — **Open** (bucket selector `0–5`/`6–10`/`11+` + Submit button enabled only when selected), **Submitted** (locked pick + confirmation banner), **Locked** (*"Predictions are closed for this over"*, shows existing pick if any), **Completed** (actual runs, pick, `Correct`/`Adjacent`/`Incorrect` badge, `+10`/`+3`/`+0` pts), and **Not logged in** (login prompt). Automatically derives open/locked status from live `Ball` records (including wide/no-ball starts) and lets users switch between recent/current/next over.
    - `MyPredictionsCard.tsx`: Displays user's real prediction history (`GET /api/matches/:id/predictions/me`) with match name, innings/over, pick, actual runs (`—` when pending), points (`—` when pending), and status badge (`Pending`/`Correct`/`Adjacent`/`Incorrect`), plus unauthenticated, loading, empty, and error/retry states.
    - `FanChatCard.tsx`: Responsive live fan chat UI backed by `GET /api/matches/:id/chat`, `POST /api/matches/:id/chat`, and Socket.IO `chat:message` events on the existing `/ws` connection. Deduplicates by `_id` so sender POST + room broadcast never double-render; includes loading, unauthenticated login prompt, disconnected/reconnecting banner, empty, moderation (`422`), rate-limit (`429`), and error/retry states.
    - `AskMatchCard.tsx`: Responsive "Ask the Match" Q&A card with a **unified ChatGPT-style text + voice composer** backed by the existing `POST /api/matches/:id/ask` (`askMatchQuestion` in `services/matchApi.ts`, zero backend changes). Single auto-resizing `<textarea>` (`placeholder="Ask anything about this match..."`, `Enter` submits, `Shift+Enter` newline, `maxLength=300`) with **microphone** and **send** icon buttons inside the composer. Uses Web Speech API (`SpeechRecognition`/`webkitSpeechRecognition`) via `services/speech.ts` to populate the same editable `question` state (**never auto-submits**), supports start/stop toggling, pulsing listening indicator, permission/mic/error/unsupported-browser fallbacks, and unmount cleanup. Renders up to 5 recent Q&As with optional manual **Listen / Stop** read-aloud via `window.speechSynthesis` (cancels prior playback when switching responses, cleans up on unmount).
    - `LiveMatchView.tsx`: Orchestrates initial loading skeleton, REST snapshot bootstrap (`GET /api/matches` + `GET /api/matches/:id/balls?since=0`), Socket.IO live sync with replay buffering, manual Disconnect/Reconnect toggle, header Sign In/Sign Out button, error/retry state, indefinite demo cycle reset detection, `<PredictionPanel />`, `<LeaderboardCard />`, `<MyPredictionsCard />`, `<BallFeed />`, `<AskMatchCard />`, and `<FanChatCard />`. Auto-refreshes both predictions and leaderboard when an over completes or match transitions (`ball.isLegal && ball.score.legalBalls % 6 === 0` or `ball.transitioned !== null`).
  - **Routes (`client/src/app/`)**:
    - `page.tsx` and `matches/demo/page.tsx` both render `<LiveMatchView matchId="demo" />`.
    - Updated `layout.tsx` metadata (`Krikbuzz Live`) and `globals.css` theme tokens.
- **Server (`server/`)**:
  - Updated `server/package.json` (`main: "src/server.js"`, added `start` and `dev` scripts).
  - Populated `server/.env` with `PORT`, `MONGO_URI` (MongoDB Atlas connection string, credentials kept out of docs/git), `CLIENT_URL`, and `NODE_ENV` (gitignored by `server/.gitignore`).
  - Configured `dotenv` in `server/src/server.js` using an explicit path to `server/.env`.
  - Implemented MongoDB connection helper in `server/src/config/db.js` using Mongoose (`connectDB`), with a fallback to public DNS (`8.8.8.8`, `1.1.1.1`) if Node's default resolver throws a `querySrv` `ECONNREFUSED`/`ETIMEOUT` error, and graceful error logging when MongoDB is unavailable.
  - Configured Express 5 app in `server/src/app.js` with `cors`, `express.json()`, `express.urlencoded()`, `cookie-parser`, 404 handler, and error handler.
  - Implemented `GET /api/health` (`server/src/routes/health.routes.js` → `server/src/controllers/health.controller.js`) returning HTTP `200` with exact JSON body `{"status":"ok"}`.
  - **Authentication module**:
    - Added `JWT_SECRET` (cryptographically generated) and `JWT_EXPIRES_IN=7d` to `server/.env`.
    - Increased Mongoose `serverSelectionTimeoutMS` to `10000` in `server/src/config/db.js` for reliable cold Atlas connections.
    - Created `server/src/models/User.js` (`name`, `email` unique+lowercase, `password` hashed via `bcryptjs` with `select: false` and `toJSON` redaction, `role` enum `fan`/`admin` default `fan`, `timestamps: true`, `comparePassword`).
    - Created `server/src/controllers/authController.js` (`signup` always forces `role: "fan"`, checks duplicates → `409`, validates inputs → `400`; `login` verifies bcrypt password, signs JWT with `{ id, role }`, returns `{ token, user: { name, email, role } }`).
    - Created `server/src/routes/authRoutes.js` and mounted under `/api/auth` in `server/src/app.js` (`POST /api/auth/signup`, `POST /api/auth/login`).
    - Created `server/src/middleware/authMiddleware.js` (`protect` verifies `Authorization: Bearer <token>` and loads user from DB without password; `adminOnly` enforces `req.user.role === "admin"` returning `403` otherwise).
    - Created `server/src/scripts/seedAdmin.js` reading `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and optional `ADMIN_NAME` from env vars (idempotent, never hardcodes credentials, refuses to escalate existing non-admin accounts) and added `"seed:admin"` script in `server/package.json`.
  - **Match & Ball models + Demo Match initialization**:
    - Created `server/src/models/Match.js` with string `_id` (demo match uses `_id: "demo"`), `title`, `format` (`T20`/`ODI`/`TEST`/`CUSTOM`), `oversPerInnings`, `teams` (`teamA`, `teamB` with `name`/`shortName`), `status` (`upcoming`/`live`/`paused`/`completed`), `currentInnings` (`1`/`2`), `battingTeam`, `bowlingTeam`, `score` (`runs`, `wickets`, `legalBalls`), `target`, `result`, `timestamps: true`, and `toJSON` stripping `__v`.
    - Created `server/src/models/Ball.js` with `matchId` (ref `Match`), `innings` (`1`/`2`), `seq` (positive integer), `over`, `ball` (`0`–`6`), `runs`, `extras`, `extraType` (`none`/`wide`/`no_ball`/`bye`/`leg_bye`/`penalty`), `isLegal`, `wicket` (`isWicket`, `kind`, `playerOut`, `fielder`), `commentary`, `timestamps: true`, `toJSON` stripping `__v`, `pre("validate")` consistency checks (auto-sets `isLegal = false` when `wide`/`no_ball` omits it; rejects `isLegal: true` for `wide`/`no_ball`, `extras > 0` for `none`, and non-`"none"` wicket kind when `isWicket: false`), and unique compound index `uniq_match_innings_seq` on `{ matchId: 1, innings: 1, seq: 1 }`.
    - Created `server/src/services/matchService.js` exporting `DEMO_MATCH_ID` (`"demo"`), `DEFAULT_DEMO_MATCH`, and idempotent `initDemoMatch()` using atomic `findOneAndUpdate` with `$setOnInsert` upsert (handling `E11000` race fallback) so existing match state is never overwritten.
    - Wired `initDemoMatch()` in `server/src/server.js` to run on startup after `connectDB()` succeeds (wrapped in `try/catch`).
  - **Always-live demo cricket simulator (no Socket.IO yet)**:
    - Created `server/src/services/scoreboardService.js` exporting `formatOvers`, `calculateRunRate`, `calculateInningsScore`, and `calculateMatchScoreboard` — computes runs, wickets, legal balls, overs, run rate, extras, wides, no-balls, fours, sixes, `lastSeq`, and `totalDeliveries` directly from persisted `Ball` documents via MongoDB aggregation.
    - Created `server/src/simulator/ballGenerator.js` generating weighted realistic deliveries (dots, 1/2/3/4/6, wides, no-balls with optional bat runs, and wickets with kind/playerOut/fielder and commentary).
    - Created `server/src/simulator/demoSimulator.js` singleton simulator for match ID `"demo"`:
      - Default cadence `2500ms` (`SIMULATOR_INTERVAL_MS` supported, capped at `3000ms` for env override) using drift-compensated self-scheduling `setTimeout` so ticks never overlap and deliver ≥1 ball every 3 seconds.
      - Duplicate-instance guard (`state.isRunning`), overlap guard (`state.isTicking`), safe error handling, and `E11000` concurrent-write skip recovery.
      - Reads `lastSeq`, `legalBalls`, `wickets`, and `runs` from persisted `Ball` docs before generating each ball, persists via `Ball.create()`, recalculates scoreboard strictly from persisted balls, and updates `Match.score`.
      - Automatically starts innings 2 (swapping teams and setting `target = inn1Runs + 1`) after 10 wickets or `oversPerInnings * 6` legal balls.
      - Marks match `"completed"` with result when innings 2 ends (10 wickets, overs exhausted, or target chased), then cleanly resets `"demo"` balls and restarts innings 1 on the next tick so the simulator runs indefinitely.
    - Wired `startDemoSimulator()` into `server/src/server.js` after `initDemoMatch()` succeeds, with graceful `SIGINT`/`SIGTERM` shutdown calling `stopDemoSimulator()`.
  - **Matches REST APIs**:
    - Extended `server/src/services/scoreboardService.js` with `calculateAllMatchesScoreMap(matchIds)` (single grouped aggregation across matches) and `attachDerivedScore(matchDoc, inningsMap)` so all match scores and innings summaries are derived strictly from persisted `Ball` documents.
    - Refactored `server/src/simulator/demoSimulator.js` to extract reusable `simulateNextDelivery(matchId, { deliveryFn, allowReset, waitForLock, lockWaitTimeoutMs })` coordinated by a per-match FIFO async mutex (`withMatchLock`):
      - Manual `POST /api/matches/:id/simulate` requests queue in FIFO order (`waitForLock: true`, default `15000ms` wait timeout) so admins can safely trigger deliveries while the auto-simulator runs (returning `201` with zero race conditions or sequence conflicts).
      - Automatic `runSimulationTick()` uses `waitForLock: false` so background timer ticks skip cleanly when a manual delivery or tick is already running rather than piling up.
      - Reduced lock hold time by reading `Match.findById` first (falling back to `initDemoMatch()` only if `"demo"` is missing), caching `inn1Score` to eliminate a duplicate aggregation on match completion, and running `Match.findByIdAndUpdate` in parallel with the other-innings aggregation.
      - Returns `404` if match missing and `409` for completed non-demo matches (while `"demo"` keeps resetting indefinitely) or lock-wait timeout.
    - Created `server/src/controllers/matchController.js`:
      - `GET /api/matches` → returns `{ matches: [...] }` with `score` (`runs`, `wickets`, `legalBalls`, `overs`, `runRate`, `extras`, `lastSeq`) and `innings` (`1`, `2`) derived strictly from `Ball` records.
      - `GET /api/matches/:id/balls?since=:seq` → validates `since` (defaults to `0`, rejects non-integers/negatives with `400`) and optional `innings` (`1`/`2`), checks match exists (`404`), and returns exact `{ balls: [...] }` containing every stored ball with `seq > since` sorted ascending (`{ seq: 1, innings: 1 }`).
      - `POST /api/matches/:id/simulate` → simulates and persists the next delivery for `:id`, recalculates derived score from `Ball` records, and returns `201` `{ message, ball, score, match, transitioned }`.
    - Created `server/src/routes/matchRoutes.js` protecting `POST /:id/simulate` with `protect` and `adminOnly`, and mounted at `/api/matches` in `server/src/app.js`.
  - **Socket.IO Realtime Engine (`server/src/realtime/socketServer.js`)**:
    - Attached Socket.IO to the existing Express HTTP server (`http.createServer(app)`) in `server/src/server.js` using path `/ws`.
    - Configured CORS from `process.env.CLIENT_URL` (supports single origin or comma-separated list, `credentials: true`).
    - Match-specific room format: `match:<matchId>` (e.g., `match:demo`).
    - Handshake validation middleware (`io.use`) accepts `matchId` (required), `since` (optional non-negative safe integer), and `innings` (optional `1`/`2`), rejecting missing/nonexistent matches and invalid query params before upgrading.
    - Integrated with `demoSimulator.js` via `setBallBroadcastHandler(broadcastBall)`: every ball (automatic or manual admin `POST /api/matches/:id/simulate`) is persisted to MongoDB (`Ball.create` + `Match.findByIdAndUpdate`) **strictly before** a single non-blocking `io.to(room).emit("ball", payload)` broadcast.
    - Joins `match:<matchId>` before any async reconnect replay (`ball:replay`) so live events during reconnect are never lost in a gap.
    - Tracks non-blocking delivery latency telemetry via passive `socket.on("ball:ack", ...)` listeners (bounded rolling map of last 100 events) without attaching per-client ack callbacks or blocking healthy sockets.
    - Added reproducible 50-client load test script `server/src/scripts/loadTestSocket.js` (`npm run test:ws`).
  - **Sequence-Based Reconnect Replay (Phase 2)**:
    - Updated `server/src/realtime/socketServer.js`:
      - Sorted replay queries by `{ innings: 1, seq: 1 }` so multi-innings replays stay in true chronological order without interleaving (single-innings replays remain strictly ascending `seq`).
      - Enhanced `ball:replay` with `{ matchId, since, innings, balls, count, lastSeq, replayComplete: true }`, emits an explicit `ball:replay:complete` signal after replay delivery, and emits `ball:replay:error` if a replay DB query fails.
      - Room join continues to happen before MongoDB replay fetch so live deliveries arriving mid-replay are captured and never lost.
      - Preserves all existing REST and Socket.IO contracts; replay never generates new balls.
    - Created `server/src/realtime/replayBuffer.js` exporting `createReplayProcessor({ initialLastSeq, innings, onBall })`: buffers incoming live `ball` events during replay, merges historical + buffered events, deduplicates by `(innings, seq)` (preferring live payloads), filters strictly to `seq > lastProcessedSeq`, emits in strict ascending order, and resumes normal live processing afterward (safe across repeated reconnects).
    - Created `server/src/scripts/testReplay.js` (`npm run test:replay`) testing all 7 replay cases, validation/empty history, live race conditions, and cricket scoring math (wides, no-balls, legal balls, overs, run rate).
  - **Predictions Backend**:
    - Created `server/src/models/Prediction.js` (`userId`, `matchId`, `innings` `1`/`2`, `over` 0-indexed integer, `bucket` enum `0-5`/`6-10`/`11+`, `points` default `0`, `status` enum `pending`/`scored` default `pending`, `actualRuns`, `actualBucket`, `scoredAt`, `timestamps: true`), with unique compound index `uniq_user_match_innings_over` on `{ userId: 1, matchId: 1, innings: 1, over: 1 }` and query index `idx_match_innings_over_status` on `{ matchId: 1, innings: 1, over: 1, status: 1 }`.
    - Created `server/src/services/predictionService.js`:
      - Bucket mapping: `0–5` → `"0-5"`, `6–10` → `"6-10"`, `11+` → `"11+"` (total runs = `sum(runs + extras)` across all `Ball` documents in `{ matchId, innings, over }`, including wides/no-balls/byes/leg-byes).
      - Scoring rules: exact bucket = `10` points, adjacent bucket = `3` points, otherwise = `0` points.
      - Server-side locking: rejects predictions (`409`) if the match is completed, `innings < currentInnings`, innings ended, `over < completedOvers`, or **any** delivery (legal, wide, or no-ball) already exists in `{ matchId, innings, over }`.
      - Idempotent scoring (`scoreOverPredictions`): waits for `6` legal balls (unless `forcePartial: true` on an innings-ending partial over), then performs atomic conditional `updateMany` with `status: "pending"` guard so restarts, retries, or concurrent calls cannot award points twice.
      - Startup crash recovery (`scorePendingCompletedOvers`): scans any still-pending overs for `demo` on server boot and scores completed ones idempotently.
    - Created `server/src/controllers/predictionController.js` (`submitPrediction`) and mounted `POST /api/matches/:id/predictions` behind `protect` (JWT required) in `server/src/routes/matchRoutes.js`.
    - Hooked `scoreOverPredictions` cleanly into `server/src/simulator/demoSimulator.js` after `Ball` + `Match` persistence (non-fatal `try/catch`) whenever `isLegal && legalBalls % 6 === 0` or `inningsNowOver`, and wired `scorePendingCompletedOvers(demoMatch._id)` on startup in `server/src/server.js`.
    - Added `server/src/scripts/testPredictions.js` (`npm run test:predictions`) covering index, scoring matrix, auth/validation, duplicate `409` + `E11000`, wide locking, 8-delivery incomplete over vs 9th-delivery completion, concurrent/sequential idempotency, innings transition partial-over scoring, and startup recovery.
  - **Leaderboard Backend & Frontend**:
    - Extended `server/src/services/predictionService.js` with `getMatchLeaderboard(matchId)`: aggregates strictly `status: "scored"` predictions (pending excluded), looks up `User.name` only (no email/password), computes `totalPoints`, `correctPredictions` (`points === 10` exact hits), and `scoredPredictions`, sorts deterministically (`totalPoints DESC`, `correctPredictions DESC`, `username ASC`, `userId ASC`), and applies standard competition ranking (`1, 1, 3, 4`) for ties on `totalPoints`.
    - Added `getLeaderboard` to `server/src/controllers/predictionController.js` and mounted public `GET /api/matches/:id/leaderboard` in `server/src/routes/matchRoutes.js` (`200` `{ matchId, leaderboard }` / `404` match not found).
    - Extended `client/src/services/types.ts` (`LeaderboardEntry`, `LeaderboardResponse`) and `client/src/services/matchApi.ts` (`fetchMatchLeaderboard`).
    - Added `client/src/components/LeaderboardCard.tsx` and mounted it inside `LiveMatchView.tsx` with automatic over-completion refresh and logged-in user highlighting.
    - Added `server/src/scripts/testLeaderboard.js` (`npm run test:leaderboard`).
    - Added auth-protected `GET /api/matches/:id/predictions/me` (`getUserMatchPredictions` in `predictionService.js`, `getMyPredictions` in `predictionController.js`, route in `matchRoutes.js`) — previously missing — returning `{ matchId, matchTitle, predictions }` scoped strictly to `req.user._id` so "My Predictions" and locked/completed UI states use real MongoDB data.
  - **Fan Chat Feature (Backend + Realtime + Frontend)**:
    - Created `server/src/models/Chat.js` (`matchId`, `userId`, `username`, `role`, `message` max `300` chars, `timestamps: true`, indexes `idx_chat_match_created` & `idx_chat_match_user_created`).
    - Created `server/src/utils/chatRateLimiter.js` implementing a server-side rolling sliding-window rate limiter (**5 messages per user per rolling 10s window**, periodic stale-key sweep).
    - Created `server/src/services/moderationService.js` two-layer content moderation pipeline:
      - **Layer 1 (Local pre-filter, `moderateMessage`)**: Fast synchronous checks for spam (multi-URL, repeated chars), known blocked terms (`DEFAULT_BLOCKED_TERMS` + optional `CHAT_BLOCKED_TERMS`), and leetspeak/punctuation obfuscation. Blocks obvious violations immediately (`422`) **without calling Gemini**.
      - **Layer 2 (Gemini AI semantic moderation, `moderateMessageWithAI`)**: Calls `geminiService.generateText` with `responseMimeType: "application/json"` and strict `MODERATION_RESPONSE_SCHEMA` (`{ allowed, category, reason, confidence }`) using configurable `AI_MODERATION_TIMEOUT_MS` (default `6000ms`). Detects `abuse`, `harassment`, `hate_speech`, `threat`, `sexual`, `spam`, and `other` — including subtle keyword-free threats/harassment — while allowing legitimate cricket criticism and harmless metaphors. Extracts JSON safely (strips markdown fences) and validates every field and `confidence` range (`0..1`).
      - **Fail-safe error handling**: Timeout, quota/`429`, missing/invalid key, malformed JSON, missing fields, and unexpected exceptions return `{ unavailable: true, statusCode: 503 }` — unchecked messages are **never** silently approved, saved, or broadcast, and logs never expose API keys or raw user messages.
    - Created `server/.env.example` documenting all required/optional backend environment variables including `AI_MODERATION_TIMEOUT_MS=6000`.
    - Created `server/src/services/chatService.js` (`sanitizeChatMessage` strips control/zero-width chars & HTML tags and collapses whitespace; `sendChatMessage` validates match → sanitizes → rate-limits `429` → runs Layer 1 + Layer 2 `moderateMessageWithAI` returning `503` if unavailable or `422` if blocked **before** saving or broadcasting → persists accepted message → broadcasts to `match:<matchId>`; `getChatHistory` returns chronological ascending messages).
    - Added `broadcastChatMessage` in `server/src/realtime/socketServer.js` emitting `chat:message` to the existing `match:<matchId>` room, and wired `setChatBroadcastHandler(broadcastChatMessage)` in `server/src/server.js`.
    - Created `server/src/controllers/chatController.js` accepting `{ text }` primarily with `{ message }` fallback (`POST /api/matches/:id/chat`), mapping `429` (`Retry-After`), `422`, and `503` cleanly, and mounted JWT-protected `GET /api/matches/:id/chat` and `POST /api/matches/:id/chat` in `server/src/routes/matchRoutes.js`.
    - Added `client/src/components/FanChatCard.tsx` and extended `types.ts`, `matchApi.ts`, `matchSocket.ts`, and `LiveMatchView.tsx`.
    - Added `server/src/scripts/testChat.js` (`npm run test:chat`).
  - **AI-Generated Live Cricket Commentary**:
    - Created `server/src/services/aiCommentaryService.js` using Google Gemini REST API (`GEMINI_API_KEY`, optional `GEMINI_MODEL` default `gemini-3.5-flash-lite`, optional `AI_COMMENTARY_TIMEOUT_MS` default `4000ms`) via native `fetch` + `AbortController` — backend-only secrets, never exposed to frontend.
    - Builds strictly grounded single-line prompts from stored `Ball` facts only (no invented stats, bowler names, venues, or history), sanitizes output (trims, removes markdown/quotes, max `200` chars), and runs a hallucination validator rejecting contradictory claims (e.g., `"six"`/`"four"`/`"wicket"`/`"wide"` when false).
    - Handles missing API key (`skipped`), timeout, HTTP `429` quota, network/HTTP errors, exceptions, invalid responses, and grounding rejections safely without ever throwing or crashing the simulator.
    - Hooked strictly asynchronously (`setImmediate` fire-and-forget, never awaited) into `server/src/simulator/demoSimulator.js` **after** `Ball` + `Match` persistence and live `"ball"` broadcast, preserving pre-transition `battingTeam`/`bowlingTeam` on the 10th wicket.
    - Added `broadcastCommentary` in `server/src/realtime/socketServer.js` emitting separate `"ball:commentary"` event to `match:<matchId>` (and softly updating `Ball.commentary` in MongoDB for replays/refreshes).
    - Extended `client/src/services/types.ts` (`BallCommentaryEvent`), `client/src/services/matchSocket.ts` (`onBallCommentary`), and `client/src/components/LiveMatchView.tsx` (`applyBallCommentary` updates only the matching `innings:seq` ball's commentary without touching score or order).
    - Added `server/src/scripts/testCommentary.js` (`npm run test:commentary`).
  - **Ask the Match AI (`POST /api/matches/:id/ask`)**:
    - Created `server/src/services/askMatchService.js`:
      - `sanitizeQuestion(raw)` strips control/zero-width characters and HTML tags, collapses whitespace, and enforces length `1..300` (`400` on missing/non-string/empty/too-long input).
      - `isUnsupportedQuestion(question, match)` resolves team names dynamically from `match.teams.teamA`/`teamB` (`name`/`shortName`) with no hardcoded team names, supports generic cricket references (`the batting team`, `the bowling team`, `the batting side`, `the bowling side`, `the team`, `either team`, `both teams`, `this team`, plus passive match stats like `"fallen"` and over questions), and rejects unknown teams, individual player stats, bowler stats, venue/stadium/weather/rain/toss/umpire/crowd/pitch, and external history **before calling the LLM**.
      - `extractRequestedOver(question, match, inningsScores)` maps `"over 0"` → `0`, 1-indexed `"over N"` / `"Nth over"` → `N - 1`, and relative expressions (`"last completed over"`, `"previous over"`, `"last over"`) to the most recently completed over using authoritative `Ball`-derived `legalBalls` (falling back across innings transitions to innings 1's last completed over tagged `fromPreviousInnings: true`, or refusing cleanly when no over has completed yet).
      - `retrieveMatchFacts(match, question)` reads authoritative facts from MongoDB (`calculateInningsScore` for innings 1 & 2, `getOverStats` + full persisted `Ball` deliveries list for any requested/last-completed over so >6 deliveries never truncate context, all `wicket.isWicket: true` dismissals, and last 6 deliveries of the current innings). Refuses empty matches (0 balls), unbowled overs, and relative last-completed-over queries before any over finishes **without calling the LLM**.
      - `buildAskPrompt(question, facts)` instructs Gemini to answer in 1–2 plain-text sentences strictly from the supplied JSON facts or explicitly state it cannot answer.
      - `callGeminiAskProvider(prompt)` calls Google Gemini REST API using `process.env.GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-3.5-flash-lite`), and `AI_ASK_TIMEOUT_MS` (default `8000ms`) via native `fetch` + `AbortController` + `Promise.race` timeout guard. Maps missing key / HTTP `429` → `503`, timeout → `504`, invalid/other errors → `502` without exposing secrets. Supports `setAskProviderOverride(fn)` for tests.
    - Created `server/src/controllers/askController.js` (`postAskMatch`) returning `200 { answer }` or mapped `{ message }` error JSON.
    - Mounted public `POST /api/matches/:id/ask` in `server/src/routes/matchRoutes.js`.
    - Added `server/src/scripts/testAskMatch.js` (`npm run test:ask`).
  - **Shared Official Gemini SDK Wrapper (`@google/genai`)**:
    - Installed `@google/genai` (`^3.12.0`) in `server/`.
    - Created `server/src/services/geminiService.js` lazily initializing `GoogleGenAI` from `process.env.GEMINI_API_KEY` and `GEMINI_MODEL` (default `gemini-3.5-flash-lite`) after `dotenv.config(...)` loads in `server/src/server.js`.
    - Exports `getGeminiConfig`, `redactSecrets`, `classifyGeminiError`, `generateText`, and `testGeminiConnectivity`.
    - Handles missing/invalid API keys (`503`), HTTP `429` / quota exhaustion (`503`), model-not-found (`502`), timeouts (`504` via `AbortController` + `Promise.race`), network errors (`502`), and empty/invalid responses (`502`) without throwing or leaking secrets.
    - Refactored both `aiCommentaryService.js` (also bumped code default `DEFAULT_TIMEOUT_MS` to `8000ms`) and `askMatchService.js` to delegate all Gemini calls to `geminiService.generateText` (removing duplicated raw `fetch` code).
    - Added standalone connectivity test `server/src/scripts/testGemini.js` (`npm run test:gemini`).
    - Confirmed `server/.env` is excluded via `server/.gitignore` (`server/.gitignore:2:.env`) and `client/src/` has `0` references to `GEMINI_API_KEY`.
- **Dependencies**: Installed `socket.io` and dev dependency `socket.io-client` in `server/`. All other dependencies were already installed.

### Socket.IO Realtime Specification

- **Endpoint & Path**: `ws://localhost:5000` with Socket.IO `path: "/ws"`.
  - **Handshake Query Parameters**:
  - `matchId` (required): existing match ID (e.g., `demo`).
  - `since` (optional): non-negative safe integer; if explicitly provided, server emits `ball:replay` with `{ matchId, since, innings, balls, count, lastSeq, replayComplete: true }` followed by `ball:replay:complete` (`{ matchId, since, innings, count, lastSeq }`), or `ball:replay:error` on DB failure.
  - `innings` (optional): `1` or `2` (recommended when replaying across innings transitions).
- **Room Structure**: `match:<matchId>` (e.g., `match:demo`).
- **Live Event (`"ball"`, ~`539B` JSON payload, single broadcast per persisted ball)**:
  ```json
  {
    "type": "ball",
    "matchId": "demo",
    "seq": 10,
    "innings": 1,
    "over": 1,
    "ball": 4,
    "runs": 1,
    "extras": 0,
    "extraType": "none",
    "isLegal": true,
    "wicket": { "isWicket": false, "kind": "none", "playerOut": null, "fielder": null },
    "commentary": "Worked into the gap for a quick single.",
    "score": { "runs": 12, "wickets": 0, "legalBalls": 10, "overs": "1.4", "runRate": 7.2, "extras": 0, "lastSeq": 10 },
    "currentInnings": 1,
    "status": "live",
    "battingTeam": "IND",
    "bowlingTeam": "AUS",
    "target": null,
    "result": null,
    "transitioned": null,
    "generatedAt": 1797990000100,
    "persistedAt": 1797990000150,
    "broadcastAt": 1797990000250
  }
  ```
- **Chat Event (`"chat:message"`, emitted to `match:<matchId>` only for accepted & persisted messages)**:
  `{ _id, matchId, userId, username, role, message, createdAt }`
- **AI Commentary Event (`"ball:commentary"`, emitted asynchronously after `"ball"`)**:
  `{ matchId, innings, seq, over, ball, commentary, source: "ai", generatedAt }`
- **Client Telemetry Event (`"ball:ack"`, optional, non-blocking)**: `{ matchId, innings, seq, receivedAt }`.
- **Performance Optimizations**:
  - Zero MongoDB queries in the live broadcast path (reuses score computed inside `simulateNextDelivery`).
  - Single `io.to(room).emit("ball", payload)` fan-out for all 50 clients (no per-client DB queries or loops).
  - Short-lived `5000ms` match-existence TTL cache + in-flight dedup so 50 simultaneous handshakes share 1 MongoDB query.
  - In-flight dedup for concurrent identical `ball:replay` queries.
  - `perMessageDeflate: false` (eliminates synchronous zlib CPU overhead during broadcast fan-out) and `serveClient: false`.
  - Non-blocking `ball:ack` listener + bounded 100-event metrics map so slow/disconnected clients never block the simulator or healthy clients.
  - Single-server MVP (no Redis or multi-instance adapter).

### Predictions API & Test Commands

- **Endpoints**:
  - `POST /api/matches/:id/predictions` (Auth: `Authorization: Bearer <token>`, any authenticated user)
  - `GET /api/matches/:id/predictions/me` (Auth: `Authorization: Bearer <token>`, returns `{ matchId, matchTitle, predictions }` scoped to the caller)
  - `GET /api/matches/:id/leaderboard` (Public, returns `{ matchId, leaderboard }`)
- **Request Body**: `{ "innings": 1, "over": 2, "bucket": "6-10" }` (`over` is **0-indexed**, matching `Ball.over`: over `0` = balls `0.1–0.6`, over `1` = balls `1.1–1.6`; `bucket` must be `"0-5"`, `"6-10"`, or `"11+"`)
- **Responses**:
  - `201` `{ message: "Prediction submitted successfully", prediction: { _id, userId, matchId, innings, over, bucket, points: 0, status: "pending", actualRuns: null, actualBucket: null, scoredAt: null, createdAt, updatedAt } }`
  - `400` missing/invalid fields, invalid bucket, non-integer/negative/out-of-range `over`, or invalid `innings`
  - `401` missing/invalid/expired JWT
  - `404` match not found
  - `409` duplicate prediction (`userId + matchId + innings + over`) or locked target over/innings/completed match
- **Test Commands**:
  ```bash
  cd server
  npm run test:predictions   # unique index, locking, wides/no-balls, scoring matrix, idempotency
  npm run test:replay        # sequence replay, race buffering & cricket validation
  npm run test:ws            # 50-client Socket.IO load & latency test
  ```

### Load Testing Commands

```bash
cd server
npm run test:ws
```

Optional overrides: `LOAD_TEST_CLIENTS=50 LOAD_TEST_BALLS=5 LOAD_TEST_INTERVAL_MS=1500 npm run test:ws`.

### Verification Results

- `server`:
  - Started via `node src/server.js` on `http://localhost:5000`.
  - `dotenv` loaded all 4 variables from `server/.env`.
  - `GET /api/health` → HTTP `200`, body `{"status":"ok"}`.
  - `GET /api/nonexistent` → HTTP `404`.
  - MongoDB Atlas connected successfully: `ac-wi9pezt-shard-00-02.vefk3sc.mongodb.net/krikbuzz-live` (using the `querySrv` DNS fallback because Node's default resolver on this machine returned `[ '127.0.0.1' ]`).
  - Authentication suite (14/14 passed against live MongoDB Atlas, with isolated test routes for `protect`/`adminOnly` and full DB cleanup): valid signup (`201`, `role: "fan"`, bcrypt hash verified), duplicate email case-insensitive (`409`), missing/invalid fields (`400`), `role: "admin"` spoof ignored (`201`, stored as `"fan"`), valid login (`200`, exact `{ token, user }` response, JWT contains `id` and `role`), wrong password/unknown user (`401`), missing/malformed/invalid/expired tokens (`401`), valid fan on protected route (`200`, no password), fan on admin route (`403`, ignores forged headers), seed script missing env/create/idempotent/no-escalation checks, and admin login accessing admin route (`200`).
  - Match & Ball suite (11/11 passed against live MongoDB Atlas, temporary test records cleaned up; clean `_id: "demo"` match left initialized): verified unique compound index `uniq_match_innings_seq` on `{ matchId: 1, innings: 1, seq: 1 }`, demo match creation with `_id: "demo"` and defaults, idempotency (does not overwrite mutated state, count=1), concurrent `initDemoMatch()` calls, `Match` schema validation, `Ball` creation (legal + wicket), `wide` auto-deriving `isLegal: false`, duplicate `(matchId, innings, seq)` rejected with MongoDB error `11000`, same `seq` allowed across different innings/matches, `Ball` validation constraints (wide+`isLegal: true`, `none`+`extras > 0`, `isWicket: false`+non-`"none"` kind, `seq: 0`), and `server.js` startup smoke test (`Demo match ready: demo` + `GET /api/health` returning `200 {"status":"ok"}`).
  - Demo Simulator suite (7/7 passed against live MongoDB Atlas): ball generator variety (legal, wide, no-ball, wicket), legal/wide/no-ball/over-rollover (`0.6` → `1.0` → `1.1`) & aggregation-based scoreboard accuracy (`17/0` in `1.1` ov, `seq=9`, `extras=2`), 10-wicket innings transition (`target=18`, `AUS` batting, `inn2 seq=1`), target chase completion (`AUS won by 10 wickets`) and indefinite cycle reset (`inn1 seq=1`), error safety & `isTicking` recovery after thrown error, duplicate-instance guard & live `2.5s` cadence (`3` balls added in `6.2s`, `seq 1..5`, DB score match), and `server.js` startup smoke test (`Demo simulator started` + `GET /api/health` returning `200 {"status":"ok"}`).
  - Matches API suite (15/15 passed against live MongoDB Atlas, all temp data cleaned up): `/api/health` regression, `POST /simulate` auth guards (no token `401`, invalid token `401`, fan token w/ spoofed header `403`, missing match `404`, completed non-demo `409`), `GET /api/matches` ignoring corrupted stored scores (`999/9`, `777/8`) and deriving exact scores from persisted `Ball` documents, `POST /simulate` with admin token (`201`, `seq 1..4`, matching derived scores), `GET /api/matches/:id/balls` replay (no `since`, `?since=0`, `?since=2`, `?since=4`, `?since=999` → exact `{ balls: [] }`, multi-innings ascending `seq`, `?innings=2` filter, invalid query `400`, missing match `404`), and `runSimulationTick` regression check on `demo`.
  - Full Backend Audit suite (12/12 passed against live MongoDB Atlas after fixes): verified required + admin seed env keys present, MongoDB Atlas connection and unique indexes (`users.email`, `balls.matchId+innings+seq`), 1 existing admin user in Atlas, live `demo` match integrity (`seq 1..7`, synced score), `GET /api/health` `200 {"status":"ok"}`, malformed JSON → `400` (fixed), signup/bcrypt/whitespace-password (`400`, fixed)/duplicate (`409`)/role-spoof (`fan`), login/JWT claims (`id`, `role`, `exp`), `POST /simulate` guards including non-ObjectId JWT → `401` (fixed), legal-ball/wide/no-ball/over-rollover/10-wicket transition, ball replay API + `?since` overflow → `400` (fixed), continuous simulator `2.5s` cadence (`3` balls in `6s`) + duplicate guard, and `server.js` full startup smoke test.
  - Auto + Manual Concurrency suite (4/4 passed against live MongoDB Atlas): verified auth/RBAC guards preserved (`401`/`401`/`403`), `withMatchLock` FIFO ordering/non-blocking skip/error recovery/timeout safety (`["1-start","1-end","2-err","3-start","3-end"]`), live auto-simulator (`1500ms` interval) + 3 consecutive manual + 4 concurrent burst manual `POST /api/matches/demo/simulate` requests all returned `201` (auto tick cleanly logged skip on overlap) with strictly contiguous `seq` (`inn1=95`, `inn2=12`) and synced derived score (`17/2`, `2.0`), and completed non-demo match still returned `409`.
  - Socket.IO 50-Client Load & Latency suite (`npm run test:ws`, **8/8 passed** against live MongoDB Atlas, localhost WebSocket transport):
    - Handshake validation: rejected missing `matchId`, nonexistent `matchId`, invalid `since` (`-5`, `abc`, overflow), and invalid `innings` (`3`).
    - Successful clients: **50/50** connected simultaneously to `match:demo` in `159ms`.
    - Persistence before broadcast: verified `1:6` already existed in MongoDB Atlas upon client receipt (`broadcastAt - persistedAt = 204ms`).
    - Delivery completeness & ordering: **250/250** events received across 5 live deliveries, **0** missing, **0** duplicates, **0** out-of-order, payload size `539B`.
    - Actual `broadcast -> client` latency: `min=2ms`, `avg=7.38ms`, `p95=12ms`, `max=12ms`, **250/250 (50/50 per ball)** within `1000ms`.
    - Actual `persist -> client` latency (includes Atlas scoreboard/match update round-trip): `min=94ms`, `avg=146.18ms`, `p95=215ms`, `max=216ms`.
    - Per-ball server `ball:ack` RTT telemetry: `50/50` acks within `1s` on every ball; `avgRtt`: `7.86ms`–`13.04ms`, `maxRtt`: `8ms`–`14ms`, `persistDb`: `50ms`–`105ms`.
    - Disconnect/reconnect replay: disconnected 1 client (49 healthy received both live deliveries), reconnected with `since` + `innings`, received exact missed sequence `[11, 12]` via `ball:replay`.
    - Admin manual `POST /api/matches/demo/simulate` broadcast: reached **50/50** clients (`max=7ms`).
    - Regressions re-run after Socket.IO integration: `audit-full.js` **12/12 passed**, `test-simulate-concurrency.js` **4/4 passed**.
  - Sequence-Based Reconnect Replay suite (`npm run test:replay`, **7/7 passed** against live MongoDB Atlas, isolated match cleaned up):
    - Validation & empty replay (invalid `since`/`matchId` rejected, empty → `balls: []`, `count: 0`, `replayComplete: true`, 0 balls generated).
    - `since=0` replayed `[1..10]` with no new balls generated.
    - Disconnect after `seq=10` while simulator persisted `11..15`, then reconnect with `since=10` received exact `[11..15]` (full history `[1..15]`).
    - Live ball arriving during replay (unit + live Atlas race with `seq=16` fired immediately on connect): merged buffer produced `[11, 12, 13, 14, 15, 16]` with zero gaps, duplicates, or out-of-order events.
    - Multiple consecutive reconnects: `r1=[11..16]`, `r2=[17, 18]`, `r3=[]`, final strictly ordered `[1..18]`.
    - Cricket validation from persisted `Ball` docs: `18` total deliveries (`3` wides, `2` no-balls, `5` extras) → `13` legal balls, `33/1` in `2.1` ov, `runRate = 15.23`.
  - Post-Phase-2 50-client regression (`npm run test:ws`, **8/8 passed**): `50/50` connected in `218ms`, `250/250` delivered (`0` missing/dup/out-of-order), `broadcast -> client` `min=2ms`, `avg=5.47ms`, `p95=8ms`, `max=10ms` (`250/250` within `1000ms`), manual simulate broadcast reached `50/50` (`max=11ms`).
  - Predictions backend suite (`npm run test:predictions`, **10/10 passed** against live MongoDB Atlas, all temp data cleaned up): verified unique compound index `uniq_user_match_innings_over`, full scoring matrix (`0-5`/`6-10`/`11+`, exact=`10`, adjacent=`3`, other=`0`), auth/validation (`401`/`400`/`404`), valid submissions (`201 pending`), duplicate rejection (API `409` + DB `E11000`), wide locks target over immediately while next over stays open (`409` vs `201`), 8-delivery over with 2 wides + 1 no-ball (5 legal) stayed pending and scored `0/3/10` on the 9th delivery (6th legal, 12 total runs → `11+`), concurrent + sequential idempotency (`scoredCount=0`, `scoredAt` & `points` unchanged), over 1 (`6-10` → `3/10/3`) & innings transition partial-over scoring (`over 3`, `0` runs → `10` pts, inn1 locked `409`), and startup recovery (`rec1=1`, `rec2=0`).
  - Post-Predictions regressions against live MongoDB Atlas: `npm run test:replay` **7/7 passed**, `npm run test:ws` **8/8 passed** (`50/50` clients connected in `84ms`, `250/250` delivered, `broadcast -> client` `min=2ms`, `avg=6.82ms`, `p95=12ms`, `max=13ms`, `persist -> client` `max=254ms`, manual simulate `50/50` `max=10ms`).
  - Leaderboard suite (`npm run test:leaderboard`, **5/5 passed** against live MongoDB Atlas, all temp data cleaned up): nonexistent match (`404`), empty leaderboard (`200 []`), pending predictions excluded (`0` scored → `[]`), 5-user multi-over scoring with standard competition ties (`1:Alice:20:2`, `1:Bob:20:2`, `3:Carol:13:1`, `4:Dave:3:0`, `EvePending` excluded) + zero `email`/`password` leaked, and lower-rank tie consistency (`4:Dave:3:0`, `4:EvePending:3:0`).
  - Post-Leaderboard `npm run test:predictions` regression: **10/10 passed**.
  - Fan Prediction UI & `GET /api/matches/:id/predictions/me` E2E suite (**6/6 passed** against live MongoDB Atlas, all temp data cleaned up): unauthenticated blocked (`401` on `POST` and `GET /me`), empty `/me` (`200 []`) + `404` unknown match, fan submit (`201`), duplicate (`409`), multi-user isolation, `/me` scoped to caller + pending excluded from leaderboard, over locked after first ball (`409`), and scored `/me` (`8` runs, `"6-10"`, `10` pts) + leaderboard sync (`Fan One: 10/1`, `Fan Two: 3/0`).
  - Post-Prediction-UI regressions: `npm run test:predictions` **10/10**, `npm run test:leaderboard` **5/5**, `npm run test:replay` **7/7**.
  - Fan Chat + AI Moderation suite (`npm run test:chat`, **9/9 passed** against live MongoDB Atlas, mocked Gemini + live smoke check, temp data cleaned up): rolling 10s rate limiter unit checks (5/10s enforced, slides at 11001ms, per-user isolated), local pre-filter blocks obvious abuse/leetspeak/spam while skipping Gemini (`aiCalls=0`), structured JSON extraction & validation (fenced JSON valid; malformed/missing/out-of-range rejected), auth & validation (`401`/`404`/`400`), AI + local moderation HTTP `422` (5/5 abuse categories incl. subtle threat/hate/harassment/sexual — `DB=0`, `emits=0`), AI failure scenarios fail safely with HTTP `503` (5/5 timeout/quota/malformed JSON/missing fields/exception — never silently allowed), allowed semantic cricket messages + `{text}`/`{message}` contracts + rate limit (`5` → `201`, `6th` → `429`) + room isolation (`6/6` delivered once to both room clients, `0` leaked to `demo`), chronological `GET ?limit=2`, scoreboard `ball` coexistence, and **live Gemini moderation check** (`gemini-3.5-flash-lite`: cricket criticism → `allowed=true, category=safe, source=ai`; keyword-free threat → `allowed=false, category=threat, source=ai`).
  - Post-Chat `npm run test:ws` regression: **8/8 passed** (`50/50` clients connected in `193ms`, `250/250` delivered, `broadcast -> client` `min=3ms`, `avg=6.11ms`, `p95=9ms`, `max=10ms`, manual simulate `50/50` `max=9ms`).
  - AI Commentary suite (`npm run test:commentary`, **6/6 passed** against live MongoDB Atlas, temp data cleaned up): grounded prompt/sanitizer/hallucination validator (fixed trim-before-quote-strip bug), missing `GEMINI_API_KEY` skips safely (`status=skipped`), timeout/quota/exception/invalid/hallucination all handled safely, **non-blocking slow AI (`700ms` delay) did not block simulator (`508ms` return)** and delivered separate `ball:commentary` matching `seq=1` + persisted to `Ball.commentary`, AI outage still delivered `ball` `seq=2` with 0 bad emits, and 10th-wicket innings transition preserved pre-swap `battingTeam: "ALP"`.
  - Post-AI-Commentary `npm run test:ws` regression: **8/8 passed** (`50/50` clients connected in `201ms`, `250/250` delivered, `broadcast -> client` `min=2ms`, `avg=6.97ms`, `p95=13ms`, `max=14ms`, manual simulate `50/50` `max=12ms`).
  - Ask the Match AI suite (`npm run test:ask`, **5/5 passed** + live Gemini check against live MongoDB Atlas, temp data cleaned up):
    - Validation & 404 handling (missing/empty/non-string/>300 → `400`, unknown match → `404`).
    - Empty match refused without calling LLM (`llmCalls=0`).
    - Unsupported & unbowled-over questions refused without calling LLM (`6/6` refused, `llmCalls=0`).
    - Answerable question grounded in MongoDB facts (`"India has scored 15/1 in 1.1 overs."`).
    - Provider timeout/empty/exception safety (`504`/`502`/`502` handled cleanly).
    - **Live Gemini API check** (`GEMINI_MODEL=gemini-3.5-flash-lite`) → **HTTP `200`**: `{"answer":"India has scored 15 runs and 1 wicket has fallen."}`.
  - Official `@google/genai` SDK wrapper & integration suite:
    - `npm run test:gemini` (**PASSED**, standalone before feature integration): `hasApiKey=true`, `model=gemini-3.5-flash-lite`, error classification & secret redaction passed, missing key → `503 missing_api_key`, live connectivity → **HTTP `200` (`"OK"`, `4749ms`)**, invalid key → `503 invalid_api_key` (no secret leaked).
    - Post-integration `npm run test:commentary` → **6/6 PASSED**.
    - Live `generateCommentaryForBall` smoke check: timed out at the `.env`-configured `AI_COMMENTARY_TIMEOUT_MS=4000`, and succeeded with `10000ms` override (`status: "ok"`, `latencyMs: 4499`, `"INDIA are away and running with a brilliant boundary straight down the ground off the very first ball!"`).
    - Post-integration `npm run test:ask` → **5/5 PASSED** + live Gemini HTTP `200`: `{"answer":"India has scored 15 runs and 1 wicket has fallen."}`.
    - Post-integration `npm run test:ws` → **8/8 PASSED** (`50/50` clients connected in `113ms`, `250/250` delivered, `broadcast -> client` `min=2ms avg=7.42ms p95=12ms max=13ms within1000ms=250/250`, manual simulate `50/50` `max=12ms`).
- `client`:
  - Post-Ask-Match `npx tsc --noEmit` → passed (0 errors); `npm run lint` → passed (0 errors, 0 warnings).
  - Post-AI-Commentary `npx tsc --noEmit` → passed (0 errors); `npm run lint` → passed (0 errors, 0 warnings).
  - Post-Chat `npx tsc --noEmit` → passed (0 errors); `npm run lint` → passed (0 errors, 0 warnings).
  - Post-Prediction-UI `npx tsc --noEmit` → passed (0 errors); `npm run lint` → passed (0 errors, 0 warnings).
  - `npx tsc --noEmit` → passed (0 errors).
  - `npm run lint` → passed (0 errors, 0 warnings).
  - `next dev --port 3000` (running alongside backend `:5000`) → `GET /` returned HTTP `200` (`288ms`) and `GET /matches/demo` returned HTTP `200` (`44ms`) with SSR HTML containing `Krikbuzz Live`.
  - Live integration check against running `:3000` + `:5000` (`4/4` passed): verified CORS (`access-control-allow-origin: http://localhost:3000`), live REST snapshot (`inn=1`, `96/1 (9.5)`, `lastSeq=63`), two simultaneous Socket.IO clients receiving identical live updates (`tab1 lastSeq=66`, `tab2 lastSeq=66`, `dups=0`), disconnect of client 1 while client 2 advanced to `68`, and reconnect recovery (`replayed=[67, 68]`, contiguous `1..68`).
  - **Not verified visually (blocked)**: Automated Chrome browser inspection (two-tab visual rendering, clicking Disconnect/Reconnect buttons, `375×812` mobile overflow check) was blocked because Chrome remote debugging (`DevToolsActivePort`) was not enabled on this machine.
  - `next build` → blocked only in the offline sandbox because `src/app/layout.tsx` imports `Geist` and `Geist_Mono` from `next/font/google` (`fonts.googleapis.com` unreachable offline). Run `npm run build` with internet access to complete a production build.

## Running Locally

### Server

```bash
cd server
npm run dev   # or: npm start
```

Ensure `MONGO_URI` is configured in `server/.env` (currently set to the MongoDB Atlas `krikbuzz-live` database).

### Client

```bash
cd client
npm run dev
```

## Notes

- Root git repository lives at `krikbuzz-live/` (nested `client/.git` was removed and `client/` was converted from a `160000` gitlink to normal tracked files).
- **Known Limitations (Realtime MVP)**:
  - Measured latency (`max=12ms` broadcast→client, `max=14ms` server ack RTT) was recorded on localhost (`127.0.0.1`) with WebSocket transport; real-world WAN/mobile clients and HTTP polling fallback will add network RTT.
  - Client-reported `receivedAt` one-way latency assumes synchronized clocks across client and server; use server `ball:ack` RTT for remote clients.
  - Single-server in-memory Socket.IO adapter (no Redis); horizontal multi-instance scaling would require `@socket.io/redis-adapter` and distributed locking.
  - When replaying via `since` across an innings transition (`seq` resets per innings), clients should include `innings=1|2` to avoid mixing innings 1 and innings 2 deliveries.
- **Known Issues / Limitations (Predictions)**:
  - `demo` cycles infinitely after completion by deleting `Ball` records and restarting innings 1; existing `Prediction` documents are intentionally retained for audit/idempotency, so a user who already predicted `demo` innings `1` over `0` in an earlier cycle will hit `409` on the same `(userId, "demo", 1, 0)` tuple in a later cycle (a cycle/round ID would be needed if cross-cycle re-predictions are desired later).
  - `GET /api/matches/:id/predictions/me` is now implemented (returns the user's predictions for a single match; a cross-match `GET /api/predictions/me` is not yet implemented).
  - Visual browser verification of the new Prediction UI, Auth Modal, and mobile `375×812` layout was not run interactively (Chrome remote debugging `DevToolsActivePort` not enabled in this environment).
  - `over` is **0-indexed** in the backend API (`0` = balls `0.1–0.6`) and displayed 1-indexed in UI labels (`Over 1 (index 0)`).
- **Remaining Work**:
  - Visual/interactive browser verification at `http://localhost:3000` and `http://localhost:3000/matches/demo` (3 independent browser profiles: Admin, Fan 1, Fan 2; signup/login, submit prediction, watch auto-lock on wide/ball, watch scoring + leaderboard refresh, chat, Ask the Match, mobile `375×812` layout).
  - Admin simulation control panel in `client/` (using existing `POST /api/matches/:id/simulate` with `admin` role).
  - Optional future production hardening: Redis Socket.IO adapter + distributed lock for multi-instance scaling, and WAN/mobile load testing.
- **Day 3 Final Evaluation & QA Findings (2026-12-24)**:
  - **Build & Static Checks**: `client/` `npx tsc --noEmit` PASS, `npm run lint` PASS, `npm run build` (Next.js `16.5.3` Turbopack) **PASS** (`/`, `/_not-found`, `/matches/demo` prerendered).
  - **Backend Suites Executed**: `test:predictions` **10/10 PASS**, `test:leaderboard` **5/5 PASS**, `test:chat` **7/7 PASS**, `test:gemini` **4/4 PASS** (live HTTP `200`, `2361ms`), `test:commentary` **6/6 PASS**, `test:ask` **5/5 PASS** (+ live HTTP `200`), `test:ws` **8/8 PASS** (`50/50` clients, `250/250` delivered, `max=17ms` broadcast→client), `qaDay3Edge.js` **10 PASS / 1 FAIL / 6 live Ask checks**; `test:replay` **4 PASS / 1 FAIL** (line 292 timing flake).
  - **Atlas Unique Indexes Verified**: `users.email_1`, `balls.uniq_match_innings_seq`, `predictions.uniq_user_match_innings_over`.
  - **Confirmed Bugs / Gaps Status**:
    1. **[FIXED] `askMatchService.js` — Hardcoded team-name restriction**: Removed hardcoded `(?!india|australia|ind\b|aus\b)` pattern from `UNSUPPORTED_PATTERNS`, added generic team references (`the batting team`, `the bowling team`, `batting side`, `bowling side`, `the team`, etc.), and matched `match.teams.teamA`/`teamB` dynamically (also handling base/past-participle verbs and passive `"fallen"`).
    2. **[FIXED] `askMatchService.js` — Last completed over not parsed**: Extended `extractRequestedOver(question, match, inningsScores)` to parse `"last completed over"`, `"previous over"`, and `"last over"` using authoritative `Ball`-derived `legalBalls`, querying MongoDB `getOverStats` + full persisted `deliveries` for that innings/over (handles >6 deliveries since, wides/no-balls, innings transitions with `fromPreviousInnings: true`, and refuses before any over completes).
       - **Verified (`testAskBugs.js`, `8/8 PASSED` + 3 live Gemini HTTP `200` checks; `npm run test:ask`, `5/5 PASSED` + live HTTP `200`)**: `"How many runs has the batting team scored?"` → `"India has scored 22 runs in 2.5 overs."`, `"How many runs were scored in the last completed over?"` → `"India scored 12 runs in the last completed over."`, `"How many runs has Alpha scored?"` → `"Alpha has scored 6 runs."`, unknown teams/unsupported questions refused with `llmCalls` unchanged, first-over relative query refused cleanly without LLM, and innings transition resolved innings 1 (`Comets`, `9` runs, `fromPreviousInnings: true`).
    3. **[FIXED] `server/.env`**: `AI_COMMENTARY_TIMEOUT_MS` updated from `4000` to `8000`. Live `generateCommentaryForBall` (no override) verified `status: "ok"` in `1131ms` (`"India are away and running as that first ball is beautifully dispatched all the way to the boundary for four!"`).
    4. **[LOW] `server/src/scripts/testReplay.js:291`**: Hardcoded `400ms` wait fails when Atlas `simulateNextDelivery` takes `~507ms` (confirmed via timestamp diagnostic — event arrived `8ms` late, zero dropped balls).
    5. **[LOW] `aiCommentaryService.js`**: No per-ball dedup set (`matchId:innings:seq`) against accidental duplicate invocations.
    6. **[LOW] `LiveMatchView.tsx` / `PredictionPanel.tsx`**: `predictions`/`chatMessages` aren't cleared on logout/user-switch until re-fetch; initial loading flag not set on login; `FanChatCard` doesn't auto-refetch missed messages on socket reconnect; `selectedTargetOver` isn't reset on innings change.
    7. **[LOW] `POST /api/matches/:id/ask`**: Unauthenticated and without rate limiting — protect Gemini quota before Day 4 public deployment.
  - **M7 Product Quality & Accessibility (`client/`)**:
    - Created `client/src/services/ballLabels.ts` exporting defensive dynamic `getBallAriaLabel(ball)` and `getBallAnnouncement(ball)` helpers (covers dots, singular/plural runs, 4s, 6s, wides, no-balls with/without bat runs, byes, leg byes, penalties, wickets with kind/playerOut/extras, and null/unexpected inputs).
    - Upgraded `AuthModal.tsx` with `Escape` close (blocked while `isSubmitting`), `Tab`/`Shift+Tab` focus trap, initial focus on first input, focus restoration to the triggering element on close/unmount, `aria-describedby="auth-modal-description"`, `aria-pressed` on mode switches, `role="alert"` error linked via `aria-describedby` & `aria-invalid`, and mobile-safe scroll (`max-h-[calc(100dvh-2rem)] overflow-y-auto`).
    - Added ARIA live regions & alerts without noisy full-list re-reads: `ScoreboardCard.tsx` (`sr-only` polite score status + `role="list"`/`role="listitem"` ball pills with dynamic `aria-label` and `aria-hidden` glyphs, non-focusable), `ConnectionBadge.tsx` (`role="status" aria-live="polite"`), `BallFeed.tsx` (`sr-only` polite latest-ball announcement + `role="img" aria-label` badges), `FanChatCard.tsx` (`sr-only` polite newest-message announcement, `role="alert"` errors linked to input, `aria-busy` skeleton, `min-h-[40px]` button), `PredictionPanel.tsx` (`aria-pressed`, `role="status"`, `role="alert"`), `AskMatchCard.tsx` (`role="status"`, `role="alert"` linked to input, `min-h-[40px]` button), `LeaderboardCard.tsx` & `MyPredictionsCard.tsx` (`aria-busy`, `role="alert"`), and `LiveMatchView.tsx` (semantic `<header>`, `<nav>`, `<main>`, `<footer>`, `aria-busy`, `role="alert"`, `role="status"`).
    - Added global `:focus-visible` outlines in `client/src/app/globals.css`.
    - Added automated test `client/scripts/testBallLabels.mjs` (`npm run test:a11y`, `10/10 PASSED`).
  - **M7 Cross-Browser & Responsive Verification (2026-12-24)**:
    - `npm run test:a11y` → **10/10 PASSED**; `npx tsc --noEmit` → **PASS**; `npm run lint` → **PASS**; `npm run build` (Next.js `16.5.3` Turbopack) → **PASS**.
    - **Google Chrome (headless CDP)** → **PASS**: landmarks (`header/nav/main/footer`), `h1=1`, `h2=6`, polite live regions, valid dynamic ball-pill `aria-label`s (non-focusable), `AuthModal` initial focus (`#auth-email`), `Tab`/`Shift+Tab` trap (10× each), `320×568` modal fits (`288×352`, no overflow), `Escape` closes & restores focus to `"Sign In"`.
    - **Microsoft Edge (headless CDP)** → **PASS**: same full verification including live Socket.IO pill updates (`["Dot ball, no run", "Four runs", "2 runs scored"]`).
    - **6 Viewports checked (Chrome & Edge)**: `320×568`, `375×812`, `430×932`, `768×1024`, `1366×768`, `1920×1080` → **0 horizontal overflow on all 6 viewports in both browsers**.
    - **Not tested**: Firefox (not installed on this machine) and manual NVDA/JAWS/VoiceOver audio playback.
  - **Bonus — Voice-Enabled Ask the Match (2026-12-24)**:
    - Created `client/src/services/speech.ts` (typed `SpeechRecognition`/`webkitSpeechRecognition` + `SpeechSynthesis` detection, error mapper, `mergeTranscript`) and `client/scripts/testSpeech.mjs` (`npm run test:speech`, **3/3 PASSED**).
    - Upgraded `client/src/components/AskMatchCard.tsx` with a single unified ChatGPT-style composer (`textarea` + inside mic & send buttons), reusing the existing `runAsk` handler and `POST /api/matches/:id/ask` endpoint (zero backend changes, zero new dependencies).
    - `npm run test:a11y` → **10/10 PASSED**; `npx tsc --noEmit` → **PASS**; `npm run lint` → **PASS**; `npm run build` → **PASS**.
    - **Headless Chrome & Microsoft Edge E2E (CDP w/ injected mock SpeechRecognition/SpeechSynthesis + live backend/Gemini)** → **BOTH PASS**: unified composer structure & placeholder, mic start/listening banner, transcription inserted without auto-submit, user edit + mic stop, permission-denied error handling, live Gemini answers via both voice+Send and `Shift+Enter`/Enter, TTS play/switch-cancel/stop, `320×568` zero horizontal overflow, and unsupported-browser graceful fallback.
    - **Production note**: Web Speech API requires HTTPS (secure context) in production, user microphone permission, and is not supported uniformly across all browsers (notably Firefox desktop); text input remains the universal fallback.
    - **Day 4, Phase 2 Critical Fixes & Test Reliability (2026-12-24)**:
      - Added `type: "ball"` to Socket.IO `ball` event payload in `server/src/realtime/socketServer.js` (`broadcastBall`) and added strict `payload.type === "ball"` + positive-integer `seq` assertions in `server/src/scripts/loadTestSocket.js`.
      - Created shared `server/src/utils/cors.js` (`getAllowedOrigins`, `createCorsOriginValidator`) supporting single and comma-separated trimmed `CLIENT_URL` origins, allowing requests without `Origin`, and rejecting unapproved origins without wildcard+credentials. Wired into both `server/src/app.js` and `server/src/realtime/socketServer.js`.
      - Fixed flaky `server/src/scripts/testReplay.js:291` by awaiting the `simulateNextDelivery` promise (polling only until the loopback socket packet arrives, no fixed 400ms sleep) — verified **3/3 consecutive clean `7/7` runs**.
      - Added lightweight in-memory per-IP rate limiting to `POST /api/matches/:id/ask` in `server/src/controllers/askController.js` reusing `createRollingRateLimiter` (**10 requests / 60s** configurable via `ASK_RATE_LIMIT_MAX` / `ASK_RATE_LIMIT_WINDOW_MS`, returns `429` + `Retry-After` before calling MongoDB/Gemini, `app.set("trust proxy", 1)` for proxy client IPs; single-instance MVP scope). Added step 6 in `server/src/scripts/testAskMatch.js`.
      - Aligned `AI_COMMENTARY_TIMEOUT_MS=10000` in `server/.env` and `server/.env.example`, and bumped `DEFAULT_TIMEOUT_MS` to `10000` in `server/src/services/aiCommentaryService.js`.
      - **Verification (`2026-12-24`)**: `testCors.js` **3/3**, `test:ws` **8/8** (`50/50` in `74ms`, `type="ball"` valid, `min=1ms avg=3.74ms p95=6ms max=11ms`, manual `max=4ms`), `test:replay` **3× `7/7`**, `test:commentary` **6/6** (sim `222ms` vs `700ms` AI), `test:ask` **6/6** (+ live HTTP `200`), `test:chat` **9/9** (note: transient live Gemini `provider_http_503` on criticism check failed safely with `moderation_unavailable`; threat blocked as `threat`), `test:predictions` **10/10**, `test:leaderboard` **5/5**, `client/` `tsc` / `eslint` / `next build` **PASS**.
    - **Day 4, Phase 3 Full Green Verification (2026-12-24, branch `phase2-critical-fixes`, commit `e64f088`)**:
      - **Backend (`8/8` suites exit `0` + CORS `3/3`)**: `test:predictions` **10/10**, `test:leaderboard` **5/5**, `test:chat` **9/9** (+ live Gemini criticism `allowed=true, safe` / threat `allowed=false, threat`), `test:gemini` **4/4** (live HTTP `200`, `"OK"`, `807ms`), `test:commentary` **6/6** (sim `221ms` vs `700ms` AI), `test:ask` **6/6** (+ live HTTP `200` + `10/60s` per-IP rate limit), `test:replay` **7/7**, `test:ws` **8/8** (`50/50` clients in `126ms`, `250/250` delivered, `type="ball"` & int `seq` valid, `0` missing/dup/out-of-order, `payload=565B`, `broadcast→client` `min=2ms avg=6.06ms p95=9ms max=9ms`, `persist→client` `min=93ms avg=207.06ms p95=418ms max=419ms`, ack RTT `8.26–9.9ms`, replay `[113,114]`, manual simulate `50/50` `max=9ms`), `testCors.js` **3/3**.
      - **Frontend (`5/5` checks exit `0`)**: `npx tsc --noEmit` **PASS**, `npm run lint` **PASS**, `npm run build` (Next.js `16.5.3` Turbopack) **PASS**, `npm run test:a11y` **10/10**, `npm run test:speech` **3/3**.
      - **Two-Session Headless Chrome E2E (`e2ePhase3.mjs`, separate Admin + Fan profiles)**:
        - Live Match dual-session sync (`A:119->120`, `F:119->120`): **PASS**.
        - Auth & RBAC (UI signup/login independent profiles, fan `403`, admin `201` on `/simulate`): **PASS**.
        - Disconnect/Reconnect catch-up (`121` → `>=124`, `0` duplicates across `124` rows): **PASS**.
        - Predictions (`demo` near end `inn=2, ov=19.2`): server returned `409` locked as expected.
        - Fan Chat blocked abusive message (`422` via local pre-filter, never leaked to Admin): **PASS**.
        - **Gemini Quota Finding**: After the full backend suite + continuous `2.5s` simulator commentary (`~24` calls/min on the same free-tier key), Gemini returned **`HTTP 429` (`quota_exceeded` → `503`)** during the tail of the E2E run. Both Fan Chat (`503` fail-safe, never allowed unchecked messages) and Ask the Match (`503`) degraded cleanly while live scoreboard/WebSocket updates stayed unaffected. *(Phase 4 demo recommendation: use a higher-quota Gemini key or gate/throttle background AI commentary during idle demo periods.)*
        - Real physical microphone capture & speaker audio: **NOT TESTED** in headless mode (mocked Web Speech E2E passed previously in Chrome & Edge).
  - **Gemini + Groq Fallback & Durable MongoDB Commentary Queue (Phases A–C, 2026-12-25)**:
    - **Provider Layer (`server/src/services/ai/`)**:
      - `providers/geminiProvider.js` wraps existing `geminiService.js` (`@google/genai`, `gemini-3.5-flash-lite`) without changing Ask the Match or Chat Moderation.
      - `providers/groqProvider.js` uses zero-dependency native `fetch` to Groq's OpenAI-compatible endpoint (`GROQ_API_KEY`, `GROQ_MODEL=openai/gpt-oss-20b` default — live verified HTTP `200`, `576ms`; `llama-3.1-8b-instant` was retired/`404` on the user's account), parses `Retry-After`, redacts `GROQ_API_KEY`/`gsk_*`.
      - `commentaryProviderRouter.js` routes commentary exclusively (`COMMENTARY_PROVIDERS=gemini,groq`), falls back on `429`/`503`/5xx/timeout/network/`missing_api_key`/`invalid_api_key`, enforces per-provider circuit breakers & exponential cooldowns (`30s→60s→120s→300s` quota, `15s→30s→60s` transient), and exposes `retryAfterMs` when all providers fail.
    - **Durable Queue (`server/src/models/CommentaryJob.js` + `server/src/services/commentaryQueueWorker.js`)**:
      - Every persisted ball enqueues one durable job (unique index `uniq_commentary_ball_id` on `ballId`) with frozen single-ball `ballSnapshot` + pre-swap teams — never drops on API failure or restart.
      - Atomic `claimNextJob` reclaims expired `processing` leases (`lockedUntil: 30s`) after crashes/restarts; rolling `COMMENTARY_MAX_RPM` (`12` default) paces calls; exponential backoff (`2s→5s→15s→45s→120s`, max `5m`) respects `Retry-After`; exhausted jobs remain recoverable as `status: "failed"` (`requeueFailedJobs()`).
      - Atomic `commitAndBroadcastCommentary` updates `Ball` strictly by **`_id`** with `commentarySource: { $ne: "ai" }` and emits `ball:commentary` **only when `modifiedCount === 1`** (eliminates duplicate broadcasts & cross-cycle overwrites on `demo` resets).
      - `demoSimulator.js` cleans up stale `CommentaryJob` rows in `resetMatchCycle`; `broadcastBall` timing/payload unchanged. Ask the Match & Chat Moderation remain completely independent of `CommentaryJob`.
    - **Environment Variables (`server/.env.example`)**: `GEMINI_API_KEY`, `GEMINI_MODEL`, `GROQ_API_KEY`, `GROQ_MODEL=openai/gpt-oss-20b`, `COMMENTARY_PROVIDERS=gemini,groq`, `COMMENTARY_MAX_RPM=12`, `AI_COMMENTARY_TIMEOUT_MS=10000`, `AI_MODERATION_TIMEOUT_MS=6000`.
    - **Phase C Regression & Stress Verification (2026-12-25, branch `phase2-critical-fixes`)**:
      - Backend **9/9 suites exit `0`**: `test:providers` **8/8**, `test:queue` **9/9**, `test:commentary` **6/6** (sim `216ms` vs `700ms` AI), `test:ws` **8/8** (`50/50` clients in `73ms`, `250/250` delivered, `type="ball"` valid, `min=1ms avg=3.21ms p95=5ms max=6ms`, manual `max=6ms`), `test:predictions` **10/10**, `test:leaderboard` **5/5**, `test:chat` **9/9** (+ live Gemini criticism `safe` / threat `threat`), `test:ask` **6/6** (+ live HTTP `200`), `test:replay` **7/7**.
      - Frontend **5/5 checks exit `0`**: `tsc --noEmit` **PASS**, `eslint` **PASS**, `next build` **PASS**, `test:a11y` **10/10**, `test:speech` **3/3**.
      - Queue stress test (`testQueueStress.js`, mocked providers): 12 balls (`24/min` arrival vs `12` RPM pace → `+12 jobs/min` net backlog growth), 2-provider outage kept all 12 recoverable (`0` premature broadcasts), restored providers drained `12/12` (`gemini: 6`, `groq: 6`, `pending: 0`, `uniqueBroadcasts: 12`, `avgSimulatedGenMs: 37.5`), Ask & Moderation verified isolated (`0` jobs added).
    - **Remaining Limitations**:
      - Free-tier quotas (Gemini ~`15 RPM / 500 RPD`, Groq ~`10–30 RPM / 100–1,000 RPD, 8k TPM / 200k TPD`) cannot sustain continuous 24/7 `24 balls/min` commentary forever — backlog will accumulate at `+12 jobs/min` under sustained `24/min` arrival unless paced by a higher-quota/paid tier or idle-match pause.
      - In-memory router cooldowns, worker RPM window, and rate limiters are single-instance MVP stores (Redis needed for multi-instance horizontal scaling).
  - **Day 4 Readiness**: **All 9 backend suites, stress test, and 5 frontend checks are 100% GREEN. Ready for commit/push & Phase 4 Deployment upon approval.**
- **Known Limitations (Chat MVP)**:
  - Rolling 10s chat rate limiter is in-memory per Node process (would use Redis for multi-instance horizontal scaling).
  - Moderation now uses a two-layer pipeline: Layer 1 local fast filter (spam/keywords/leetspeak) + Layer 2 Gemini AI semantic moderation (`AI_MODERATION_TIMEOUT_MS=6000`). If Gemini is unavailable, chat fails safely with HTTP `503` (unchecked messages are never saved or broadcast).
  - Optional: add `AI_MODERATION_TIMEOUT_MS=6000` explicitly to `server/.env` to override the `6000ms` code default.
- **Known Limitations (AI Commentary & Ask the Match)**:
  - `GEMINI_API_KEY` and `GEMINI_MODEL=gemini-3.5-flash-lite` are configured in `server/.env` and routed through `@google/genai` (`geminiService.js`). Live connectivity, live Ask the Match, and live commentary (at `10s` timeout) all returned HTTP `200` with no quota issues observed.
  - **Config note**: `server/.env` currently sets `AI_COMMENTARY_TIMEOUT_MS=4000`, which is slightly below observed live `gemini-3.5-flash-lite` latencies (`4499ms`–`4749ms`); recommend increasing `AI_COMMENTARY_TIMEOUT_MS` to `8000`–`10000` so live AI commentary does not time out (commentary runs asynchronously and never blocks the simulator).
  - Because `Match` and `Ball` schemas do not store individual batter runs, bowler figures/economy, venue, toss, weather, umpires, crowd, pitch, or external historical stats, `askMatchService.js` explicitly refuses those questions before invoking the LLM.
  - `POST /api/matches/:id/ask` is currently unauthenticated (public read-only Q&A against match facts); consider adding per-IP or per-user rate limiting before public production exposure.
- Remaining modular backend files are all populated! (Frontend visual browser verification still pending Chrome remote debugging.)
