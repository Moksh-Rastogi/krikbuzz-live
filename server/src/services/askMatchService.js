const Match = require("../models/Match");
const Ball = require("../models/Ball");
const { calculateInningsScore } = require("./scoreboardService");
const { getOverStats } = require("./predictionService");
const { generateText } = require("./geminiService");

const DEFAULT_TIMEOUT_MS = 8000;
const MAX_QUESTION_LENGTH = 300;
const CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200D\uFEFF]/g;
const HTML_TAG_REGEX = /<[^>]*>/g;
const WHITESPACE_REGEX = /\s+/g;

const INSUFFICIENT_DATA_ANSWER =
  "I don't have enough information in the match database to answer that question. I can answer questions about team scores, overs, run rates, boundaries, extras, wickets/dismissals, match status, and recent deliveries.";

// Categories explicitly NOT stored in the current Match/Ball MongoDB schemas.
const UNSUPPORTED_PATTERNS = [
  /\b(who bowled|bowler|bowling figures|economy rate|most wickets by|bowler stats|hat-?trick by)\b/i,
  /\b(top scorer|highest scorer|batting average|strike rate|individual score|runs scored by)\b/i,
  /\b(venue|stadium|where is the match|pitch report|weather|rain forecast|toss|who won the toss|umpire|crowd|attendance)\b/i,
  /\b(head[- ]to[- ]head|world cup|previous match|last match|career|icc ranking|history between)\b/i,
];

const GENERIC_TEAM_SUBJECTS = new Set([
  "the batting team",
  "batting team",
  "the bowling team",
  "bowling team",
  "the batting side",
  "batting side",
  "the bowling side",
  "bowling side",
  "the team",
  "either team",
  "both teams",
  "this team",
]);

const RELATIVE_LAST_OVER_REGEX =
  /\b(?:(?:last|previous)\s+completed\s+over|(?:previous|prior|last)\s+over)\b/i;

let askProviderOverride = null;

const setAskProviderOverride = (fn) => {
  askProviderOverride = typeof fn === "function" ? fn : null;
};

const createHttpError = (statusCode, message) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

const sanitizeQuestion = (raw) => {
  if (typeof raw !== "string") {
    throw createHttpError(400, "question must be a string");
  }

  const cleaned = raw
    .replace(CONTROL_CHARS_REGEX, "")
    .replace(HTML_TAG_REGEX, "")
    .replace(/[<>]/g, "")
    .replace(WHITESPACE_REGEX, " ")
    .trim();

  if (!cleaned) {
    throw createHttpError(400, "question cannot be empty");
  }

  if (cleaned.length > MAX_QUESTION_LENGTH) {
    throw createHttpError(400, `question cannot exceed ${MAX_QUESTION_LENGTH} characters`);
  }

  return cleaned;
};

