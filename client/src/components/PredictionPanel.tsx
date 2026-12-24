"use client";

import { useState } from "react";
import { ApiError, submitPrediction } from "@/services/matchApi";
import type {
  BallRecord,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
} from "@/services/types";

interface PredictionPanelProps {
  match: MatchSummary;
  currentInningsBalls: BallRecord[];
  predictions: PredictionRecord[];
  isAuthenticated: boolean;
  token: string | null;
  onRequestLogin: () => void;
  onUnauthorized: () => void;
  onPredictionCreated: (prediction: PredictionRecord) => void;
  onRefreshPredictions: () => void;
}

const BUCKET_OPTIONS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: "0-5", label: "0–5 runs", hint: "Low scoring" },
  { value: "6-10", label: "6–10 runs", hint: "Steady over" },
  { value: "11+", label: "11+ runs", hint: "Big over" },
];

const getResultMeta = (points: number): { label: string; className: string } => {
  if (points === 10) {
    return {
      label: "Correct",
      className: "bg-emerald-100 text-emerald-800 border-emerald-300",
    };
  }
  if (points === 3) {
    return {
      label: "Adjacent",
      className: "bg-amber-100 text-amber-800 border-amber-300",
    };
  }
  return {
    label: "Incorrect",
    className: "bg-red-100 text-red-700 border-red-200",
  };
};

