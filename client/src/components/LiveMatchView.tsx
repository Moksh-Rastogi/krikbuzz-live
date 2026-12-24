"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  fetchChatHistory,
  fetchMatchBalls,
  fetchMatchById,
  fetchMyPredictions,
} from "@/services/matchApi";
import { createMatchSocket, type MatchSocketClient } from "@/services/matchSocket";
import { createReplayProcessor, type ReplayBall } from "@/services/replayBuffer";
import type {
  BallCommentaryEvent,
  BallRecord,
  ChatMessage,
  ConnectionState,
  LiveBallEvent,
  MatchSummary,
  PredictionRecord,
  ReplayPayload,
} from "@/services/types";
import { useAuth } from "./AuthContext";
import { AskMatchCard } from "./AskMatchCard";
import { AuthModal } from "./AuthModal";
import { BallFeed } from "./BallFeed";
import { FanChatCard } from "./FanChatCard";
import { LeaderboardCard } from "./LeaderboardCard";
import { MyPredictionsCard } from "./MyPredictionsCard";
import { PredictionPanel } from "./PredictionPanel";
import { ScoreboardCard } from "./ScoreboardCard";

interface LiveMatchViewProps {
  matchId: string;
}

const isLiveBallEvent = (ball: ReplayBall): ball is LiveBallEvent => {
  return "score" in ball && ball.score !== undefined;
};

const formatOvers = (legalBalls: number): string => {
  const safe = Math.max(0, legalBalls);
  return `${Math.floor(safe / 6)}.${safe % 6}`;
};

