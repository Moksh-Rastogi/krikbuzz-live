const Ball = require("../models/Ball");
const { DEFAULT_GEMINI_MODEL, generateText } = require("./geminiService");

const DEFAULT_TIMEOUT_MS = 10000;
const MAX_COMMENTARY_LENGTH = 200;

let commentaryBroadcastHandler = null;
let activeProviderFn = null;

const setCommentaryBroadcastHandler = (handler) => {
  commentaryBroadcastHandler = typeof handler === "function" ? handler : null;
};

// Allows deterministic testing of slow, failing, or custom providers without mutating production env.
const setCommentaryProviderOverride = (providerFn) => {
  activeProviderFn = typeof providerFn === "function" ? providerFn : null;
};

/**
 * Build a strictly grounded prompt using ONLY stored ball data.
 * Does NOT supply unverified statistics, bowler names, venues, or history.
 */
const buildGroundedPrompt = ({ ball, battingTeam, bowlingTeam }) => {
  const facts = {
    battingTeam: battingTeam || null,
    bowlingTeam: bowlingTeam || null,
    innings: ball.innings,
    over: ball.over,
    ball: ball.ball,
    runsOffBat: ball.runs,
    extras: ball.extras,
    extraType: ball.extraType,
    isLegal: ball.isLegal,
    isWicket: Boolean(ball.wicket?.isWicket),
    wicketKind: ball.wicket?.isWicket ? ball.wicket.kind : null,
    playerOut: ball.wicket?.isWicket ? ball.wicket.playerOut || null : null,
    fielder: ball.wicket?.isWicket ? ball.wicket.fielder || null : null,
  };

  return [
    "You are a cricket commentator.",
    "Write exactly ONE short, energetic, single-line commentary sentence (max 22 words).",
    "Use ONLY the exact ball facts in JSON below.",
    "NEVER invent runs, extras, wickets, player names, bowler names, venues, or match statistics.",
    "If playerOut or fielder is null, do NOT invent any name.",
    "If isWicket is false, do NOT say wicket, out, dismissed, LBW, or stumped.",
    "If runsOffBat is less than 4, do NOT say four, six, or boundary.",
    "Return plain text only (no quotes, no markdown, no prefixes).",
    `BALL_FACTS=${JSON.stringify(facts)}`,
  ].join("\n");
};

const sanitizeCommentary = (raw) => {
  if (typeof raw !== "string") {
    return null;
  }
  const cleaned = raw
    .replace(/[\r\n]+/g, " ")
    .replace(/[`*_#]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();

  if (!cleaned || cleaned.length > MAX_COMMENTARY_LENGTH) {
    return null;
  }

  return cleaned;
};

/**
 * Lightweight grounding validator to catch obvious LLM hallucinations
 * contradicting stored ball facts.
 */
const passesGroundingCheck = (text, ball) => {
  const lower = text.toLowerCase();
  const isWicket = Boolean(ball.wicket?.isWicket);
  const runs = Number(ball.runs) || 0;

  if (!isWicket) {
    if (/\b(wicket|dismissed|lbw|stumped|hit wicket|run out|is out|gone!)\b/i.test(lower)) {
      return false;
    }
  }

  if (runs < 6 && /\bsix\b/i.test(lower)) {
    return false;
  }

  if (runs < 4 && /\b(four|boundary)\b/i.test(lower)) {
    return false;
  }

  if (ball.extraType === "none" && /\b(wide|no ball|no-ball)\b/i.test(lower)) {
    return false;
  }

  return true;
};

const callGeminiProvider = async (prompt) => {
  const timeoutMs =
    Number(process.env.AI_COMMENTARY_TIMEOUT_MS) > 0
      ? Number(process.env.AI_COMMENTARY_TIMEOUT_MS)
      : DEFAULT_TIMEOUT_MS;

  const result = await generateText({
    prompt,
    temperature: 0.4,
    maxOutputTokens: 60,
    timeoutMs,
  });

  if (!result.ok) {
    return { ok: false, reason: result.reason, text: null };
  }

  return { ok: true, reason: null, text: result.text };
};

const generateCommentaryForBall = async ({ ball, match }) => {
  if (!ball || !match) {
    return { status: "skipped", reason: "missing_ball_or_match", commentary: null };
  }

  const prompt = buildGroundedPrompt({
    ball,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
  });

  const provider = activeProviderFn || callGeminiProvider;
  const timeoutMs =
    Number(process.env.AI_COMMENTARY_TIMEOUT_MS) > 0
      ? Number(process.env.AI_COMMENTARY_TIMEOUT_MS)
      : DEFAULT_TIMEOUT_MS;

  let timerId;
  let result;
  try {
    result = await Promise.race([
      Promise.resolve(provider(prompt, ball)),
      new Promise((resolve) => {
        timerId = setTimeout(
          () => resolve({ ok: false, reason: "timeout", text: null }),
          timeoutMs
        );
      }),
    ]);
  } catch {
    result = { ok: false, reason: "provider_exception", text: null };
  } finally {
    clearTimeout(timerId);
  }

  if (!result || !result.ok) {
    return {
      status: result?.reason === "missing_api_key" ? "skipped" : "error",
      reason: result?.reason || "invalid_response",
      commentary: null,
    };
  }

  const cleaned = sanitizeCommentary(result.text);
  if (!cleaned) {
    return { status: "error", reason: "invalid_response", commentary: null };
  }

  if (!passesGroundingCheck(cleaned, ball)) {
    return { status: "error", reason: "grounding_rejected", commentary: null };
  }

  return {
    status: "ok",
    reason: null,
    commentary: cleaned,
  };
};

/**
 * Fire-and-forget async handler invoked strictly AFTER a ball is persisted and broadcast.
 * Never throws; never blocks simulator or scoreboard.
 */
const handlePostBallCommentary = async ({ ball, match }) => {
  try {
    const gen = await generateCommentaryForBall({ ball, match });
    if (gen.status !== "ok" || !gen.commentary) {
      return gen;
    }

    const eventPayload = {
      matchId: ball.matchId,
      innings: ball.innings,
      seq: ball.seq,
      over: ball.over,
      ball: ball.ball,
      commentary: gen.commentary,
      source: "ai",
      generatedAt: Date.now(),
    };

    // Persist softly so replays/refreshes reflect the AI line (non-fatal on failure).
    try {
      await Ball.updateOne(
        { matchId: ball.matchId, innings: ball.innings, seq: ball.seq },
        { $set: { commentary: gen.commentary } }
      );
    } catch (dbError) {
      console.warn(`AI commentary DB update warning: ${dbError.message}`);
    }

    if (commentaryBroadcastHandler) {
      try {
        commentaryBroadcastHandler(eventPayload);
      } catch (wsError) {
        console.warn(`AI commentary broadcast warning: ${wsError.message}`);
      }
    }

    return {
      status: "ok",
      reason: null,
      commentary: gen.commentary,
      event: eventPayload,
    };
  } catch (error) {
    console.warn(`AI commentary safe catch: ${error.message}`);
    return {
      status: "error",
      reason: "unexpected_error",
      commentary: null,
    };
  }
};

module.exports = {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_TIMEOUT_MS,
  setCommentaryBroadcastHandler,
  setCommentaryProviderOverride,
  buildGroundedPrompt,
  sanitizeCommentary,
  passesGroundingCheck,
  generateCommentaryForBall,
  handlePostBallCommentary,
};
