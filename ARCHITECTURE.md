# Krikbuzz Live — Architecture

This document describes the system architecture, data model, core execution flows, and engineering trade-offs for **Krikbuzz Live**.

---

## 1. System Architecture Diagram

```mermaid
flowchart LR
    subgraph Client["Frontend (Next.js 16 + TypeScript)"]
        UI["LiveMatchView (Scoreboard, BallFeed, Predictions, Leaderboard, FanChat, AskMatch)"]
        Voice["Web Speech API (STT + TTS)"]
        RB_C["Replay Buffer (seq dedup & ordering)"]
    end

    subgraph Server["Backend (Node.js + Express 5 + Socket.IO)"]
        REST["REST API (/api/*) + CORS + trust proxy"]
        AUTH["Auth Middleware (protect / adminOnly)"]
        RL["In-Memory Rolling Rate Limiters\n(Chat: 5/10s user | Ask: 10/60s IP)"]
        LOCK["Per-Match FIFO Mutex (withMatchLock)"]
        SIM["Demo Simulator (2.5s cadence)"]
        WS["Socket.IO Server (path: /ws, room: match:id)"]
        SCORE["Scoreboard & Prediction Scoring Services"]
        MOD["Moderation Service\n(Local pre-filter + Gemini JSON)"]
        ASK["Ask the Match Service\n(Fact retrieval + grounding)"]
        QUEUE["Durable Commentary Queue Worker\n(lease claim, RPM pacing, backoff)"]
        ROUTER["Commentary Provider Router\n(circuit breaker & cooldowns)"]
    end

    subgraph Data["Persistence"]
        DB["MongoDB Atlas (Mongoose 9)\nUser | Match | Ball | Prediction | Chat | CommentaryJob"]
    end

    subgraph AI["External LLM Providers (Backend-Only)"]
        GEM["Google Gemini (@google/genai)\ngemini-3.5-flash-lite"]
        GROQ["Groq (OpenAI-compatible fetch)\nopenai/gpt-oss-20b"]
    end

    Voice --> UI
    UI <-->|HTTPS JSON / Bearer JWT| REST
    UI <-->|WebSocket / Polling| WS
    WS --> RB_C

    REST --> AUTH
    REST --> RL
    REST --> SCORE
    REST --> LOCK
    REST --> MOD
    REST --> ASK

    SIM --> LOCK
    LOCK -->|1. Persist Ball| DB
    LOCK -->|2. Immediate Broadcast type=ball| WS
    LOCK -->|3. Score completed over| SCORE
    LOCK -->|4. Enqueue async job| DB

    WS <-->|Match exists cache + replay query| DB
    SCORE <--> DB
    MOD -->|Layer 2 semantic check| GEM
    ASK -->|Retrieve facts first| DB
    ASK --> GEM

    QUEUE <-->|Claim / Retry / Commit by Ball._id| DB
    QUEUE --> ROUTER
    ROUTER -->|Primary| GEM
    ROUTER -->|Fallback on 429/503/timeout/network| GROQ
    QUEUE -->|Emit ball:commentary once| WS
```

---

## 2. Data Model (MongoDB / Mongoose 9)

All collections live in a single MongoDB Atlas database (`krikbuzz-live`). API keys and password hashes are never returned in API responses.

### Collections & Indexes