export function PredictionPanel({
  match,
  currentInningsBalls,
  predictions,
  isAuthenticated,
  token,
  onRequestLogin,
  onUnauthorized,
  onPredictionCreated,
  onRefreshPredictions,
}: PredictionPanelProps) {
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [selectedTargetOver, setSelectedTargetOver] = useState<number | null>(null);

  const innings = match.currentInnings;
  const completedOvers = Math.floor(match.score.legalBalls / 6);
  const currentOverIndex = completedOvers;

  // An over is locked as soon as ANY delivery (legal, wide, or no-ball) is recorded in it.
  const currentOverStarted = currentInningsBalls.some(
    (b) => b.innings === innings && b.over === currentOverIndex
  );

  const defaultOpenOver = currentOverStarted ? currentOverIndex + 1 : currentOverIndex;
  const maxOverIndex = Math.max(0, match.oversPerInnings - 1);
  const clampedDefaultOver = Math.min(defaultOpenOver, maxOverIndex);
  const activeOver =
    selectedTargetOver !== null &&
    selectedTargetOver >= 0 &&
    selectedTargetOver <= maxOverIndex
      ? selectedTargetOver
      : clampedDefaultOver;

  const isTargetOverStarted = currentInningsBalls.some(
    (b) => b.innings === innings && b.over === activeOver
  );
  const isMatchEnded = match.status === "completed";
  const isBeyondMatchOvers = defaultOpenOver >= match.oversPerInnings;
  const isTargetOverLocked =
    isMatchEnded ||
    isBeyondMatchOvers ||
    activeOver < completedOvers ||
    isTargetOverStarted;

  const existingPrediction =
    predictions.find(
      (p) => p.matchId === match._id && p.innings === innings && p.over === activeOver
    ) || null;

  const isCompleted = existingPrediction?.status === "scored";
  const isSubmitted = Boolean(existingPrediction && existingPrediction.status === "pending");

  const handleSelectOver = (over: number) => {
    setSelectedTargetOver(over);
    setSelectedBucket(null);
    setSubmitError(null);
    setSuccessMessage(null);
  };

  const handleSubmit = async () => {
    if (!isAuthenticated || !token) {
      onRequestLogin();
      return;
    }
    if (!selectedBucket || isSubmitting || isTargetOverLocked || existingPrediction) {
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);
    setSuccessMessage(null);

    try {
      const response = await submitPrediction(
        match._id,
        {
          innings,
          over: activeOver,
          bucket: selectedBucket,
        },
        token
      );
      onPredictionCreated(response.prediction);
      setSuccessMessage(
        `Prediction recorded: ${response.prediction.bucket} runs for Innings ${innings}, Over ${activeOver + 1}.`
      );
      setSelectedBucket(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        setSubmitError("Your session has expired. Please sign in again.");
      } else if (err instanceof ApiError && err.status === 409) {
        setSubmitError(err.message);
        onRefreshPredictions();
      } else {
        setSubmitError(
          err instanceof Error ? err.message : "Failed to submit prediction"
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // Offer quick pill selector between current over (to see locked/result) and next open over
  const overTabs: Array<{ over: number; label: string }> = [];
  if (currentOverIndex > 0) {
    overTabs.push({
      over: currentOverIndex - 1,
      label: `Over ${currentOverIndex}`,
    });
  }
  overTabs.push({
    over: currentOverIndex,
    label: `Over ${currentOverIndex + 1}`,
  });
  if (currentOverStarted && currentOverIndex + 1 <= maxOverIndex) {
    overTabs.push({
      over: currentOverIndex + 1,
      label: `Over ${currentOverIndex + 2}`,
    });
  }

  const displayState: "unauth" | "completed" | "submitted" | "locked" | "open" =
    !isAuthenticated
      ? "unauth"
      : isCompleted
        ? "completed"
        : isSubmitted && !isTargetOverLocked
          ? "submitted"
          : isTargetOverLocked
            ? "locked"
            : "open";

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 sm:px-6">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 sm:text-base">
            Over Prediction
          </h2>
          <p className="text-[11px] text-slate-500">
            {match.title} · Innings {innings} · Over {activeOver + 1} (index {activeOver})
          </p>
        </div>

        <span
          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
            displayState === "open"
              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
              : displayState === "submitted"
                ? "border-sky-200 bg-sky-50 text-sky-700"
                : displayState === "completed"
                  ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                  : displayState === "locked"
                    ? "border-amber-200 bg-amber-50 text-amber-800"
                    : "border-slate-200 bg-slate-100 text-slate-600"
          }`}
        >
          {displayState === "open"
            ? "Open"
            : displayState === "submitted"
              ? "Submitted"
              : displayState === "completed"
                ? "Scored"
                : displayState === "locked"
                  ? "Locked"
                  : "Sign in"}
        </span>
      </div>

      <div className="px-4 py-4 sm:px-6 sm:py-5">
        {/* Quick over switcher */}
        <div className="mb-4 flex flex-wrap items-center gap-1.5">
          {overTabs.map((tab) => {
            const isActive = tab.over === activeOver;
            return (
              <button
                key={tab.over}
                type="button"
                aria-pressed={isActive}
                onClick={() => handleSelectOver(tab.over)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  isActive
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <p className="text-sm font-semibold text-slate-900 sm:text-base">
          How many runs will be scored in the next over?
        </p>
        <p className="mt-0.5 text-xs text-slate-500">
          Target: Innings {innings}, Over {activeOver + 1} · Exact = 10 pts · Adjacent = 3 pts
        </p>

        {/* E. Not logged in */}
        {displayState === "unauth" && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-center">
            <p className="text-sm font-medium text-slate-800">
              Sign in as a fan to submit your prediction
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Unauthenticated predictions are not allowed.
            </p>
            <button
              type="button"
              onClick={onRequestLogin}
              className="mt-3 inline-flex items-center justify-center rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              Sign In to Predict
            </button>
          </div>
        )}

        {/* D. Completed / Scored */}
        {displayState === "completed" && existingPrediction && (
          <div className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                  getResultMeta(existingPrediction.points).className
                }`}
              >
                {getResultMeta(existingPrediction.points).label}
              </span>
              <span className="text-lg font-extrabold tabular-nums text-slate-950">
                +{existingPrediction.points} pts
              </span>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:text-sm">
              <div className="rounded-lg bg-white p-2.5">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">
                  Your Prediction
                </p>
                <p className="mt-0.5 font-bold text-slate-900">
                  {existingPrediction.bucket} runs
                </p>
              </div>
              <div className="rounded-lg bg-white p-2.5">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">
                  Actual Runs
                </p>
                <p className="mt-0.5 font-bold tabular-nums text-slate-900">
                  {existingPrediction.actualRuns ?? "—"}{" "}
                  {existingPrediction.actualBucket
                    ? `(${existingPrediction.actualBucket})`
                    : ""}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* B. Submitted (still open before over starts) */}
        {displayState === "submitted" && existingPrediction && (
          <div className="mt-4 space-y-3">
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs font-medium text-sky-900"
            >
              {successMessage ||
                `Prediction recorded: ${existingPrediction.bucket} runs for Innings ${innings}, Over ${activeOver + 1}. Waiting for the over to complete.`}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {BUCKET_OPTIONS.map((opt) => {
                const chosen = existingPrediction.bucket === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled
                    className={`rounded-xl border px-2 py-3 text-center text-xs font-semibold sm:text-sm ${
                      chosen
                        ? "border-emerald-600 bg-emerald-600 text-white"
                        : "border-slate-200 bg-slate-50 text-slate-400"
                    }`}
                  >
                    <div>{opt.label}</div>
                    <div
                      className={`mt-0.5 text-[10px] font-normal ${
                        chosen ? "text-emerald-100" : "text-slate-400"
                      }`}
                    >
                      {chosen ? "Selected" : opt.hint}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* C. Locked */}
        {displayState === "locked" && (
          <div className="mt-4 space-y-3">
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900"
            >
              Predictions are closed for this over.
              {existingPrediction
                ? ` Your locked prediction: ${existingPrediction.bucket} runs (awaiting over completion).`
                : " You did not submit a prediction before it started."}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {BUCKET_OPTIONS.map((opt) => {
                const chosen = existingPrediction?.bucket === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled
                    className={`rounded-xl border px-2 py-3 text-center text-xs font-semibold sm:text-sm ${
                      chosen
                        ? "border-amber-500 bg-amber-100 text-amber-950"
                        : "border-slate-200 bg-slate-50 text-slate-400"
                    }`}
                  >
                    <div>{opt.label}</div>
                    <div className="mt-0.5 text-[10px] font-normal">
                      {chosen ? "Your pick" : "Closed"}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* A. Open */}
        {displayState === "open" && (
          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-3 gap-2">
              {BUCKET_OPTIONS.map((opt) => {
                const isSelected = selectedBucket === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={isSelected}
                    disabled={isSubmitting}
                    onClick={() => {
                      setSelectedBucket(opt.value);
                      setSubmitError(null);
                    }}
                    className={`rounded-xl border px-2 py-3 text-center text-xs font-semibold transition-colors sm:text-sm ${
                      isSelected
                        ? "border-emerald-600 bg-emerald-600 text-white shadow-xs"
                        : "border-slate-200 bg-white text-slate-900 hover:border-emerald-400 hover:bg-emerald-50/40"
                    }`}
                  >
                    <div>{opt.label}</div>
                    <div
                      className={`mt-0.5 text-[10px] font-normal ${
                        isSelected ? "text-emerald-100" : "text-slate-500"
                      }`}
                    >
                      {opt.hint}
                    </div>
                  </button>
                );
              })}
            </div>

            {submitError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
              >
                {submitError}
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={!selectedBucket || isSubmitting}
              className="w-full rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting ? "Submitting Prediction..." : "Submit Prediction"}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
