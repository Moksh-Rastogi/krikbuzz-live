# krikbuzz-live

Project workspace containing the `client` and `server` applications.

## Structure

- `client/` — Next.js frontend application (`src/app`, `src/components`, `src/services`)
- `server/` — Express/Mongoose backend application (`src/config`, `src/models`, `src/controllers`, `src/routes`, `src/middleware`, `src/services`, `src/simulator`, `src/utils`)
- `PROJECT_CONTEXT.md` — Project overview and context notes

## Setup

### Client

```bash
cd client
npm run dev
```

### Server

Configure environment variables in `server/.env` before starting the backend (scripts to be added).
