"use client";

import { useState, type FormEvent } from "react";
import { askMatchQuestion } from "@/services/matchApi";

interface AskMatchCardProps {
  matchId: string;
  teamAName: string;
  teamBName: string;
}

const MAX_LENGTH = 300;

export function AskMatchCard({
  matchId,
  teamAName,
  teamBName,
}: AskMatchCardProps) {
  const [question, setQuestion] = useState("");
  const [lastQuestion, setLastQuestion] = useState<string | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const suggestions = [
    `How many runs has ${teamAName} scored?`,
    `Has ${teamBName} batted yet?`,
    "What happened on the last ball?",
  ];

  const runAsk = async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (!trimmed || isLoading) return;

    setIsLoading(true);
    setError(null);
    setAnswer(null);
    setLastQuestion(trimmed);

    try {
      const res = await askMatchQuestion(matchId, trimmed);
      setAnswer(res.answer);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to answer right now."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void runAsk(question);
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 sm:px-6">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 sm:text-base">
            Ask the Match
          </h2>
          <p className="text-[11px] text-slate-500">
            Grounded strictly in live match data from MongoDB
          </p>
        </div>
        <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-indigo-700">
          AI
        </span>
      </div>

      <div className="space-y-3 px-4 py-4 sm:px-6">
        <div className="flex flex-wrap gap-1.5">
          {suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              disabled={isLoading}
              onClick={() => {
                setQuestion(suggestion);
                void runAsk(suggestion);
              }}
              className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {suggestion}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex items-start gap-2">
          <div className="flex-1">
            <label htmlFor="ask-match-input" className="sr-only">
              Ask a question about this match
            </label>
            <input
              id="ask-match-input"
              type="text"
              maxLength={MAX_LENGTH}
              value={question}
              disabled={isLoading}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "ask-match-error" : undefined}
              onChange={(e) => {
                setQuestion(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Ask about score, overs, extras, wickets, or recent balls..."
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-100"
            />
          </div>
          <button
            type="submit"
            disabled={isLoading || !question.trim()}
            className="min-h-[40px] shrink-0 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isLoading ? "Asking..." : "Ask"}
          </button>
        </form>

        {isLoading && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600"
          >
            Checking match records and generating a grounded answer...
          </div>
        )}

        {error && !isLoading && (
          <div
            id="ask-match-error"
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700"
          >
            {error}
          </div>
        )}

        {answer && !isLoading && (
          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="rounded-xl border border-indigo-200 bg-indigo-50/50 px-4 py-3"
          >
            {lastQuestion && (
              <p className="text-[11px] font-medium text-indigo-700">
                Q: {lastQuestion}
              </p>
            )}
            <p className="mt-1 text-sm leading-relaxed text-slate-900">
              {answer}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
