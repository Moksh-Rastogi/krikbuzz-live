const { Server } = require("socket.io");
const Match = require("../models/Match");
const Ball = require("../models/Ball");

const SOCKET_PATH = "/ws";
const NON_NEGATIVE_INT_REGEX = /^\d+$/;
const MATCH_EXISTS_CACHE_TTL_MS = 5000;
const MAX_TRACKED_EVENTS = 100;

let ioInstance = null;

// Short-lived match existence cache + in-flight dedup prevents 50 simultaneous
// handshakes from issuing 50 identical MongoDB queries.
const matchExistsCache = new Map(); // matchId -> { exists: true, expiresAt }
const matchExistsInFlight = new Map(); // matchId -> Promise<boolean>

// In-flight dedup for identical concurrent replay queries during reconnect bursts.
const replayInFlight = new Map(); // key -> Promise<Ball[]>

// Bounded rolling metrics map keyed by `${matchId}:${innings}:${seq}`
const eventMetrics = new Map();

const getAllowedOrigins = () => {
  const raw = process.env.CLIENT_URL || "http://localhost:3000";
  const origins = raw
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  return origins.length === 1 ? origins[0] : origins;
};

const getMatchRoom = (matchId) => `match:${matchId}`;

const checkMatchExists = async (matchId) => {
  const now = Date.now();
  const cached = matchExistsCache.get(matchId);
  if (cached && cached.expiresAt > now) {
    return true;
  }

  if (matchExistsInFlight.has(matchId)) {
    return matchExistsInFlight.get(matchId);
  }

  const promise = Match.exists({ _id: matchId })
    .then((doc) => {
      const exists = Boolean(doc);
      if (exists) {
        matchExistsCache.set(matchId, {
          exists: true,
          expiresAt: Date.now() + MATCH_EXISTS_CACHE_TTL_MS,
        });
      }
      return exists;
    })
    .finally(() => {
      matchExistsInFlight.delete(matchId);
    });

  matchExistsInFlight.set(matchId, promise);
  return promise;
};

const fetchReplayBalls = async (matchId, sinceSeq, innings) => {
  const key = `${matchId}:${innings || "all"}:${sinceSeq}`;
  if (replayInFlight.has(key)) {
    return replayInFlight.get(key);
  }

  const filter = {
    matchId,
    seq: { $gt: sinceSeq },
  };
  if (innings === 1 || innings === 2) {
    filter.innings = innings;
  }

  const promise = Ball.find(filter)
    .sort({ innings: 1, seq: 1 })
    .select("-__v")
    .lean()
    .finally(() => {
      replayInFlight.delete(key);
    });

  replayInFlight.set(key, promise);
  return promise;
};

const recordEventStart = ({
  matchId,
  innings,
  seq,
  roomSize,
  generatedAt,
  persistedAt,
  broadcastAt,
}) => {
  const key = `${matchId}:${innings}:${seq}`;
  if (eventMetrics.size >= MAX_TRACKED_EVENTS) {
    const oldestKey = eventMetrics.keys().next().value;
    if (oldestKey !== undefined) {
      eventMetrics.delete(oldestKey);
    }
  }

  eventMetrics.set(key, {
    key,
    matchId,
    innings,
    seq,
    roomSize,
    generatedAt,
    persistedAt,
    broadcastAt,
    persistDurationMs:
      typeof generatedAt === "number" && typeof persistedAt === "number"
        ? persistedAt - generatedAt
        : null,
    ackSocketIds: new Set(),
    ackCount: 0,
    within1000msCount: 0,
    sumAckRttMs: 0,
    minAckRttMs: null,
    maxAckRttMs: null,
    sumOneWayMs: 0,
    maxOneWayMs: null,
    oneWayCount: 0,
  });
};

