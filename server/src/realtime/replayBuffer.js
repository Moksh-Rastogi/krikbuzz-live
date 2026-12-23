/**
 * Sequence-based live + replay coordinator for Socket.IO clients.
 *
 * Guarantees:
 * - Buffers incoming live `ball` events while historical replay is in flight.
 * - Merges historical + buffered events, deduplicates by `(innings, seq)`,
 *   and filters strictly to events with `seq > lastProcessedSeq`.
 * - Processes merged and subsequent live events in strict ascending order.
 */
const createReplayProcessor = ({
  initialLastSeq = 0,
  innings = null,
  onBall,
} = {}) => {
  if (typeof onBall !== "function") {
    throw new TypeError("onBall callback is required");
  }

  let isReplaying = false;
  let liveBuffer = [];
  const lastSeqByInnings = new Map();

  if (innings === 1 || innings === 2) {
    lastSeqByInnings.set(innings, initialLastSeq);
  } else {
    lastSeqByInnings.set(1, initialLastSeq);
    lastSeqByInnings.set(2, 0);
  }

  const getLastSeq = (inn) => {
    if (inn === 1 || inn === 2) {
      return lastSeqByInnings.get(inn) ?? 0;
    }
    if (innings === 1 || innings === 2) {
      return lastSeqByInnings.get(innings) ?? 0;
    }
    return Math.max(lastSeqByInnings.get(1) ?? 0, lastSeqByInnings.get(2) ?? 0);
  };

  const setLastSeq = (inn, seq) => {
    const prev = lastSeqByInnings.get(inn) ?? 0;
    if (seq > prev) {
      lastSeqByInnings.set(inn, seq);
    }
  };

  const shouldProcess = (event) => {
    if (!event || typeof event !== "object") {
      return false;
    }
    const evInnings = event.innings === 2 ? 2 : 1;
    if ((innings === 1 || innings === 2) && evInnings !== innings) {
      return false;
    }
    if (!Number.isInteger(event.seq) || event.seq < 1) {
      return false;
    }
    return event.seq > (lastSeqByInnings.get(evInnings) ?? 0);
  };

  const emitIfNew = (event, source) => {
    if (!shouldProcess(event)) {
      return false;
    }
    const evInnings = event.innings === 2 ? 2 : 1;
    setLastSeq(evInnings, event.seq);
    onBall(event, source);
    return true;
  };

  const beginReplay = () => {
    isReplaying = true;
    liveBuffer = [];
  };

  const receiveLiveBall = (event) => {
    if (isReplaying) {
      liveBuffer.push(event);
      return "buffered";
    }
    return emitIfNew(event, "live") ? "processed" : "ignored";
  };

  const completeReplay = (historicalBalls = []) => {
    const merged = new Map();

    for (const ball of historicalBalls) {
      if (!ball || typeof ball !== "object") {
        continue;
      }
      const evInnings = ball.innings === 2 ? 2 : 1;
      const key = `${evInnings}:${ball.seq}`;
      merged.set(key, { event: ball, source: "replay" });
    }

    // Prefer live payload when the same (innings, seq) exists in both sets.
    for (const ball of liveBuffer) {
      if (!ball || typeof ball !== "object") {
        continue;
      }
      const evInnings = ball.innings === 2 ? 2 : 1;
      const key = `${evInnings}:${ball.seq}`;
      merged.set(key, { event: ball, source: "live-buffered" });
    }

    const ordered = [...merged.values()].sort((a, b) => {
      const innA = a.event.innings === 2 ? 2 : 1;
      const innB = b.event.innings === 2 ? 2 : 1;
      if (innA !== innB) {
        return innA - innB;
      }
      return a.event.seq - b.event.seq;
    });

    const processed = [];
    for (const item of ordered) {
      if (emitIfNew(item.event, item.source)) {
        processed.push(item.event);
      }
    }

    liveBuffer = [];
    isReplaying = false;

    return processed;
  };

  const getState = () => ({
    isReplaying,
    bufferedCount: liveBuffer.length,
    lastSeqByInnings: Object.fromEntries(lastSeqByInnings),
  });

  return {
    beginReplay,
    receiveLiveBall,
    completeReplay,
    getLastSeq,
    getState,
  };
};

module.exports = { createReplayProcessor };
