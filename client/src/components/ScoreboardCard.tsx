"use client";

import { getBallAriaLabel } from "@/services/ballLabels";
import type { BallRecord, ConnectionState, MatchSummary } from "@/services/types";
import { ConnectionBadge } from "./ConnectionBadge";

interface ScoreboardCardProps {
  match: MatchSummary;
  recentBalls: BallRecord[];
  connectionState: ConnectionState;
  connectionDetail?: string;
}

const getBallPill = (ball: BallRecord): { label: string; className: string } => {
  if (ball.wicket?.isWicket) {
    return {
      label: "W",
      className: "bg-red-600 text-white border-red-700",
    };
  }
  if (ball.extraType === "wide") {
    return {
      label: ball.extras > 1 ? `${ball.extras}Wd` : "Wd",
      className: "bg-amber-100 text-amber-900 border-amber-300",
    };
  }
  if (ball.extraType === "no_ball") {
    const total = ball.runs + ball.extras;
    return {
      label: ball.runs > 0 ? `${total}Nb` : "Nb",
      className: "bg-amber-100 text-amber-900 border-amber-300",
    };
  }
  if (ball.runs === 6) {
    return {
      label: "6",
      className: "bg-indigo-600 text-white border-indigo-700",
    };
  }
  if (ball.runs === 4) {
    return {
      label: "4",
      className: "bg-emerald-600 text-white border-emerald-700",
    };
  }
  if (ball.runs === 0) {
    return {
      label: "•",
      className: "bg-slate-100 text-slate-600 border-slate-200",
    };
  }
  return {
    label: String(ball.runs),
    className: "bg-slate-200 text-slate-900 border-slate-300",
  };
};

const getTeamFullName = (match: MatchSummary, shortName: string): string => {
  if (match.teams.teamA.shortName === shortName) {
    return match.teams.teamA.name;
  }
  if (match.teams.teamB.shortName === shortName) {
    return match.teams.teamB.name;
  }
  return shortName;
};

export function ScoreboardCard({
  match,
  recentBalls,
  connectionState,
  connectionDetail,
}: ScoreboardCardProps) {
  const { score, currentInnings, battingTeam, bowlingTeam, target, result, status } = match;
  const battingName = getTeamFullName(match, battingTeam);
  const bowlingName = getTeamFullName(match, bowlingTeam);
  const firstInnings = match.innings[1];
  const runsNeeded =
    currentInnings === 2 && target !== null ? Math.max(0, target - score.runs) : null;
  const ballsLeft =
    currentInnings === 2
      ? Math.max(0, match.oversPerInnings * 6 - score.legalBalls)
      : null;

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* Header strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-900 px-4 py-3 text-white sm:px-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-300">
              {match.format}
            </span>
            <h1 className="truncate text-sm font-semibold sm:text-base">{match.title}</h1>
          </div>
          <p className="mt-0.5 text-xs text-slate-300">
            {match.teams.teamA.name} vs {match.teams.teamB.name} · {match.oversPerInnings} overs
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-slate-200">
            {status}
          </span>
          <ConnectionBadge state={connectionState} detail={connectionDetail} />
        </div>
      </div>

      {/* Main score readout */}
      <div className="px-4 py-5 sm:px-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
              {currentInnings === 1 ? "1st Innings" : "2nd Innings"} · Batting
            </p>
            <div className="mt-1 flex items-baseline gap-2.5">
              <span className="text-xl font-bold text-slate-900 sm:text-2xl">
                {battingTeam}
              </span>
              <span className="text-sm text-slate-500">{battingName}</span>
            </div>
            <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 tabular-nums">
              <span className="text-4xl font-extrabold tracking-tight text-slate-950 sm:text-5xl">
                {score.runs}/{score.wickets}
              </span>
              <span className="text-lg font-medium text-slate-600 sm:text-xl">
                ({score.overs} ov)
              </span>
            </div>
            {/* Screen-reader live region announces only meaningful score/wicket/over changes */}
            <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
              {`${battingName} ${score.runs} for ${score.wickets} in ${score.overs} overs`}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2 sm:flex sm:gap-3">
            <div className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-center">
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                CRR
              </p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-slate-900">
                {score.runRate.toFixed(2)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-center">
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Extras
              </p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-slate-900">
                {score.extras}
              </p>
            </div>
            <div className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-center">
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Seq
              </p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-slate-900">
                {score.lastSeq}
              </p>
            </div>
          </div>
        </div>

        {/* Context line (bowling team / target / result) */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 sm:text-sm">
          <div>
            {result ? (
              <span className="font-semibold text-emerald-700">{result}</span>
            ) : currentInnings === 2 && target !== null && runsNeeded !== null && ballsLeft !== null ? (
              <span>
                Target <strong className="tabular-nums">{target}</strong> · Need{" "}
                <strong className="tabular-nums">{runsNeeded}</strong> run
                {runsNeeded === 1 ? "" : "s"} in{" "}
                <strong className="tabular-nums">{ballsLeft}</strong> ball
                {ballsLeft === 1 ? "" : "s"}
              </span>
            ) : (
              <span>
                Bowling: <strong>{bowlingName}</strong> ({bowlingTeam})
              </span>
            )}
          </div>

          {currentInnings === 2 && firstInnings && (
            <span className="tabular-nums text-slate-500">
              {match.teams.teamA.shortName}: {firstInnings.runs}/{firstInnings.wickets} (
              {firstInnings.overs})
            </span>
          )}
        </div>

        {/* Recent balls strip */}
        <div className="mt-4 border-t border-slate-100 pt-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
            Recent Balls
          </p>
          {recentBalls.length === 0 ? (
            <p className="text-xs text-slate-400">No deliveries bowled yet.</p>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5" role="list" aria-label="Recent deliveries">
              {recentBalls.map((ball) => {
                const pill = getBallPill(ball);
                const label = getBallAriaLabel(ball);
                return (
                  <span
                    key={`${ball.innings}:${ball.seq}`}
                    role="listitem"
                    aria-label={label}
                    title={`Inn ${ball.innings} · ${ball.over}.${ball.ball} · #${ball.seq} — ${label}`}
                    className={`inline-flex h-8 min-w-8 items-center justify-center rounded-full border px-1.5 text-xs font-bold tabular-nums ${pill.className}`}
                  >
                    <span aria-hidden="true">{pill.label}</span>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
