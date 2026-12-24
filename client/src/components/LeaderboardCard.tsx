"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchMatchLeaderboard } from "@/services/matchApi";
import type { LeaderboardEntry } from "@/services/types";

interface LeaderboardCardProps {
  matchId: string;
  currentUserId?: string | null;
  currentUsername?: string | null;
  refreshSignal?: number;
}

const getRankBadgeClass = (rank: number): string => {
  if (rank === 1) {
    return "bg-amber-100 text-amber-900 border-amber-300";
  }
  if (rank === 2) {
    return "bg-slate-200 text-slate-800 border-slate-300";
  }
  if (rank === 3) {
    return "bg-orange-100 text-orange-900 border-orange-300";
  }
  return "bg-slate-50 text-slate-600 border-slate-200";
};

export function LeaderboardCard({
  matchId,
  currentUserId = null,
  currentUsername = null,
  refreshSignal = 0,
}: LeaderboardCardProps) {
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLeaderboard = useCallback(
    async (signal?: AbortSignal, silent = false) => {
      if (silent) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError(null);

      try {
        const data = await fetchMatchLeaderboard(matchId, signal);
        setEntries(data.leaderboard);
      } catch (err) {
        if (signal?.aborted) return;
        const message =
          err instanceof Error ? err.message : "Failed to load leaderboard";
        setError(message);
      } finally {
        if (!signal?.aborted) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [matchId]
  );

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    const run = async () => {
      try {
        const data = await fetchMatchLeaderboard(matchId, controller.signal);
        if (cancelled) return;
        setEntries(data.leaderboard);
        setError(null);
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        const message =
          err instanceof Error ? err.message : "Failed to load leaderboard";
        setError(message);
      } finally {
        if (!cancelled) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [matchId, refreshSignal]);

  const isCurrentUser = (entry: LeaderboardEntry): boolean => {
    if (currentUserId && entry.userId === currentUserId) {
      return true;
    }
    if (
      !currentUserId &&
      currentUsername &&
      entry.username.toLowerCase() === currentUsername.toLowerCase()
    ) {
      return true;
    }
    return false;
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 sm:px-6">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 sm:text-base">
            Prediction Leaderboard
          </h2>
          <p className="text-[11px] text-slate-500">
            Ranked from scored over predictions
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadLeaderboard(undefined, entries.length > 0)}
          disabled={isLoading || isRefreshing}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isRefreshing ? "Updating..." : "Refresh"}
        </button>
      </div>

      {isLoading ? (
        <div className="space-y-2.5 px-4 py-5 sm:px-6" aria-busy="true" aria-label="Loading leaderboard">
          <div className="h-9 animate-pulse rounded-lg bg-slate-100" />
          <div className="h-9 animate-pulse rounded-lg bg-slate-100" />
          <div className="h-9 animate-pulse rounded-lg bg-slate-100" />
        </div>
      ) : error ? (
        <div role="alert" className="px-4 py-8 text-center sm:px-6">
          <p className="text-sm font-medium text-red-700">
            Could not load leaderboard
          </p>
          <p className="mt-1 text-xs text-slate-500">{error}</p>
          <button
            type="button"
            onClick={() => void loadLeaderboard(undefined, false)}
            className="mt-4 inline-flex items-center justify-center rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
          >
            Retry
          </button>
        </div>
      ) : entries.length === 0 ? (
        <div className="px-4 py-10 text-center sm:px-6">
          <p className="text-sm font-medium text-slate-700">
            No scored predictions yet
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Rankings appear once an over with predictions is completed.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-2.5 pl-4 pr-2 sm:pl-6">Rank</th>
                <th className="px-2 py-2.5">Player</th>
                <th className="px-2 py-2.5 text-right">Correct</th>
                <th className="py-2.5 pl-2 pr-4 text-right sm:pr-6">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {entries.map((entry) => {
                const highlighted = isCurrentUser(entry);
                return (
                  <tr
                    key={entry.userId}
                    className={
                      highlighted
                        ? "bg-emerald-50/70 font-medium text-slate-950"
                        : "bg-white text-slate-800"
                    }
                  >
                    <td className="py-3 pl-4 pr-2 sm:pl-6">
                      <span
                        className={`inline-flex h-7 min-w-7 items-center justify-center rounded-full border px-1.5 text-xs font-bold tabular-nums ${getRankBadgeClass(
                          entry.rank
                        )}`}
                      >
                        #{entry.rank}
                      </span>
                    </td>
                    <td className="max-w-[160px] truncate px-2 py-3 sm:max-w-xs">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-medium">
                          {entry.username}
                        </span>
                        {highlighted && (
                          <span className="shrink-0 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                            You
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-2 py-3 text-right tabular-nums text-slate-600">
                      {entry.correctPredictions}
                    </td>
                    <td className="py-3 pl-2 pr-4 text-right font-bold tabular-nums text-slate-950 sm:pr-6">
                      {entry.totalPoints}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
