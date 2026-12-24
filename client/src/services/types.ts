export type ExtraType =
  | "none"
  | "wide"
  | "no_ball"
  | "bye"
  | "leg_bye"
  | "penalty";

export type WicketKind =
  | "none"
  | "bowled"
  | "caught"
  | "lbw"
  | "run_out"
  | "stumped"
  | "hit_wicket"
  | "other";

export type MatchStatus = "upcoming" | "live" | "paused" | "completed";

export type ConnectionState =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "error";

export interface TeamInfo {
  name: string;
  shortName: string;
}

export interface WicketInfo {
  isWicket: boolean;
  kind: WicketKind;
  playerOut: string | null;
  fielder: string | null;
}

export interface InningsScore {
  innings: 1 | 2;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: number;
  wides: number;
  noBalls: number;
  fours: number;
  sixes: number;
  lastSeq: number;
  totalDeliveries: number;
}

export interface CurrentScore {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: number;
  lastSeq: number;
}

export interface MatchSummary {
  _id: string;
  id: string;
  title: string;
  format: "T20" | "ODI" | "TEST" | "CUSTOM";
  oversPerInnings: number;
  teams: {
    teamA: TeamInfo;
    teamB: TeamInfo;
  };
  status: MatchStatus;
  currentInnings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  target: number | null;
  result: string | null;
  score: CurrentScore;
  innings: {
    1: InningsScore;
    2: InningsScore;
  };
  createdAt?: string;
  updatedAt?: string;
}

export interface BallRecord {
  _id?: string;
  matchId: string;
  innings: 1 | 2;
  seq: number;
  over: number;
  ball: number;
  runs: number;
  extras: number;
  extraType: ExtraType;
  isLegal: boolean;
  wicket: WicketInfo;
  commentary: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface LiveBallEvent extends BallRecord {
  score: CurrentScore;
  currentInnings: 1 | 2;
  status: MatchStatus;
  battingTeam: string;
  bowlingTeam: string;
  target: number | null;
  result: string | null;
  transitioned: "NEW_INNINGS" | "MATCH_COMPLETED" | null;
  generatedAt?: number | null;
  persistedAt?: number | null;
  broadcastAt?: number | null;
}

export interface ReplayPayload {
  matchId: string;
  since: number;
  innings: 1 | 2 | null;
  balls: BallRecord[];
  count: number;
  lastSeq: number;
  replayComplete: boolean;
}

export interface ReplayCompletePayload {
  matchId: string;
  since: number;
  innings: 1 | 2 | null;
  count: number;
  lastSeq: number;
}

export interface ReplayErrorPayload {
  matchId: string;
  since: number;
  innings: 1 | 2 | null;
  message: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  username: string;
  totalPoints: number;
  correctPredictions: number;
  scoredPredictions: number;
}

export interface LeaderboardResponse {
  matchId: string;
  leaderboard: LeaderboardEntry[];
}

export type PredictionBucket = "0-5" | "6-10" | "11+";
export type PredictionStatus = "pending" | "scored";

export interface AuthUser {
  id: string | null;
  name: string;
  email: string;
  role: "fan" | "admin";
}

export interface PredictionRecord {
  _id: string;
  userId: string;
  matchId: string;
  matchTitle?: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  points: number;
  status: PredictionStatus;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  scoredAt: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface SubmitPredictionInput {
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
}

export interface SubmitPredictionResponse {
  message: string;
  prediction: PredictionRecord;
}

export interface MyPredictionsResponse {
  matchId: string;
  matchTitle: string;
  predictions: PredictionRecord[];
}

export interface ChatMessage {
  _id: string;
  matchId: string;
  userId: string;
  username: string;
  role: "fan" | "admin";
  message: string;
  createdAt: string;
}

export interface ChatHistoryResponse {
  matchId: string;
  messages: ChatMessage[];
}

export interface SendChatResponse {
  message: string;
  chat: ChatMessage;
}

export interface BallCommentaryEvent {
  matchId: string;
  innings: 1 | 2;
  seq: number;
  over: number;
  ball: number;
  commentary: string;
  source: "ai";
  generatedAt: number;
}

export interface AskMatchResponse {
  answer: string;
}