| Collection / Model | Primary Key & Key Fields | Indexes & Constraints | Purpose |
| --- | --- | --- | --- |
| **`users`** (`User`) | `_id` (ObjectId), `name`, `email` (lowercase), `password` (`select: false`, bcrypt 10 rounds), `role` (`"fan" \| "admin"`, default `"fan"`), `timestamps` | Unique index on `email` (`email_1`) | Accounts & server-enforced RBAC. `toJSON` strips `password` and `__v`. |
| **`matches`** (`Match`) | `_id` (`String`, e.g. `"demo"`), `title`, `format`, `oversPerInnings`, `teams.teamA/teamB`, `status` (`upcoming\|live\|paused\|completed`), `currentInnings` (`1\|2`), `battingTeam`, `bowlingTeam`, `score` (`runs, wickets, legalBalls`), `target`, `result`, `timestamps` | Primary `_id` (`String`) | Match metadata, current innings state, and match lifecycle. |
| **`balls`** (`Ball`) | `_id` (ObjectId), `matchId` (ref `Match`), `innings` (`1\|2`), `seq` (int >= 1), `over` (0-indexed int), `ball` (`0..6`), `runs`, `extras`, `extraType` (`none\|wide\|no_ball\|bye\|leg_bye\|penalty`), `isLegal`, `wicket` (`isWicket, kind, playerOut, fielder`), `commentary`, `commentarySource` (`fallback\|pending\|ai`), `timestamps` | **Unique compound** `uniq_match_innings_seq` on `{ matchId: 1, innings: 1, seq: 1 }` | Authoritative append-only delivery log. Schema validation prevents illegal extras (`wide`, `no_ball`) from having `isLegal: true`. |
| **`predictions`** (`Prediction`) | `_id` (ObjectId), `userId` (ref `User`), `matchId`, `innings` (`1\|2`), `over` (0-indexed int), `bucket` (`"0-5" \| "6-10" \| "11+"`), `points` (`0\|3\|10`), `status` (`"pending" \| "scored"`), `actualRuns`, `actualBucket`, `scoredAt`, `timestamps` | **Unique compound** `uniq_user_match_innings_over` on `{ userId: 1, matchId: 1, innings: 1, over: 1 }`; query index `idx_match_innings_over_status` | One prediction per fan per match/innings/over; scored idempotently on over completion. |
| **`chats`** (`Chat`) | `_id` (ObjectId), `matchId`, `userId`, `username`, `role`, `message` (max `300` chars), `timestamps` | `idx_chat_match_created`; `idx_chat_match_user_created` | Only accepted (post-moderation) fan chat messages. |
| **`commentaryjobs`** (`CommentaryJob`) | `_id` (ObjectId), `ballId` (unique ref `Ball`), `matchId`, `innings`, `seq`, `ballSnapshot` (frozen single-ball data + pre-swap teams), `status` (`pending\|processing\|completed\|failed`), `attempts`, `maxAttempts` (`6`), `nextRetryAt`, `lockedUntil`, `provider`, `model`, `generatedCommentary`, `lastError`, `timestamps` | **Unique** `uniq_commentary_ball_id` on `{ ballId: 1 }`; claim index `idx_commentary_claim`; `idx_commentary_match` | Durable queue guaranteeing at most one commentary job and one committed AI commentary per `Ball._id`, safe across crashes and `demo` resets. |

### Score Derivation

Match scores (`runs`, `wickets`, `legalBalls`, `overs`, `runRate`, `extras`) are derived from persisted `Ball` records via MongoDB aggregation (`scoreboardService.js`), never trusted from client state. Wides and no-balls add runs/extras without incrementing `legalBalls` or advancing the over.

---

## 3. Core Flows

### A. Live Delivery & Persist-Before-Broadcast
1. Either the automatic demo simulator (`2.5s` cadence) or an admin calling `POST /api/matches/:id/simulate` acquires the per-match FIFO mutex (`withMatchLock`).
2. The next delivery is persisted to MongoDB (`balls`) first, enforcing `uniq_match_innings_seq`.
3. Immediately after persistence, the server executes a single non-blocking `io.to("match:<id>").emit("ball", payload)` containing `type: "ball"`, integer `seq`, scoreboard snapshot, and timestamps (`generatedAt`, `persistedAt`, `broadcastAt`).
4. Clients acknowledge receipt via non-blocking `ball:ack` for server-side RTT telemetry (no per-client DB queries).
5. Completed over predictions are scored idempotently (`status: "pending"` conditional update).
6. A durable `CommentaryJob` is enqueued asynchronously using the exact `Ball._id` and a frozen single-ball snapshot.

### B. Reconnect Replay (Zero Gaps / Zero Duplicates)
1. Client connects to `/ws?matchId=demo&since=<lastSeq>` (and optional `innings`).
2. Server validates query parameters and `Match.exists` (backed by a `5s` TTL cache + in-flight deduplication).
3. Server **joins the match room before** querying MongoDB so live balls generated during replay are captured.
4. Server emits `ball:replay` (ascending `{ innings: 1, seq: 1 }`) followed by `ball:replay:complete` (or `ball:replay:error`).
5. On the client, `createReplayProcessor` buffers incoming live `ball` events until replay completes, merges and deduplicates by `(innings, seq)`, and applies strictly ascending `seq > lastProcessedSeq`.

### C. Fan Chat Moderation (Fail-Closed)
1. Authenticate Bearer JWT (`protect`).
2. Sanitize and validate message text (accepts `{ text }` or `{ message }`, max `300` chars).
3. Enforce rolling sliding-window rate limit: **5 messages / 10s per user** (`429` + `Retry-After`).
4. **Layer 1 (local pre-filter)**: reject obvious spam, blocked terms, and leetspeak immediately (`422`) without burning LLM quota.
5. **Layer 2 (Gemini AI semantic moderation)**: structured JSON (`{ allowed, category, reason, confidence }`) checked within `AI_MODERATION_TIMEOUT_MS` (`6000ms`). Blocks subtle abuse (`422`) while permitting legitimate cricket criticism.
6. **Fail-closed safety**: if Gemini times out, hits quota, or returns malformed JSON, return **`503`** — never save or broadcast an unchecked message.
7. Save accepted messages to `chats` and broadcast `chat:message` to `match:<id>`.