const recordClientAck = (socketId, payload) => {
  if (!payload || typeof payload !== "object") {
    return;
  }

  const { matchId, innings, seq, receivedAt } = payload;
  if (
    typeof matchId !== "string" ||
    (innings !== 1 && innings !== 2) ||
    !Number.isInteger(seq) ||
    seq < 1
  ) {
    return;
  }

  const key = `${matchId}:${innings}:${seq}`;
  const entry = eventMetrics.get(key);
  if (!entry || entry.ackSocketIds.has(socketId)) {
    return;
  }

  const ackAt = Date.now();
  const rttMs = Math.max(0, ackAt - entry.broadcastAt);

  entry.ackSocketIds.add(socketId);
  entry.ackCount += 1;
  entry.sumAckRttMs += rttMs;

  if (entry.minAckRttMs === null || rttMs < entry.minAckRttMs) {
    entry.minAckRttMs = rttMs;
  }
  if (entry.maxAckRttMs === null || rttMs > entry.maxAckRttMs) {
    entry.maxAckRttMs = rttMs;
  }
  if (rttMs <= 1000) {
    entry.within1000msCount += 1;
  }

  if (typeof receivedAt === "number" && Number.isFinite(receivedAt)) {
    const oneWayMs = Math.max(0, receivedAt - entry.broadcastAt);
    entry.oneWayCount += 1;
    entry.sumOneWayMs += oneWayMs;
    if (entry.maxOneWayMs === null || oneWayMs > entry.maxOneWayMs) {
      entry.maxOneWayMs = oneWayMs;
    }
  }
};

const formatMetricEntry = (entry) => ({
  matchId: entry.matchId,
  innings: entry.innings,
  seq: entry.seq,
  roomSize: entry.roomSize,
  generatedAt: entry.generatedAt,
  persistedAt: entry.persistedAt,
  broadcastAt: entry.broadcastAt,
  persistDurationMs: entry.persistDurationMs,
  ackCount: entry.ackCount,
  within1000msCount: entry.within1000msCount,
  avgAckRttMs:
    entry.ackCount > 0
      ? Number((entry.sumAckRttMs / entry.ackCount).toFixed(2))
      : null,
  minAckRttMs: entry.minAckRttMs,
  maxAckRttMs: entry.maxAckRttMs,
  avgOneWayMs:
    entry.oneWayCount > 0
      ? Number((entry.sumOneWayMs / entry.oneWayCount).toFixed(2))
      : null,
  maxOneWayMs: entry.maxOneWayMs,
});

const getLatencyMetrics = (matchId) => {
  const list = [];
  for (const entry of eventMetrics.values()) {
    if (!matchId || entry.matchId === matchId) {
      list.push(formatMetricEntry(entry));
    }
  }
  return list;
};

const clearLatencyMetrics = () => {
  eventMetrics.clear();
  matchExistsCache.clear();
};

const initSocketServer = (httpServer) => {
  if (ioInstance) {
    return ioInstance;
  }

  const io = new Server(httpServer, {
    path: SOCKET_PATH,
    cors: {
      origin: getAllowedOrigins(),
      methods: ["GET", "POST"],
      credentials: true,
    },
    transports: ["websocket", "polling"],
    perMessageDeflate: false, // Avoid synchronous zlib CPU overhead during room fan-out
    maxHttpBufferSize: 1e5,
    pingInterval: 25000,
    pingTimeout: 20000,
    serveClient: false,
  });

  io.use(async (socket, next) => {
    try {
      const query = socket.handshake.query || {};
      const rawMatchId = query.matchId;
      const rawSince = query.since;
      const rawInnings = query.innings;

      if (typeof rawMatchId !== "string" || !rawMatchId.trim()) {
        return next(new Error("INVALID_MATCH_ID: Query parameter 'matchId' is required"));
      }
      const matchId = rawMatchId.trim();

      let since = 0;
      const hasExplicitSince =
        rawSince !== undefined && rawSince !== null && rawSince !== "";
      if (hasExplicitSince) {
        if (typeof rawSince !== "string" || !NON_NEGATIVE_INT_REGEX.test(rawSince)) {
          return next(
            new Error("INVALID_SINCE: Query parameter 'since' must be a non-negative integer")
          );
        }
        since = Number.parseInt(rawSince, 10);
        if (!Number.isSafeInteger(since)) {
          return next(new Error("INVALID_SINCE: Query parameter 'since' is out of range"));
        }
      }

      let innings = null;
      if (rawInnings !== undefined && rawInnings !== null && rawInnings !== "") {
        if (rawInnings !== "1" && rawInnings !== "2") {
          return next(new Error("INVALID_INNINGS: Query parameter 'innings' must be 1 or 2"));
        }
        innings = Number.parseInt(rawInnings, 10);
      }

      const exists = await checkMatchExists(matchId);
      if (!exists) {
        return next(new Error("MATCH_NOT_FOUND: Match does not exist"));
      }

      socket.data.matchId = matchId;
      socket.data.since = since;
      socket.data.hasExplicitSince = hasExplicitSince;
      socket.data.innings = innings;

      return next();
    } catch (error) {
      console.error(`Socket handshake error: ${error.message}`);
      return next(new Error("INTERNAL_ERROR: Failed to validate socket connection"));
    }
  });

  io.on("connection", (socket) => {
    const { matchId, since, hasExplicitSince, innings } = socket.data;
    const room = getMatchRoom(matchId);

    // Join the match room immediately before any async replay so live deliveries aren't missed.
    socket.join(room);

    socket.on("ball:ack", (payload) => {
      try {
        recordClientAck(socket.id, payload);
      } catch {
        // Ignore malformed client acks without affecting healthy sockets.
      }
    });

    socket.on("error", (error) => {
      console.warn(`Socket error (${socket.id}): ${error.message}`);
    });

    if (hasExplicitSince) {
      fetchReplayBalls(matchId, since, innings)
        .then((balls) => {
          if (!socket.connected) {
            return;
          }
          const lastSeq = balls.length > 0 ? balls[balls.length - 1].seq : since;
          socket.emit("ball:replay", {
            matchId,
            since,
            innings,
            balls,
            count: balls.length,
            lastSeq,
            replayComplete: true,
          });
          socket.emit("ball:replay:complete", {
            matchId,
            since,
            innings,
            count: balls.length,
            lastSeq,
          });
        })
        .catch((error) => {
          console.error(`Socket replay error (${socket.id}): ${error.message}`);
          if (socket.connected) {
            socket.emit("ball:replay:error", {
              matchId,
              since,
              innings,
              message: "Failed to replay missed balls",
            });
          }
        });
    }
  });

  ioInstance = io;
  return ioInstance;
};

