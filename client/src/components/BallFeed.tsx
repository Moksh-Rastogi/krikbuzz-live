"use client";

import { getBallAnnouncement, getBallAriaLabel } from "@/services/ballLabels";
import type { BallRecord } from "@/services/types";

interface BallFeedProps {
  balls: BallRecord[];
  innings: 1 | 2;
}

const getDeliveryBadge = (
  ball: BallRecord
): { label: string; badgeClass: string; rowClass: string; tag?: string } => {
  if (ball.wicket?.isWicket) {
    return {
      label: "W",
      badgeClass: "bg-red-600 text-white",
      rowClass: "border-l-4 border-l-red-500 bg-red-50/40",
      tag: ball.wicket.kind !== "none" ? ball.wicket.kind.replace("_", " ") : "wicket",
    };
  }
  if (ball.extraType === "wide") {
    return {
      label: "WD",
      badgeClass: "bg-amber-500 text-white",
      rowClass: "border-l-4 border-l-amber-400 bg-amber-50/30",
      tag: `+${ball.extras} extra`,
    };
  }
  if (ball.extraType === "no_ball") {
    return {
      label: "NB",
      badgeClass: "bg-amber-500 text-white",
      rowClass: "border-l-4 border-l-amber-400 bg-amber-50/30",
      tag: ball.runs > 0 ? `+${ball.runs + ball.extras} runs` : `+${ball.extras} extra`,
    };
  }
  if (ball.runs === 6) {
    return {
      label: "6",
      badgeClass: "bg-indigo-600 text-white",
      rowClass: "border-l-4 border-l-indigo-500 bg-indigo-50/30",
      tag: "six",
    };
  }
  if (ball.runs === 4) {
    return {
      label: "4",
      badgeClass: "bg-emerald-600 text-white",
      rowClass: "border-l-4 border-l-emerald-500 bg-emerald-50/30",
      tag: "four",
    };
  }
  return {
    label: String(ball.runs),
    badgeClass: "bg-slate-200 text-slate-800",
    rowClass: "border-l-4 border-l-transparent bg-white",
  };
};

export function BallFeed({ balls, innings }: BallFeedProps) {
  // Show newest deliveries at the top while keeping underlying array ascending.
  const ordered = [...balls].reverse();
  const latestBall = ordered[0] || null;
  const latestAnnouncement = latestBall ? getBallAnnouncement(latestBall) : "";

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 sm:px-6">
        <h2 className="text-sm font-semibold text-slate-900 sm:text-base">
          Ball-by-Ball Commentary
        </h2>
        <span className="text-xs font-medium tabular-nums text-slate-500">
          Innings {innings} · {balls.length} {balls.length === 1 ? "ball" : "balls"}
        </span>
      </div>

      {/* Announce only the latest delivery/commentary line instead of re-reading the full list */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {latestAnnouncement}
      </div>

      {ordered.length === 0 ? (
        <div className="px-4 py-10 text-center sm:px-6">
          <p className="text-sm font-medium text-slate-700">No deliveries yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Waiting for the first ball of this innings to be bowled.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {ordered.map((ball) => {
            const style = getDeliveryBadge(ball);
            return (
              <li
                key={`${ball.innings}:${ball.seq}`}
                className={`flex items-start gap-3 px-4 py-3 sm:gap-4 sm:px-6 ${style.rowClass}`}
              >
                <div className="flex shrink-0 flex-col items-center gap-1 pt-0.5">
                  <span className="font-mono text-xs font-semibold tabular-nums text-slate-600">
                    {ball.over}.{ball.ball}
                  </span>
                  <span
                    role="img"
                    aria-label={getBallAriaLabel(ball)}
                    className={`inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold tabular-nums ${style.badgeClass}`}
                  >
                    <span aria-hidden="true">{style.label}</span>
                  </span>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm leading-snug text-slate-900">
                      {ball.commentary || `${ball.runs} run${ball.runs === 1 ? "" : "s"}.`}
                    </p>
                    {style.tag && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                        {style.tag}
                      </span>
                    )}
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                    <span className="font-mono tabular-nums">#{ball.seq}</span>
                    <span>Inn {ball.innings}</span>
                    {!ball.isLegal && <span className="font-medium text-amber-700">Illegal delivery</span>}
                    {ball.wicket?.isWicket && ball.wicket.playerOut && (
                      <span className="font-medium text-red-700">
                        Out: {ball.wicket.playerOut}
                        {ball.wicket.fielder ? ` (${ball.wicket.fielder})` : ""}
                      </span>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