### D. Durable AI Commentary Queue (Gemini + Groq Fallback)
1. Worker polls every `1s`, atomically claiming `pending` (or lease-expired `processing`) jobs via `findOneAndUpdate`.
2. Respects rolling `COMMENTARY_MAX_RPM` (`12` default) so commentary cannot burst-starve provider quotas.
3. `commentaryProviderRouter.js` calls **Gemini** first (`gemini-3.5-flash-lite`) and automatically falls back to **Groq** (`openai/gpt-oss-20b`) on `429`, `503`, timeout, network, or invalid/missing key errors, tracking per-provider circuit breakers and exponential cooldowns (`Retry-After` respected).
4. Generated text is grounded exclusively in `ballSnapshot` and checked against a contradiction/hallucination validator.
5. Commits strictly by `Ball._id` with filter `commentarySource: { $ne: "ai" }`; emits `ball:commentary` **only** when `modifiedCount === 1` so retries or crashes cannot duplicate broadcasts or overwrite reset `demo` cycles.
6. Exhausted jobs stay recoverable as `status: "failed"` rather than silently substituting fabricated commentary.

### E. Ask the Match (Grounded Q&A + Voice)
1. Per-IP rolling rate limit (`10` requests / `60s`, `429` + `Retry-After`, `trust proxy` enabled for Render/reverse proxies).
2. Validates question (`1..300` chars), resolves dynamic team names (`match.teams`) and generic terms (`the batting team`, `bowling side`, etc.), and parses explicit or relative overs (`last completed over`, `previous over`).
3. Computes authoritative stats from persisted `Ball` documents; refuses empty matches, unbowled overs, unknown teams, and unsupported question types **without calling Gemini**.
4. Frontend (`AskMatchCard`) uses a single unified composer supporting keyboard typing and Web Speech API (`SpeechRecognition` STT never auto-submits; manual `SpeechSynthesis` TTS Listen/Stop).

---

## 4. Key Trade-Offs & Limitations

| Decision | Trade-Off Chosen | Why / Path to Scale |
| --- | --- | --- |
| **Single-server runtime** (in-memory mutex, rate limiters, circuit breakers, Socket.IO room state) | Fast, zero extra infrastructure, minimal latency (`<10ms` localhost broadcast for 50 clients) | Fits single-instance hackathon MVP. Multi-instance horizontal scaling would add Redis (Socket.IO adapter, distributed locks, shared rate limits, shared circuit breaker state). |
| **MongoDB durable queue (`CommentaryJob`)** instead of Redis/BullMQ | Reuses existing Atlas persistence, survives restarts, enforces unique `ballId` atomically | Slightly higher polling overhead (`1s` tick), easily handled at hackathon volume. Could move to BullMQ/SQS at high match concurrency. |
| **`COMMENTARY_MAX_RPM=12` vs `24 balls/min` demo cadence** | Protects free-tier API quotas from burst exhaustion while queuing every single ball durably | Under continuous 24/7 free-tier simulation, pending backlog grows (`+12 jobs/min`) instead of dropping jobs or faking commentary. Raising `COMMENTARY_MAX_RPM` on paid tiers or pausing idle simulation eliminates backlog. |
| **Fail-closed chat moderation (`503` on AI failure)** | Never lets abusive/unchecked messages reach users during provider outages | Slightly lower chat availability when Gemini quota is exhausted; adding Groq fallback to moderation/Ask would improve uptime. |
| **Groq fallback scoped to commentary first** | Solved the highest-volume workload (`24 balls/min`) without widening scope across already-verified chat/Ask paths | Ask the Match and moderation currently use Gemini only; extending the router to them is a straightforward follow-up. |
| **0-indexed `over` in DB, 1-indexed in UI** | Clean arithmetic (`Math.floor(legalBalls / 6)`) matching API contract `{ innings, over, bucket }` | Requires consistent formatting in UI/Ask responses so users see "Over 1" while APIs exchange `over: 0`. |
| **Browser Web Speech API for Voice Ask** | Zero backend audio pipeline, zero new dependencies, transcript stays editable before submit | Requires HTTPS (or `localhost`) and microphone permission; Firefox desktop lacks default `SpeechRecognition` support and gracefully falls back to text input. |
| **Fail-fast MongoDB startup (`exit 1`)** | Prevents Render/orchestrators from marking an unconnected server as healthy | Requires MongoDB Atlas egress/credentials to be correctly configured before startup succeeds. |

---

## 5. Deployment Topology

- **Backend**: Render Web Service (`server/`), binds `0.0.0.0:$PORT`, `trust proxy` = `1`, `GET /api/health` health check, graceful shutdown stops simulator, commentary worker, and Socket.IO.
- **Frontend**: Vercel (`client/`, Next.js App Router over **HTTPS**, enabling Web Speech API mic capture), configured via `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_WS_URL` (no `/api` or `/ws` suffix).
- **Database**: MongoDB Atlas with compound unique indexes (`email_1`, `uniq_match_innings_seq`, `uniq_user_match_innings_over`, `uniq_commentary_ball_id`).
- **CORS**: Single shared origin validator (`server/src/utils/cors.js`) reads comma-separated `CLIENT_URL` for both Express REST and Socket.IO `/ws`.
