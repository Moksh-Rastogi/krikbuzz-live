# Krikbuzz Live

Full-stack live cricket scoring and ball-by-ball replay platform built with **Next.js (TypeScript)** and **Node.js / Express / MongoDB (Mongoose)**.

---

## Day 1 Progress Summary

### Completed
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
  - Replaced fail-fast lock with a per-match FIFO async mutex (`withMatchLock`) so admin manual simulation queues cleanly alongside the live auto-simulator instead of returning `409` (background ticks skip cleanly if busy).
  - Fixed edge cases: malformed JSON → `400`, non-ObjectId JWT → `401`, whitespace-only password → `400`, `?since=` integer overflow → `400`, and safe server error handling.
- **Git Cleanup**: Removed nested `client/.git` repository and converted `client/` from an embedded gitlink (`160000`) into normal tracked files.

### Upcoming
- WebSockets / Socket.IO real-time broadcasting
- Frontend UI, live scoreboard, commentary feed, and authentication in `client/`

---

## Project Structure

```text
krikbuzz-live/
├── client/
│   ├── src/
│   │   ├── app/
│   │   ├── components/
│   │   └── services/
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
│   │   ├── routes/
│   │   │   ├── authRoutes.js
│   │   │   ├── health.routes.js
│   │   │   └── matchRoutes.js
│   │   ├── scripts/
│   │   │   └── seedAdmin.js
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

*(Optional: `SIMULATOR_INTERVAL_MS` to customize the demo simulator interval, capped at `3000`ms.)*

### 2. Run the Backend (`server/`)

```bash
cd server
npm install
npm run seed:admin   # optional: creates admin account if not present
npm run dev          # development (nodemon src/server.js)
# or: npm start      # production (node src/server.js)
```

Server runs on `http://localhost:5000`. On startup it connects to MongoDB, ensures the `demo` match exists, and starts the live demo simulator.

### 3. Run the Frontend (`client/`)

```bash
cd client
npm install
npm run dev
```

Frontend runs on `http://localhost:3000`.

---

## API Reference

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/health` | Public | Returns `200` `{"status":"ok"}` |
| `POST` | `/api/auth/signup` | Public | Creates a `fan` account (`201` / `400` / `409`) |
| `POST` | `/api/auth/login` | Public | Returns `200` `{ token, user: { name, email, role } }` (`400` / `401`) |
| `GET` | `/api/matches` | Public | Returns `{ matches: [...] }` with scores derived from `Ball` records |
| `GET` | `/api/matches/:id/balls?since=:seq` | Public | Replays stored balls with `seq > since` ascending (`{ balls: [...] }`; optional `&innings=1\|2`) |
| `POST` | `/api/matches/:id/simulate` | Bearer JWT + `admin` | Triggers next delivery and returns `201` `{ message, ball, score, match, transitioned }` |

---

## Verification (Day 1)

All backend modules were tested against live MongoDB Atlas:
- Authentication & RBAC suite: **14/14 passed**
- `Match` & `Ball` models, unique index & idempotency suite: **11/11 passed**
- Live demo simulator suite: **7/7 passed**
- Matches & replay API suite: **15/15 passed**
- Full backend audit suite (post-fixes): **12/12 passed**
- Auto + manual simulation concurrency suite: **4/4 passed** (all consecutive and concurrent burst manual calls returned `201` with contiguous `seq` numbers)
- Client: `tsc --noEmit`, `eslint`, and `next dev` verified (production `next build` requires internet access for `next/font/google`)

See [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) for detailed implementation notes and verification history.
