import type { BallRecord, LiveBallEvent } from "./types";

export type ReplayBall = BallRecord | LiveBallEvent;
export type BallSource = "replay" | "live-buffered" | "live";

export interface ReplayProcessorOptions {
  initialLastSeq?: number;
  onBall: (ball: ReplayBall, source: BallSource) => void;
}

export interface ReplayProcessor {
  beginReplay: () => void;
  receiveLiveBall: (event: LiveBallEvent) => "buffered" | "processed" | "ignored";
  completeReplay: (historicalBalls: BallRecord[]) => ReplayBall[];
  reset: () => void;
  getLastSeq: (innings?: 1 | 2) => number;
  getLastSeqByInnings: () => { 1: number; 2: number };
  isReplaying: () => boolean;
}

const toInnings = (innings: number): 1 | 2 => (innings === 2 ? 2 : 1);

const getKey = (innings: 1 | 2, seq: number): string => `${innings}:${seq}`;

/**
 * Sequence-based live + replay coordinator for the browser client.
 * Mirrors `server/src/realtime/replayBuffer.js`:
 * - Buffers live `ball` events while REST or socket replay is in flight.
 * - Merges historical + buffered events, deduplicating by `(innings, seq)`.
 * - Processes strictly ascending events with `seq > lastProcessedSeq`.
 */
export const createReplayProcessor = ({
  initialLastSeq = 0,
  onBall,
}: ReplayProcessorOptions): ReplayProcessor => {
  let replaying = false;
  let liveBuffer: LiveBallEvent[] = [];
  let lastSeqByInnings: Record<1 | 2, number> = {
    1: Math.max(0, initialLastSeq),
    2: 0,
  };

  const getLastSeq = (innings?: 1 | 2): number => {
    if (innings === 1 || innings === 2) {
      return lastSeqByInnings[innings];
    }
    return lastSeqByInnings[2] > 0 ? lastSeqByInnings[2] : lastSeqByInnings[1];
  };

  const shouldProcess = (ball: ReplayBall): boolean => {
    if (!ball || typeof ball !== "object") {
      return false;
    }
    if (!Number.isInteger(ball.seq) || ball.seq < 1) {
      return false;
    }
    const inn = toInnings(ball.innings);
    return ball.seq > lastSeqByInnings[inn];
  };

  const emitIfNew = (ball: ReplayBall, source: BallSource): boolean => {
    if (!shouldProcess(ball)) {
      return false;
    }
    const inn = toInnings(ball.innings);
    lastSeqByInnings[inn] = ball.seq;
    onBall(ball, source);
    return true;
  };

  const beginReplay = (): void => {
    replaying = true;
    liveBuffer = [];
  };

  const receiveLiveBall = (
    event: LiveBallEvent
  ): "buffered" | "processed" | "ignored" => {
    if (replaying) {
      liveBuffer.push(event);
      return "buffered";
    }
    return emitIfNew(event, "live") ? "processed" : "ignored";
  };

  const completeReplay = (historicalBalls: BallRecord[]): ReplayBall[] => {
    const merged = new Map<string, { event: ReplayBall; source: BallSource }>();

    for (const ball of historicalBalls) {
      if (!ball || typeof ball !== "object") continue;
      const inn = toInnings(ball.innings);
      merged.set(getKey(inn, ball.seq), { event: ball, source: "replay" });
    }

    // Prefer live payloads when the same (innings, seq) exists in both sets.
    for (const event of liveBuffer) {
      if (!event || typeof event !== "object") continue;
      const inn = toInnings(event.innings);
      merged.set(getKey(inn, event.seq), { event, source: "live-buffered" });
    }

    const ordered = Array.from(merged.values()).sort((a, b) => {
      const innA = toInnings(a.event.innings);
      const innB = toInnings(b.event.innings);
      if (innA !== innB) return innA - innB;
      return a.event.seq - b.event.seq;
    });

    const processed: ReplayBall[] = [];
    for (const item of ordered) {
      if (emitIfNew(item.event, item.source)) {
        processed.push(item.event);
      }
    }

    liveBuffer = [];
    replaying = false;
    return processed;
  };

  const reset = (): void => {
    replaying = false;
    liveBuffer = [];
    lastSeqByInnings = { 1: 0, 2: 0 };
  };

  return {
    beginReplay,
    receiveLiveBall,
    completeReplay,
    reset,
    getLastSeq,
    getLastSeqByInnings: () => ({ ...lastSeqByInnings }),
    isReplaying: () => replaying,
  };
};
