import { io, type Socket } from "socket.io-client";
import { getWsBaseUrl } from "./matchApi";
import type {
  BallCommentaryEvent,
  ChatMessage,
  ConnectionState,
  LiveBallEvent,
  ReplayCompletePayload,
  ReplayErrorPayload,
  ReplayPayload,
} from "./types";

export const SOCKET_PATH = "/ws";

export interface MatchSocketHandlers {
  matchId: string;
  getSyncCursor: () => { since: number; innings: 1 | 2 };
  onStateChange: (state: ConnectionState, detail?: string) => void;
  onBall: (event: LiveBallEvent) => void;
  onReplayStart: () => void;
  onReplay: (payload: ReplayPayload) => void;
  onReplayComplete: (payload: ReplayCompletePayload) => void;
  onReplayError: (payload: ReplayErrorPayload) => void;
  onChatMessage?: (message: ChatMessage) => void;
  onBallCommentary?: (event: BallCommentaryEvent) => void;
}

export interface MatchSocketClient {
  socket: Socket;
  disconnect: () => void;
  reconnect: () => void;
}

export const createMatchSocket = ({
  matchId,
  getSyncCursor,
  onStateChange,
  onBall,
  onReplayStart,
  onReplay,
  onReplayComplete,
  onReplayError,
  onChatMessage,
  onBallCommentary,
}: MatchSocketHandlers): MatchSocketClient => {
  const initialCursor = getSyncCursor();

  const socket = io(getWsBaseUrl(), {
    path: SOCKET_PATH,
    query: {
      matchId,
      since: String(initialCursor.since),
      innings: String(initialCursor.innings),
    },
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  });

  const refreshHandshakeQuery = () => {
    const cursor = getSyncCursor();
    socket.io.opts.query = {
      matchId,
      since: String(cursor.since),
      innings: String(cursor.innings),
    };
  };

  onStateChange("connecting");

  socket.on("connect", () => {
    onReplayStart();
    onStateChange("connected");
  });

  socket.on("ball", (event: LiveBallEvent) => {
    const receivedAt = Date.now();
    // Non-blocking latency ack for server telemetry.
    socket.emit("ball:ack", {
      matchId: event.matchId,
      innings: event.innings,
      seq: event.seq,
      receivedAt,
    });
    onBall(event);
  });

  socket.on("ball:replay", (payload: ReplayPayload) => {
    onReplay(payload);
  });

  socket.on("ball:replay:complete", (payload: ReplayCompletePayload) => {
    onReplayComplete(payload);
  });

  socket.on("ball:replay:error", (payload: ReplayErrorPayload) => {
    onReplayError(payload);
  });

  if (onChatMessage) {
    socket.on("chat:message", (message: ChatMessage) => {
      onChatMessage(message);
    });
  }

  if (onBallCommentary) {
    socket.on("ball:commentary", (event: BallCommentaryEvent) => {
      onBallCommentary(event);
    });
  }

  socket.on("disconnect", (reason) => {
    if (reason === "io client disconnect") {
      onStateChange("disconnected", "Disconnected manually");
    } else {
      refreshHandshakeQuery();
      onStateChange("reconnecting", "Connection lost. Reconnecting...");
    }
  });

  socket.io.on("reconnect_attempt", () => {
    refreshHandshakeQuery();
    onStateChange("reconnecting", "Reconnecting to live feed...");
  });

  socket.io.on("reconnect_failed", () => {
    onStateChange("error", "Unable to reconnect to live server");
  });

  socket.on("connect_error", (err) => {
    if (socket.active) {
      refreshHandshakeQuery();
      onStateChange("reconnecting", err.message || "Retrying connection...");
    } else {
      onStateChange("error", err.message || "Connection rejected");
    }
  });

  const disconnect = () => {
    socket.disconnect();
  };

  const reconnect = () => {
    refreshHandshakeQuery();
    onReplayStart();
    onStateChange("connecting");
    socket.connect();
  };

  return {
    socket,
    disconnect,
    reconnect,
  };
};
