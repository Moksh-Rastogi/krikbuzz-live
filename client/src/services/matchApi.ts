import type {
  AskMatchResponse,
  BallRecord,
  ChatHistoryResponse,
  LeaderboardResponse,
  MatchSummary,
  MyPredictionsResponse,
  SendChatResponse,
  SubmitPredictionInput,
  SubmitPredictionResponse,
} from "./types";

const DEFAULT_API_URL = "http://localhost:5000";

export const getApiBaseUrl = (): string => {
  const configured = process.env.NEXT_PUBLIC_API_URL;
  return (configured && configured.trim() ? configured.trim() : DEFAULT_API_URL).replace(
    /\/+$/,
    ""
  );
};

export const getWsBaseUrl = (): string => {
  const configured = process.env.NEXT_PUBLIC_WS_URL;
  if (configured && configured.trim()) {
    return configured.trim().replace(/\/+$/, "");
  }
  return getApiBaseUrl();
};

const parseJsonOrThrow = async <T>(response: Response, fallbackMessage: string): Promise<T> => {
  if (!response.ok) {
    let message = fallbackMessage;
    try {
      const body = (await response.json()) as { message?: string; error?: string };
      if (body.message || body.error) {
        message = body.message || body.error || fallbackMessage;
      }
    } catch {
      // keep fallback message
    }
    throw new Error(message);
  }

  return (await response.json()) as T;
};

export const fetchMatches = async (signal?: AbortSignal): Promise<MatchSummary[]> => {
  const res = await fetch(`${getApiBaseUrl()}/api/matches`, {
    method: "GET",
    cache: "no-store",
    signal,
  });

  const data = await parseJsonOrThrow<{ matches: MatchSummary[] }>(
    res,
    "Failed to load matches"
  );
  return Array.isArray(data.matches) ? data.matches : [];
};

export const fetchMatchById = async (
  matchId: string,
  signal?: AbortSignal
): Promise<MatchSummary> => {
  const matches = await fetchMatches(signal);
  const found = matches.find((m) => m._id === matchId || m.id === matchId);
  if (!found) {
    throw new Error(`Match "${matchId}" was not found`);
  }
  return found;
};

export const fetchMatchBalls = async (
  matchId: string,
  since = 0,
  innings?: 1 | 2,
  signal?: AbortSignal
): Promise<BallRecord[]> => {
  const params = new URLSearchParams({ since: String(since) });
  if (innings === 1 || innings === 2) {
    params.set("innings", String(innings));
  }

  const res = await fetch(
    `${getApiBaseUrl()}/api/matches/${encodeURIComponent(matchId)}/balls?${params.toString()}`,
    {
      method: "GET",
      cache: "no-store",
      signal,
    }
  );

  const data = await parseJsonOrThrow<{ balls: BallRecord[] }>(
    res,
    "Failed to load ball history"
  );
  return Array.isArray(data.balls) ? data.balls : [];
};

export const fetchMatchLeaderboard = async (
  matchId: string,
  signal?: AbortSignal
): Promise<LeaderboardResponse> => {
  const res = await fetch(
    `${getApiBaseUrl()}/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    {
      method: "GET",
      cache: "no-store",
      signal,
    }
  );

  const data = await parseJsonOrThrow<LeaderboardResponse>(
    res,
    "Failed to load leaderboard"
  );
  return {
    matchId: data.matchId || matchId,
    leaderboard: Array.isArray(data.leaderboard) ? data.leaderboard : [],
  };
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export const submitPrediction = async (
  matchId: string,
  payload: SubmitPredictionInput,
  token: string
): Promise<SubmitPredictionResponse> => {
  const res = await fetch(
    `${getApiBaseUrl()}/api/matches/${encodeURIComponent(matchId)}/predictions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    }
  );

  if (!res.ok) {
    let message = "Failed to submit prediction";
    try {
      const body = (await res.json()) as { message?: string; error?: string };
      message = body.message || body.error || message;
    } catch {
      // keep fallback
    }
    throw new ApiError(res.status, message);
  }

  return (await res.json()) as SubmitPredictionResponse;
};

export const fetchMyPredictions = async (
  matchId: string,
  token: string,
  signal?: AbortSignal
): Promise<MyPredictionsResponse> => {
  const res = await fetch(
    `${getApiBaseUrl()}/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
      signal,
    }
  );

  if (!res.ok) {
    let message = "Failed to load your predictions";
    try {
      const body = (await res.json()) as { message?: string; error?: string };
      message = body.message || body.error || message;
    } catch {
      // keep fallback
    }
    throw new ApiError(res.status, message);
  }

  const data = (await res.json()) as MyPredictionsResponse;
  return {
    matchId: data.matchId || matchId,
    matchTitle: data.matchTitle || matchId,
    predictions: Array.isArray(data.predictions) ? data.predictions : [],
  };
};

export const fetchChatHistory = async (
  matchId: string,
  token: string,
  limit = 50,
  signal?: AbortSignal
): Promise<ChatHistoryResponse> => {
  const params = new URLSearchParams({ limit: String(limit) });
  const res = await fetch(
    `${getApiBaseUrl()}/api/matches/${encodeURIComponent(matchId)}/chat?${params.toString()}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
      signal,
    }
  );

  if (!res.ok) {
    let message = "Failed to load chat history";
    try {
      const body = (await res.json()) as { message?: string; error?: string };
      message = body.message || body.error || message;
    } catch {
      // keep fallback
    }
    throw new ApiError(res.status, message);
  }

  const data = (await res.json()) as ChatHistoryResponse;
  return {
    matchId: data.matchId || matchId,
    messages: Array.isArray(data.messages) ? data.messages : [],
  };
};

export const sendChatMessage = async (
  matchId: string,
  message: string,
  token: string
): Promise<SendChatResponse> => {
  const res = await fetch(
    `${getApiBaseUrl()}/api/matches/${encodeURIComponent(matchId)}/chat`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ message }),
    }
  );

  if (!res.ok) {
    let errMsg = "Failed to send message";
    try {
      const body = (await res.json()) as { message?: string; error?: string };
      errMsg = body.message || body.error || errMsg;
    } catch {
      // keep fallback
    }
    throw new ApiError(res.status, errMsg);
  }

  return (await res.json()) as SendChatResponse;
};

export const askMatchQuestion = async (
  matchId: string,
  question: string
): Promise<AskMatchResponse> => {
  const res = await fetch(
    `${getApiBaseUrl()}/api/matches/${encodeURIComponent(matchId)}/ask`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ question }),
    }
  );

  if (!res.ok) {
    let errMsg = "Failed to get answer";
    try {
      const body = (await res.json()) as { message?: string; error?: string };
      errMsg = body.message || body.error || errMsg;
    } catch {
      // keep fallback
    }
    throw new ApiError(res.status, errMsg);
  }

  return (await res.json()) as AskMatchResponse;
};