export function LiveMatchView({ matchId }: LiveMatchViewProps) {
  const { token, user, isAuthenticated, logout } = useAuth();
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [match, setMatch] = useState<MatchSummary | null>(null);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connectionState, setConnectionState] =
    useState<ConnectionState>("connecting");
  const [connectionDetail, setConnectionDetail] = useState<string | undefined>();
  const [retryCount, setRetryCount] = useState(0);
  const [leaderboardRefresh, setLeaderboardRefresh] = useState(0);
  const [predictionsRefresh, setPredictionsRefresh] = useState(0);
  const [predictions, setPredictions] = useState<PredictionRecord[]>([]);
  const [predictionsLoading, setPredictionsLoading] = useState(false);
  const [predictionsError, setPredictionsError] = useState<string | null>(null);
  const [chatRefresh, setChatRefresh] = useState(0);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const socketClientRef = useRef<MatchSocketClient | null>(null);
  const matchRef = useRef<MatchSummary | null>(null);
  const ballsMapRef = useRef<Map<string, BallRecord>>(new Map());
  const pendingReplayBallsRef = useRef<BallRecord[]>([]);
  const currentInningsRef = useRef<1 | 2>(1);
  const lastStatusRef = useRef<MatchSummary["status"]>("upcoming");

  useEffect(() => {
    matchRef.current = match;
  }, [match]);

  useEffect(() => {
    if (!isAuthenticated || !token) {
      return;
    }

    const controller = new AbortController();
    let cancelled = false;

    const loadMyPredictions = async () => {
      try {
        const data = await fetchMyPredictions(matchId, token, controller.signal);
        if (cancelled) return;
        setPredictions(data.predictions);
        setPredictionsError(null);
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        if (err instanceof ApiError && err.status === 401) {
          logout();
          return;
        }
        setPredictionsError(
          err instanceof Error ? err.message : "Failed to load your predictions"
        );
      } finally {
        if (!cancelled) {
          setPredictionsLoading(false);
        }
      }
    };

    void loadMyPredictions();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [matchId, isAuthenticated, token, predictionsRefresh, logout]);

  const handlePredictionCreated = useCallback((created: PredictionRecord) => {
    setPredictions((prev) => {
      const exists = prev.some((p) => p._id === created._id);
      if (exists) return prev;
      return [created, ...prev].sort((a, b) => {
        if (a.innings !== b.innings) return b.innings - a.innings;
        return b.over - a.over;
      });
    });
  }, []);

  const handleRefreshPredictions = useCallback(() => {
    setPredictionsLoading(true);
    setPredictionsRefresh((n) => n + 1);
  }, []);

  const appendUniqueChatMessage = useCallback((incoming: ChatMessage) => {
    setChatMessages((prev) => {
      if (prev.some((m) => m._id === incoming._id)) {
        return prev;
      }
      return [...prev, incoming].sort((a, b) =>
        a.createdAt.localeCompare(b.createdAt)
      );
    });
  }, []);

  const applyBallCommentary = useCallback((event: BallCommentaryEvent) => {
    const key = `${event.innings}:${event.seq}`;
    const existing = ballsMapRef.current.get(key);
    if (!existing) {
      return;
    }
    const updated: BallRecord = {
      ...existing,
      commentary: event.commentary,
    };
    ballsMapRef.current.set(key, updated);
    setBalls((prev) =>
      prev.map((b) =>
        b.innings === event.innings && b.seq === event.seq ? updated : b
      )
    );
  }, []);

  const handleRefreshChat = useCallback(() => {
    setChatLoading(true);
    setChatRefresh((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !token) {
      return;
    }

    const controller = new AbortController();
    let cancelled = false;

    const loadChat = async () => {
      try {
        const data = await fetchChatHistory(matchId, token, 50, controller.signal);
        if (cancelled) return;
        setChatMessages((prev) => {
          const map = new Map<string, ChatMessage>();
          for (const msg of data.messages) map.set(msg._id, msg);
          for (const msg of prev) {
            if (msg.matchId === matchId) map.set(msg._id, msg);
          }
          return Array.from(map.values()).sort((a, b) =>
            a.createdAt.localeCompare(b.createdAt)
          );
        });
        setChatError(null);
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        if (err instanceof ApiError && err.status === 401) {
          logout();
          return;
        }
        setChatError(
          err instanceof Error ? err.message : "Failed to load chat history"
        );
      } finally {
        if (!cancelled) {
          setChatLoading(false);
        }
      }
    };

    void loadChat();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [matchId, isAuthenticated, token, chatRefresh, logout]);

  const applyProcessedBall = useCallback((ball: ReplayBall) => {
    const key = `${ball.innings}:${ball.seq}`;
    if (ballsMapRef.current.has(key)) {
      return;
    }

    ballsMapRef.current.set(key, ball);

    // Keep state array strictly ascending by (innings, seq).
    const sorted = Array.from(ballsMapRef.current.values()).sort((a, b) => {
      if (a.innings !== b.innings) return a.innings - b.innings;
      return a.seq - b.seq;
    });
    setBalls(sorted);

    if (isLiveBallEvent(ball)) {
      const ballInn: 1 | 2 = ball.innings === 2 ? 2 : 1;
      const nextInn: 1 | 2 = ball.currentInnings === 2 ? 2 : 1;
      currentInningsRef.current = nextInn;
      lastStatusRef.current = ball.status;

      // Refresh predictions & leaderboard automatically when an over finishes or match transitions.
      if (
        (ball.isLegal &&
          ball.score.legalBalls > 0 &&
          ball.score.legalBalls % 6 === 0) ||
        ball.transitioned !== null
      ) {
        setLeaderboardRefresh((n) => n + 1);
        setPredictionsRefresh((n) => n + 1);
      }

      setMatch((prev) => {
        if (!prev) return prev;

        const updatedInnings = { ...prev.innings };
        updatedInnings[ballInn] = {
          ...updatedInnings[ballInn],
          innings: ballInn,
          runs: ball.score.runs,
          wickets: ball.score.wickets,
          legalBalls: ball.score.legalBalls,
          overs: ball.score.overs,
          runRate: ball.score.runRate,
          extras: ball.score.extras,
          lastSeq: ball.score.lastSeq,
          totalDeliveries: Math.max(
            updatedInnings[ballInn].totalDeliveries,
            ball.seq
          ),
        };

        // On transition to innings 2, headline score resets to innings 2 (0/0)
        // while innings[1] preserves the completed 1st innings summary.
        const nextScore =
          ball.transitioned === "NEW_INNINGS"
            ? {
                runs: 0,
                wickets: 0,
                legalBalls: 0,
                overs: "0.0",
                runRate: 0,
                extras: 0,
                lastSeq: 0,
              }
            : ball.score;

        return {
          ...prev,
          status: ball.status,
          currentInnings: nextInn,
          battingTeam: ball.battingTeam,
          bowlingTeam: ball.bowlingTeam,
          target: ball.target,
          result: ball.result,
          score: nextScore,
          innings: updatedInnings,
        };
      });
    } else {
      // Fallback for historical REST/replay balls without embedded `score` snapshot.
      setMatch((prev) => {
        if (!prev) return prev;
        if (ball.innings !== prev.currentInnings) return prev;

        const runs = prev.score.runs + ball.runs + ball.extras;
        const wickets = prev.score.wickets + (ball.wicket?.isWicket ? 1 : 0);
        const legalBalls = prev.score.legalBalls + (ball.isLegal ? 1 : 0);
        const runRate =
          legalBalls > 0 ? Number(((runs / legalBalls) * 6).toFixed(2)) : 0;

        return {
          ...prev,
          score: {
            runs,
            wickets,
            legalBalls,
            overs: formatOvers(legalBalls),
            runRate,
            extras: prev.score.extras + ball.extras,
            lastSeq: Math.max(prev.score.lastSeq, ball.seq),
          },
        };
      });
    }
  }, []);

  useEffect(() => {
    const abortController = new AbortController();
    let cancelled = false;
    let priming = false;

    const liveProcessor = createReplayProcessor({
      initialLastSeq: 0,
      onBall: (ball) => {
        if (!priming) {
          applyProcessedBall(ball);
        }
      },
    });

    const resetForNewDemoCycle = () => {
      ballsMapRef.current.clear();
      pendingReplayBallsRef.current = [];
      liveProcessor.reset();
      currentInningsRef.current = 1;
      lastStatusRef.current = "live";
      setBalls([]);
    };

    const bootstrap = async () => {
      setIsLoading(true);
      setLoadError(null);
      setConnectionState("connecting");
      setConnectionDetail(undefined);
      ballsMapRef.current.clear();
      pendingReplayBallsRef.current = [];
      setBalls([]);

      try {
        const matchData = await fetchMatchById(matchId, abortController.signal);
        if (cancelled) return;

        currentInningsRef.current = matchData.currentInnings;
        lastStatusRef.current = matchData.status;

        // Fetch existing ball history for current innings using GET /api/matches/:id/balls?since=0
        const history = await fetchMatchBalls(
          matchId,
          0,
          matchData.currentInnings,
          abortController.signal
        );
        if (cancelled) return;

        // Deduplicate & sort historical balls strictly ascending by (innings, seq).
        const seededMap = new Map<string, BallRecord>();
        for (const ball of history) {
          seededMap.set(`${ball.innings}:${ball.seq}`, ball);
        }
        ballsMapRef.current = seededMap;
        const orderedHistory = Array.from(seededMap.values()).sort((a, b) => {
          if (a.innings !== b.innings) return a.innings - b.innings;
          return a.seq - b.seq;
        });

        setMatch(matchData);
        setBalls(orderedHistory);

        // Prime replay cursor silently from the authoritative REST snapshot.
        priming = true;
        liveProcessor.beginReplay();
        liveProcessor.completeReplay(orderedHistory);
        priming = false;

        const initialSince = Math.max(
          liveProcessor.getLastSeq(matchData.currentInnings),
          matchData.score.lastSeq
        );

        const getCursor = () => {
          const inn = currentInningsRef.current;
          const seqFromProcessor = liveProcessor.getLastSeq(inn);
          const seqFromMatch =
            matchRef.current && matchRef.current.currentInnings === inn
              ? matchRef.current.score.lastSeq
              : 0;
          return {
            since: Math.max(seqFromProcessor, seqFromMatch),
            innings: inn,
          };
        };

        let isFirstConnect = true;
        setIsLoading(false);

        const refreshMatchAuthoritative = async () => {
          try {
            const refreshed = await fetchMatchById(matchId, abortController.signal);
            if (!cancelled) {
              currentInningsRef.current = refreshed.currentInnings;
              lastStatusRef.current = refreshed.status;
              setMatch(refreshed);
            }
          } catch {
            // Non-fatal background sync error.
          }
        };

        const client = createMatchSocket({
          matchId,
          getSyncCursor: () =>
            isFirstConnect
              ? { since: initialSince, innings: matchData.currentInnings }
              : getCursor(),
          onStateChange: (state, detail) => {
            if (!cancelled) {
              setConnectionState(state);
              setConnectionDetail(detail);
            }
          },
          onReplayStart: () => {
            isFirstConnect = false;
            pendingReplayBallsRef.current = [];
            liveProcessor.beginReplay();
          },
          onBall: (event: LiveBallEvent) => {
            if (cancelled) return;

            // Detect indefinite demo match restart (completed -> live inn 1 seq 1).
            if (
              lastStatusRef.current === "completed" &&
              event.status === "live" &&
              event.innings === 1 &&
              event.seq === 1
            ) {
              resetForNewDemoCycle();
              liveProcessor.receiveLiveBall(event);
              return;
            }

            liveProcessor.receiveLiveBall(event);
          },
          onReplay: (payload: ReplayPayload) => {
            if (!cancelled) {
              pendingReplayBallsRef.current = payload.balls || [];
            }
          },
          onReplayComplete: () => {
            if (cancelled) return;
            const merged = liveProcessor.completeReplay(
              pendingReplayBallsRef.current
            );
            pendingReplayBallsRef.current = [];
            if (merged.length > 0) {
              void refreshMatchAuthoritative();
            }
          },
          onReplayError: () => {
            if (cancelled) return;
            // Flush any buffered live balls so UI does not stay stuck.
            liveProcessor.completeReplay([]);
            setConnectionDetail("Replay sync failed; resuming live updates");
          },
          onChatMessage: (chatMsg: ChatMessage) => {
            if (!cancelled && chatMsg.matchId === matchId) {
              appendUniqueChatMessage(chatMsg);
            }
          },
          onBallCommentary: (event: BallCommentaryEvent) => {
            if (!cancelled && event.matchId === matchId) {
              applyBallCommentary(event);
            }
          },
        });

        socketClientRef.current = client;
      } catch (err) {
        if (cancelled) return;
        const message =
          err instanceof Error ? err.message : "Failed to connect to Krikbuzz Live";
        setLoadError(message);
        setConnectionState("error");
        setConnectionDetail(message);
        setIsLoading(false);
      }
    };

    void bootstrap();

    return () => {
      cancelled = true;
      abortController.abort();
      if (socketClientRef.current) {
        socketClientRef.current.disconnect();
        socketClientRef.current = null;
      }
    };
  }, [matchId, applyProcessedBall, appendUniqueChatMessage, applyBallCommentary, retryCount]);

  const handleToggleConnection = () => {
    const client = socketClientRef.current;
    if (!client) return;
    if (connectionState === "connected" || connectionState === "connecting") {
      client.disconnect();
    } else {
      client.reconnect();
    }
  };

  if (isLoading) {
    return (
      <main
        aria-busy="true"
        aria-label="Loading live match"
        className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6 sm:py-8"
      >
        <div className="h-56 animate-pulse rounded-2xl border border-slate-200 bg-white p-6">
          <div className="h-5 w-48 rounded bg-slate-200" />
          <div className="mt-6 h-10 w-40 rounded bg-slate-200" />
          <div className="mt-4 h-4 w-64 rounded bg-slate-100" />
        </div>
        <div className="h-64 animate-pulse rounded-2xl border border-slate-200 bg-white p-6">
          <div className="h-4 w-36 rounded bg-slate-200" />
          <div className="mt-4 space-y-3">
            <div className="h-10 rounded bg-slate-100" />
            <div className="h-10 rounded bg-slate-100" />
            <div className="h-10 rounded bg-slate-100" />
          </div>
        </div>
      </main>
    );
  }

  if (loadError || !match) {
    return (
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-12">
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-white p-6 text-center shadow-sm"
        >
          <p className="text-base font-semibold text-red-700">
            Unable to load live match
          </p>
          <p className="mt-2 text-sm text-slate-600">
            {loadError || "Check that the backend server is running on port 5000."}
          </p>
          <button
            type="button"
            onClick={() => setRetryCount((n) => n + 1)}
            className="mt-5 inline-flex items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Retry
          </button>
        </div>
      </main>
    );
  }

  const currentInningsBalls = balls.filter((b) => b.innings === match.currentInnings);
  const recentBalls = currentInningsBalls.slice(-12);
  const visiblePredictions = isAuthenticated ? predictions : [];
  const visibleChatMessages = isAuthenticated
    ? chatMessages.filter((m) => m.matchId === matchId)
    : [];

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-3 py-4 sm:gap-5 sm:px-4 sm:py-6">
      <header className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-600 text-xs font-extrabold text-white"
          >
            KB
          </span>
          <span className="text-sm font-bold tracking-tight text-slate-900">
            Krikbuzz Live
          </span>
        </div>

        <nav aria-label="Account and connection controls" className="flex flex-wrap items-center gap-2">
          {isAuthenticated && user ? (
            <>
              <span className="hidden text-xs font-medium text-slate-600 sm:inline">
                {user.name}
              </span>
              <button
                type="button"
                onClick={logout}
                className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-xs hover:bg-slate-50"
              >
                Sign Out
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="min-h-[34px] rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700"
            >
              Sign In
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleConnection}
            className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-xs hover:bg-slate-50"
          >
            {connectionState === "connected" || connectionState === "connecting"
              ? "Disconnect"
              : "Reconnect"}
          </button>
        </nav>
      </header>

      {connectionState === "reconnecting" && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-800"
        >
          Connection interrupted. Reconnecting and recovering any missed deliveries...
        </div>
      )}

      {connectionState === "disconnected" && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-slate-300 bg-slate-100 px-4 py-2.5 text-xs font-medium text-slate-700"
        >
          Live updates paused. Click Reconnect to recover missed deliveries.
        </div>
      )}

      {connectionState === "error" && connectionDetail && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700"
        >
          {connectionDetail}
        </div>
      )}

      <ScoreboardCard
        match={match}
        recentBalls={recentBalls}
        connectionState={connectionState}
        connectionDetail={connectionDetail}
      />

      <PredictionPanel
        match={match}
        currentInningsBalls={currentInningsBalls}
        predictions={visiblePredictions}
        isAuthenticated={isAuthenticated}
        token={token}
        onRequestLogin={() => setAuthModalOpen(true)}
        onUnauthorized={logout}
        onPredictionCreated={handlePredictionCreated}
        onRefreshPredictions={handleRefreshPredictions}
      />

      <LeaderboardCard
        matchId={matchId}
        currentUserId={user?.id ?? null}
        currentUsername={user?.name ?? null}
        refreshSignal={leaderboardRefresh}
      />

      <MyPredictionsCard
        predictions={visiblePredictions}
        matchTitle={match.title}
        isAuthenticated={isAuthenticated}
        isLoading={predictionsLoading}
        error={predictionsError}
        onRetry={handleRefreshPredictions}
        onRequestLogin={() => setAuthModalOpen(true)}
      />

      <BallFeed balls={currentInningsBalls} innings={match.currentInnings} />

      <AskMatchCard
        matchId={match._id}
        teamAName={match.teams.teamA.name}
        teamBName={match.teams.teamB.name}
      />

      <FanChatCard
        matchId={matchId}
        messages={visibleChatMessages}
        connectionState={connectionState}
        isAuthenticated={isAuthenticated}
        token={token}
        currentUserId={user?.id ?? null}
        isLoading={chatLoading}
        error={chatError}
        onRetry={handleRefreshChat}
        onRequestLogin={() => setAuthModalOpen(true)}
        onUnauthorized={logout}
        onMessageSent={appendUniqueChatMessage}
      />

      <AuthModal open={authModalOpen} onClose={() => setAuthModalOpen(false)} />

      <footer className="px-2 pb-4 pt-2 text-center text-xs text-slate-500">
        Krikbuzz Live · Real-time cricket scores, predictions, moderated chat &amp; grounded AI
      </footer>
    </main>
  );
}
