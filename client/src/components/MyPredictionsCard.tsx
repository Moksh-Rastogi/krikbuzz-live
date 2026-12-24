"use client";

import type { PredictionRecord } from "@/services/types";

interface MyPredictionsCardProps {
  predictions: PredictionRecord[];
  matchTitle: string;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
  onRequestLogin: () => void;
}

const getStatusBadge = (
  pred: PredictionRecord
): { label: string; className: string } => {
  if (pred.status === "pending") {
    return {
      label: "Pending",
      className: "bg-slate-100 text-slate-700 border-slate-200",
    };
  }
  if (pred.points === 10) {
    return {
      label: "Correct",
      className: "bg-emerald-100 text-emerald-800 border-emerald-200",
    };
  }
  if (pred.points === 3) {
    return {
      label: "Adjacent",
      className: "bg-amber-100 text-amber-800 border-amber-200",
    };
  }
  return {
    label: "Incorrect",
    className: "bg-red-100 text-red-700 border-red-200",
  };
};

export function MyPredictionsCard({
  predictions,
  matchTitle,
  isAuthenticated,
  isLoading,
  error,
  onRetry,
  onRequestLogin,
}: MyPredictionsCardProps) {
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 sm:px-6">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 sm:text-base">
            My Predictions
          </h2>
          <p className="text-[11px] text-slate-500">
            History for {matchTitle}
          </p>
        </div>

        {isAuthenticated && (
          <span className="text-xs font-medium tabular-nums text-slate-500">
            {predictions.length} {predictions.length === 1 ? "pick" : "picks"}
          </span>
        )}
      </div>

      {!isAuthenticated ? (
        <div className="px-4 py-8 text-center sm:px-6">
          <p className="text-sm font-medium text-slate-700">
            Sign in to view your prediction history
          </p>
          <button
            type="button"
            onClick={onRequestLogin}
            className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            Sign In
          </button>
        </div>
      ) : isLoading ? (
        <div className="space-y-2.5 px-4 py-5 sm:px-6" aria-busy="true" aria-label="Loading prediction history">
          <div className="h-9 animate-pulse rounded-lg bg-slate-100" />
          <div className="h-9 animate-pulse rounded-lg bg-slate-100" />
        </div>
      ) : error ? (
        <div role="alert" className="px-4 py-8 text-center sm:px-6">
          <p className="text-sm font-medium text-red-700">
            Unable to load prediction history
          </p>
          <p className="mt-1 text-xs text-slate-500">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
          >
            Retry
          </button>
        </div>
      ) : predictions.length === 0 ? (
        <div className="px-4 py-8 text-center sm:px-6">
          <p className="text-sm font-medium text-slate-700">
            No predictions yet
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Pick a run bucket for the next over above to start earning points.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-2.5 pl-4 pr-2 sm:pl-6">Match / Over</th>
                <th className="px-2 py-2.5">Pick</th>
                <th className="px-2 py-2.5 text-right">Actual</th>
                <th className="px-2 py-2.5 text-right">Points</th>
                <th className="py-2.5 pl-2 pr-4 text-right sm:pr-6">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {predictions.map((pred) => {
                const badge = getStatusBadge(pred);
                const isScored = pred.status === "scored";
                return (
                  <tr key={pred._id} className="bg-white text-slate-800">
                    <td className="py-3 pl-4 pr-2 sm:pl-6">
                      <p className="max-w-[140px] truncate font-medium text-slate-900 sm:max-w-[200px]">
                        {pred.matchTitle || matchTitle}
                      </p>
                      <p className="text-[11px] tabular-nums text-slate-500">
                        Inn {pred.innings} · Over {pred.over + 1}
                      </p>
                    </td>
                    <td className="px-2 py-3 font-medium whitespace-nowrap">
                      {pred.bucket}
                    </td>
                    <td className="px-2 py-3 text-right tabular-nums text-slate-600">
                      {isScored && pred.actualRuns !== null ? pred.actualRuns : "—"}
                    </td>
                    <td className="px-2 py-3 text-right font-bold tabular-nums text-slate-950">
                      {isScored ? pred.points : "—"}
                    </td>
                    <td className="py-3 pl-2 pr-4 text-right sm:pr-6">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${badge.className}`}
                      >
                        {badge.label}
                      </span>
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