const broadcastBall = ({
  ball,
  inningsScore,
  match,
  transitioned = null,
  generatedAt = null,
  persistedAt = null,
}) => {
  if (!ioInstance || !ball || !match) {
    return null;
  }

  const matchId = ball.matchId;
  const room = getMatchRoom(matchId);
  const roomSize = ioInstance.sockets.adapter.rooms.get(room)?.size || 0;
  const broadcastAt = Date.now();

  const payload = {
    matchId,
    seq: ball.seq,
    innings: ball.innings,
    over: ball.over,
    ball: ball.ball,
    runs: ball.runs,
    extras: ball.extras,
    extraType: ball.extraType,
    isLegal: ball.isLegal,
    wicket: ball.wicket,
    commentary: ball.commentary,
    score: {
      runs: inningsScore.runs,
      wickets: inningsScore.wickets,
      legalBalls: inningsScore.legalBalls,
      overs: inningsScore.overs,
      runRate: inningsScore.runRate,
      extras: inningsScore.extras,
      lastSeq: inningsScore.lastSeq,
    },
    currentInnings: match.currentInnings,
    status: match.status,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    target: match.target,
    result: match.result,
    transitioned,
    generatedAt,
    persistedAt,
    broadcastAt,
  };

  recordEventStart({
    matchId,
    innings: ball.innings,
    seq: ball.seq,
    roomSize,
    generatedAt,
    persistedAt,
    broadcastAt,
  });

  // Single non-blocking room broadcast for all clients watching this match.
  ioInstance.to(room).emit("ball", payload);

  return payload;
};

const broadcastChatMessage = (chatPayload) => {
  if (!ioInstance || !chatPayload || !chatPayload.matchId) {
    return null;
  }

  const room = getMatchRoom(chatPayload.matchId);
  ioInstance.to(room).emit("chat:message", chatPayload);
  return chatPayload;
};

const broadcastCommentary = (commentaryPayload) => {
  if (!ioInstance || !commentaryPayload || !commentaryPayload.matchId) {
    return null;
  }

  const room = getMatchRoom(commentaryPayload.matchId);
  ioInstance.to(room).emit("ball:commentary", commentaryPayload);
  return commentaryPayload;
};

const getSocketServer = () => ioInstance;

const getRoomClientCount = (matchId) => {
  if (!ioInstance) {
    return 0;
  }
  return ioInstance.sockets.adapter.rooms.get(getMatchRoom(matchId))?.size || 0;
};

const closeSocketServer = async () => {
  if (!ioInstance) {
    return;
  }
  const io = ioInstance;
  ioInstance = null;
  await new Promise((resolve) => io.close(() => resolve()));
};

module.exports = {
  SOCKET_PATH,
  getMatchRoom,
  initSocketServer,
  broadcastBall,
  broadcastChatMessage,
  broadcastCommentary,
  getSocketServer,
  getRoomClientCount,
  getLatencyMetrics,
  clearLatencyMetrics,
  closeSocketServer,
};
