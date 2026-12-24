import type { BallRecord } from "./types";

const pluralize = (count: number, singular: string, plural = `${singular}s`): string =>
  count === 1 ? `${count} ${singular}` : `${count} ${plural}`;

const formatWicketKind = (kind?: string): string => {
  if (!kind || kind === "none") return "";
  return kind.replace(/_/g, " ");
};

/**
 * Generates a dynamic, screen-reader-friendly accessible label describing a ball outcome.
 * Defensive against missing or unexpected fields so rendering never breaks.
 */
export const getBallAriaLabel = (ball: Partial<BallRecord> | null | undefined): string => {
  if (!ball || typeof ball !== "object") {
    return "Delivery";
  }

  const runs = typeof ball.runs === "number" && Number.isFinite(ball.runs) && ball.runs >= 0
    ? ball.runs
    : 0;
  const extras = typeof ball.extras === "number" && Number.isFinite(ball.extras) && ball.extras >= 0
    ? ball.extras
    : 0;
  const extraType = typeof ball.extraType === "string" ? ball.extraType : "none";

  const parts: string[] = [];

  if (ball.wicket?.isWicket) {
    const kindText = formatWicketKind(ball.wicket.kind);
    parts.push(kindText ? `Wicket, ${kindText}` : "Wicket");
    if (ball.wicket.playerOut) {
      parts.push(`${ball.wicket.playerOut} out`);
    }
    if (extraType === "wide") {
      parts.push(extras > 0 ? `wide delivery, ${pluralize(extras, "extra run")}` : "wide delivery");
    } else if (extraType === "no_ball") {
      parts.push(extras > 0 ? `no ball, ${pluralize(extras, "extra run")}` : "no ball");
    }
    if (runs > 0) {
      parts.push(`${pluralize(runs, "run")} scored`);
    }
    return parts.join(", ");
  }

  if (extraType === "wide") {
    if (extras > 0) {
      return `Wide delivery, ${pluralize(extras, "extra run")}`;
    }
    return "Wide delivery";
  }

  if (extraType === "no_ball") {
    if (runs > 0 && extras > 0) {
      return `No ball, ${pluralize(runs, "run")} off bat, ${pluralize(extras, "extra run")}`;
    }
    if (extras > 0) {
      return `No ball, ${pluralize(extras, "extra run")}`;
    }
    if (runs > 0) {
      return `No ball, ${pluralize(runs, "run")} off bat`;
    }
    return "No ball";
  }

  if (extraType === "bye") {
    const total = extras || runs;
    return total > 0 ? pluralize(total, "bye") : "Bye";
  }

  if (extraType === "leg_bye") {
    const total = extras || runs;
    return total > 0 ? pluralize(total, "leg bye") : "Leg bye";
  }

  if (extraType === "penalty") {
    const total = extras || runs;
    return total > 0 ? pluralize(total, "penalty run") : "Penalty runs";
  }

  if (runs === 0) {
    return "Dot ball, no run";
  }
  if (runs === 4) {
    return "Four runs";
  }
  if (runs === 6) {
    return "Six runs";
  }
  return `${pluralize(runs, "run")} scored`;
};

/**
 * Generates a compact announcement sentence for the latest delivery in screen readers.
 */
export const getBallAnnouncement = (ball: Partial<BallRecord> | null | undefined): string => {
  if (!ball || typeof ball !== "object") {
    return "";
  }
  const hasOverBall =
    typeof ball.over === "number" &&
    typeof ball.ball === "number" &&
    Number.isFinite(ball.over) &&
    Number.isFinite(ball.ball);
  const outcome = getBallAriaLabel(ball);
  const prefix = hasOverBall ? `Over ${ball.over}.${ball.ball}: ` : "";
  const commentary = typeof ball.commentary === "string" && ball.commentary.trim()
    ? ` ${ball.commentary.trim()}`
    : "";
  return `${prefix}${outcome}.${commentary}`;
};
