import type { BallRecord, MatchSummary } from "./types";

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