const isUnsupportedQuestion = (question, match) => {
  if (UNSUPPORTED_PATTERNS.some((regex) => regex.test(question))) {
    return true;
  }

  // Resolve team names dynamically from the Match document (never hardcode teams).
  const teamAliases = [
    match?.teams?.teamA?.name,
    match?.teams?.teamA?.shortName,
    match?.teams?.teamB?.name,
    match?.teams?.teamB?.shortName,
  ]
    .filter((value) => typeof value === "string" && value.trim().length > 0)
    .map((value) => value.trim().toLowerCase());

  const lower = question.toLowerCase();
  const asksEntityStatMatch = lower.match(
    /\bhow many (?:runs|wickets) (?:has|have|did) ([a-z0-9][a-z0-9\s.'-]{0,40}?)(?:\s+(?:scored?|made|make|got|get|hit|lost|lose|taken|take|conceded?|allowed?|given|give|had|have|chased?|needed?|batted|bat|bowled|bowl|accumulated|put up|yet)\b|[?.!]|$)/i
  );

  if (asksEntityStatMatch) {
    const subject = asksEntityStatMatch[1].replace(/\s+/g, " ").trim().toLowerCase();

    const isPassiveOrGenericMatchStat =
      /^(?:fallen|been\s+(?:scored|lost|taken|conceded))$/.test(subject) ||
      GENERIC_TEAM_SUBJECTS.has(subject) ||
      /\bover\b/.test(subject);

    const isKnownTeam = teamAliases.some(
      (alias) =>
        subject === alias ||
        subject === `the ${alias}` ||
        subject === `${alias} team` ||
        subject === `${alias} side`
    );

    if (!isPassiveOrGenericMatchStat && !isKnownTeam) {
      return true;
    }
  }

  return false;
};

const extractRequestedOver = (question, match = null, inningsScores = null) => {
  const curInnings = match?.currentInnings === 2 ? 2 : 1;

  if (RELATIVE_LAST_OVER_REGEX.test(question)) {
    // Prefer authoritative Ball-derived scores when provided.
    const inn1Legal =
      inningsScores?.[1]?.legalBalls ??
      (curInnings === 1 ? match?.score?.legalBalls ?? 0 : 0);
    const inn2Legal =
      inningsScores?.[2]?.legalBalls ??
      (curInnings === 2 ? match?.score?.legalBalls ?? 0 : 0);

    const curCompleted = Math.floor((curInnings === 1 ? inn1Legal : inn2Legal) / 6);
    if (curCompleted >= 1) {
      return {
        isRelative: true,
        innings: curInnings,
        overIndex: curCompleted - 1,
        fromPreviousInnings: false,
      };
    }

    // Handle innings transition: if innings 2 has no completed over yet,
    // fall back to innings 1's last completed over (explicitly tagged as innings 1).
    if (curInnings === 2) {
      const inn1Completed = Math.floor(inn1Legal / 6);
      if (inn1Completed >= 1) {
        return {
          isRelative: true,
          innings: 1,
          overIndex: inn1Completed - 1,
          fromPreviousInnings: true,
        };
      }
    }

    return {
      isRelative: true,
      innings: curInnings,
      overIndex: null,
      unavailable: true,
      reason: "no_completed_over",
    };
  }

  const explicit = question.match(/\bover\s+(\d+)\b/i);
  if (explicit) {
    const num = Number.parseInt(explicit[1], 10);
    // Treat "over 0" as index 0, "over N" (N >= 1) as 1-indexed human over -> index N - 1.
    return {
      isRelative: false,
      innings: curInnings,
      overIndex: num === 0 ? 0 : num - 1,
      fromPreviousInnings: false,
    };
  }

  const ordinal = question.match(/\b(\d+)(?:st|nd|rd|th)\s+over\b/i);
  if (ordinal) {
    const num = Number.parseInt(ordinal[1], 10);
    return {
      isRelative: false,
      innings: curInnings,
      overIndex: num >= 1 ? num - 1 : 0,
      fromPreviousInnings: false,
    };
  }

  return null;
};

const retrieveMatchFacts = async (match, question) => {
  const matchId = match._id;

  const [inn1, inn2, wicketBalls, recentBalls] = await Promise.all([
    calculateInningsScore(matchId, 1),
    calculateInningsScore(matchId, 2),
    Ball.find({ matchId, "wicket.isWicket": true })
      .sort({ innings: 1, seq: 1 })
      .select("innings over ball wicket.kind wicket.playerOut wicket.fielder -_id")
      .lean(),
    Ball.find({ matchId, innings: match.currentInnings })
      .sort({ seq: -1 })
      .limit(6)
      .select("innings seq over ball runs extras extraType isLegal wicket commentary -_id")
      .lean(),
  ]);

  const requestedOver = extractRequestedOver(question, match, { 1: inn1, 2: inn2 });
  let requestedOverStats = null;

  if (requestedOver?.unavailable) {
    requestedOverStats = {
      innings: requestedOver.innings,
      isRelative: true,
      unavailable: true,
      reason: requestedOver.reason,
      totalDeliveries: 0,
    };
  } else if (
    requestedOver !== null &&
    requestedOver.overIndex !== null &&
    requestedOver.overIndex >= 0 &&
    requestedOver.overIndex < match.oversPerInnings
  ) {
    const targetInnings = requestedOver.innings;
    const targetOverIdx = requestedOver.overIndex;

    const [overStats, overDeliveries] = await Promise.all([
      getOverStats(matchId, targetInnings, targetOverIdx),
      Ball.find({ matchId, innings: targetInnings, over: targetOverIdx })
        .sort({ seq: 1 })
        .select("innings seq over ball runs extras extraType isLegal wicket commentary -_id")
        .lean(),
    ]);

    const overBattingTeam =
      targetInnings === 1 ? match.teams.teamA.name : match.teams.teamB.name;
    const overBowlingTeam =
      targetInnings === 1 ? match.teams.teamB.name : match.teams.teamA.name;

    requestedOverStats = {
      innings: targetInnings,
      battingTeam: overBattingTeam,
      bowlingTeam: overBowlingTeam,
      isLastCompletedOver: Boolean(requestedOver.isRelative),
      fromPreviousInnings: Boolean(requestedOver.fromPreviousInnings),
      overNumber1Indexed: targetOverIdx + 1,
      overIndex0Indexed: targetOverIdx,
      ...overStats,
      deliveries: overDeliveries.map((b) => ({
        innings: b.innings,
        seq: b.seq,
        overBall: `${b.over}.${b.ball}`,
        runs: b.runs,
        extras: b.extras,
        extraType: b.extraType,
        isLegal: b.isLegal,
        isWicket: Boolean(b.wicket?.isWicket),
        playerOut: b.wicket?.isWicket ? b.wicket.playerOut || null : null,
        commentary: b.commentary || "",
      })),
    };
  }

  const teamASummary = {
    name: match.teams.teamA.name,
    shortName: match.teams.teamA.shortName,
    innings: 1,
    batted: inn1.totalDeliveries > 0,
    runs: inn1.runs,
    wickets: inn1.wickets,
    overs: inn1.overs,
    legalBalls: inn1.legalBalls,
    runRate: inn1.runRate,
    extras: inn1.extras,
    wides: inn1.wides,
    noBalls: inn1.noBalls,
    fours: inn1.fours,
    sixes: inn1.sixes,
  };

  const teamBSummary = {
    name: match.teams.teamB.name,
    shortName: match.teams.teamB.shortName,
    innings: 2,
    batted: inn2.totalDeliveries > 0,
    runs: inn2.runs,
    wickets: inn2.wickets,
    overs: inn2.overs,
    legalBalls: inn2.legalBalls,
    runRate: inn2.runRate,
    extras: inn2.extras,
    wides: inn2.wides,
    noBalls: inn2.noBalls,
    fours: inn2.fours,
    sixes: inn2.sixes,
  };

  const facts = {
    match: {
      id: match._id,
      title: match.title,
      format: match.format,
      oversPerInnings: match.oversPerInnings,
      status: match.status,
      currentInnings: match.currentInnings,
      battingTeam: match.battingTeam,
      bowlingTeam: match.bowlingTeam,
      target: match.target,
      result: match.result,
    },
    teams: {
      teamA: teamASummary,
      teamB: teamBSummary,
    },
    totalDeliveriesRecorded: inn1.totalDeliveries + inn2.totalDeliveries,
    wickets: wicketBalls.map((w) => ({
      innings: w.innings,
      overBall: `${w.over}.${w.ball}`,
      kind: w.wicket?.kind || null,
      playerOut: w.wicket?.playerOut || null,
      fielder: w.wicket?.fielder || null,
    })),
    recentDeliveries: recentBalls.reverse().map((b) => ({
      innings: b.innings,
      seq: b.seq,
      overBall: `${b.over}.${b.ball}`,
      runs: b.runs,
      extras: b.extras,
      extraType: b.extraType,
      isLegal: b.isLegal,
      isWicket: Boolean(b.wicket?.isWicket),
      playerOut: b.wicket?.isWicket ? b.wicket.playerOut || null : null,
      commentary: b.commentary || "",
    })),
    ...(requestedOverStats ? { requestedOverStats } : {}),
  };

  return facts;
};

const buildAskPrompt = (question, facts) =>
  [
    "You are Krikbuzz Live's factual match assistant.",
    "Answer the user's question in 1 to 2 concise sentences using EXCLUSIVELY the MATCH_FACTS JSON below.",
    "STRICT RULES:",
    "- Never invent, guess, or assume any runs, wickets, player statistics, bowler names, venues, toss, or external history.",
    "- If a team has batted=false, state clearly that they have not batted yet.",
    '- If MATCH_FACTS does not contain enough information to answer the question, respond: "I don\'t have enough information in the match database to answer that question."',
    "- Return plain text only with no markdown formatting.",
    `MATCH_FACTS=${JSON.stringify(facts)}`,
    `QUESTION=${question}`,
  ].join("\n");

const callGeminiAskProvider = async (prompt) => {
  const timeoutMs =
    Number(process.env.AI_ASK_TIMEOUT_MS) > 0
      ? Number(process.env.AI_ASK_TIMEOUT_MS)
      : DEFAULT_TIMEOUT_MS;

  const result = await generateText({
    prompt,
    temperature: 0.1,
    maxOutputTokens: 120,
    timeoutMs,
  });

  if (!result.ok) {
    throw createHttpError(
      result.statusCode || 502,
      result.message || "AI provider failed to generate an answer."
    );
  }

  return result.text;
};

const askMatch = async (matchId, rawQuestion) => {
  const question = sanitizeQuestion(rawQuestion);

  const match = await Match.findById(matchId).lean();
  if (!match) {
    throw createHttpError(404, "Match not found");
  }

  // Reject questions asking for stats not tracked in MongoDB without risking hallucination.
  if (isUnsupportedQuestion(question, match)) {
    return { answer: INSUFFICIENT_DATA_ANSWER };
  }

  const facts = await retrieveMatchFacts(match, question);

  // If no balls exist yet, refuse to guess scores or events.
  if (facts.totalDeliveriesRecorded === 0) {
    return {
      answer:
        "I don't have enough match data yet — no deliveries have been recorded for this match.",
    };
  }

  // If user asked about a relative last completed over before any over has finished.
  if (facts.requestedOverStats?.unavailable) {
    return {
      answer:
        "I don't have enough data for the last completed over yet because no over has been completed in this match.",
    };
  }

  // If user asked about a specific over that has not been bowled yet.
  if (facts.requestedOverStats && facts.requestedOverStats.totalDeliveries === 0) {
    return {
      answer: `I don't have enough data for over ${facts.requestedOverStats.overNumber1Indexed} in innings ${facts.requestedOverStats.innings} because no deliveries have been bowled in that over yet.`,
    };
  }

  const prompt = buildAskPrompt(question, facts);
  const provider = askProviderOverride || callGeminiAskProvider;
  const timeoutMs =
    Number(process.env.AI_ASK_TIMEOUT_MS) > 0
      ? Number(process.env.AI_ASK_TIMEOUT_MS)
      : DEFAULT_TIMEOUT_MS;

  let timerId;
  let rawAnswer;
  try {
    rawAnswer = await Promise.race([
      Promise.resolve(provider(prompt, facts)),
      new Promise((_, reject) => {
        timerId = setTimeout(
          () => reject(createHttpError(504, "AI provider timed out. Please try again.")),
          timeoutMs
        );
      }),
    ]);
  } catch (error) {
    if (error.statusCode) {
      throw error;
    }
    throw createHttpError(502, "AI provider failed to generate an answer.");
  } finally {
    clearTimeout(timerId);
  }

  if (typeof rawAnswer !== "string" || !rawAnswer.trim()) {
    throw createHttpError(502, "AI provider returned an invalid response.");
  }

  const cleanedAnswer = rawAnswer
    .replace(/[`*_#]+/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleanedAnswer) {
    throw createHttpError(502, "AI provider returned an invalid response.");
  }

  return { answer: cleanedAnswer };
};

module.exports = {
  MAX_QUESTION_LENGTH,
  INSUFFICIENT_DATA_ANSWER,
  setAskProviderOverride,
  sanitizeQuestion,
  isUnsupportedQuestion,
  extractRequestedOver,
  retrieveMatchFacts,
  buildAskPrompt,
  askMatch,
};
