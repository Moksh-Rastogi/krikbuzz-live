"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { askMatchQuestion } from "@/services/matchApi";
import {
  getSpeechRecognitionConstructor,
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  mapSpeechRecognitionError,
  mergeTranscript,
  type SpeechRecognitionLike,
} from "@/services/speech";

interface AskMatchCardProps {
  matchId: string;
  teamAName: string;
  teamBName: string;
}

interface AskHistoryItem {
  id: string;
  question: string;
  answer: string;
}

const MAX_LENGTH = 300;
const MAX_HISTORY = 5;

const noopSubscribe = () => () => {};

export function AskMatchCard({
  matchId,
  teamAName,
  teamBName,
}: AskMatchCardProps) {
  const [question, setQuestion] = useState("");
  const [history, setHistory] = useState<AskHistoryItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  // Hydration-safe capability detection (avoids SSR mismatch & setState-in-effect warnings).
  const speechSupported = useSyncExternalStore(
    noopSubscribe,
    isSpeechRecognitionSupported,
    () => true
  );
  const ttsSupported = useSyncExternalStore(
    noopSubscribe,
    isSpeechSynthesisSupported,
    () => false
  );

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const baseDraftRef = useRef("");
  const finalTranscriptRef = useRef("");
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const idCounterRef = useRef(0);

  const suggestions = [
    `How many runs has ${teamAName} scored?`,
    `Has ${teamBName} batted yet?`,
    "What happened on the last ball?",
  ];

  // Auto-resize textarea height cleanly as user types or dictates.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [question]);

  const stopListening = useCallback((abort = false) => {
    const rec = recognitionRef.current;
    if (!rec) {
      setIsListening(false);
      return;
    }
    try {
      if (abort) {
        rec.onstart = null;
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.abort();
        recognitionRef.current = null;
      } else {
        rec.stop();
      }
    } catch {
      recognitionRef.current = null;
    }
    setIsListening(false);
  }, []);

  const stopSpeaking = useCallback(() => {
    if (isSpeechSynthesisSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore browser cancel errors.
      }
    }
    activeUtteranceRef.current = null;
    setSpeakingId(null);
  }, []);

  // Clean up speech recognition and speech synthesis on unmount.
  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onstart = null;
          recognitionRef.current.onresult = null;
          recognitionRef.current.onerror = null;
          recognitionRef.current.onend = null;
          recognitionRef.current.abort();
        } catch {
          // Ignore unmount abort errors.
        }
        recognitionRef.current = null;
      }
      if (isSpeechSynthesisSupported()) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore unmount cancel errors.
        }
      }
    };
  }, []);

  // Unified submission handler reused by typed input, voice transcription, and suggestions.
  const runAsk = useCallback(
    async (rawQuestion: string) => {
      const trimmed = rawQuestion.trim();
      if (!trimmed || isLoading) return;

      // Stop listening cleanly when the user manually clicks Send.
      if (isListening) {
        stopListening(false);
      }

      setIsLoading(true);
      setError(null);
      setVoiceError(null);

      try {
        const res = await askMatchQuestion(matchId, trimmed);
        idCounterRef.current += 1;
        const entry: AskHistoryItem = {
          id: `${matchId}-${idCounterRef.current}-${Date.now()}`,
          question: trimmed,
          answer: res.answer,
        };
        setHistory((prev) => [entry, ...prev].slice(0, MAX_HISTORY));
        setQuestion("");
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Unable to answer right now."
        );
      } finally {
        setIsLoading(false);
      }
    },
    [matchId, isLoading, isListening, stopListening]
  );

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void runAsk(question);
  };

  const handleTextareaKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!isLoading && question.trim()) {
        void runAsk(question);
      }
    }
  };

  const handleToggleVoice = () => {
    if (isLoading) return;

    if (isListening) {
      stopListening(false);
      return;
    }

    const RecognitionCtor = getSpeechRecognitionConstructor();
    if (!RecognitionCtor) {
      setVoiceError(
        "Voice input is not supported in this browser. You can type your question instead."
      );
      return;
    }

    setVoiceError(null);
    setError(null);
    baseDraftRef.current = question;
    finalTranscriptRef.current = "";

    // Ensure no stale recognition instance remains attached.
    if (recognitionRef.current) {
      stopListening(true);
    }

    try {
      const recognition = new RecognitionCtor();
      recognition.lang =
        typeof navigator !== "undefined" && navigator.language
          ? navigator.language
          : "en-US";
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setIsListening(true);
      };

      recognition.onresult = (event) => {
        let interim = "";
        let finalText = "";

        for (let i = 0; i < event.results.length; i += 1) {
          const result = event.results[i];
          const chunk = result?.[0]?.transcript || "";
          if (result?.isFinal) {
            finalText += ` ${chunk}`;
          } else {
            interim += ` ${chunk}`;
          }
        }

        finalTranscriptRef.current = finalText;
        const combined = `${finalText} ${interim}`.trim();
        // Populate the unified input ONLY — never auto-submit recognized speech.
        setQuestion(mergeTranscript(baseDraftRef.current, combined, MAX_LENGTH));
      };

      recognition.onerror = (event) => {
        const msg = mapSpeechRecognitionError(event.error);
        if (msg) {
          setVoiceError(msg);
        }
        setIsListening(false);
      };

      recognition.onend = () => {
        recognitionRef.current = null;
        setIsListening(false);
        textareaRef.current?.focus();
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      setVoiceError(
        "Unable to start microphone input. Check permissions or type your question."
      );
    }
  };

  const handleToggleSpeak = (item: AskHistoryItem) => {
    if (!ttsSupported) {
      return;
    }

    if (speakingId === item.id) {
      stopSpeaking();
      return;
    }

    // Cancel any currently playing response before starting another.
    stopSpeaking();

    try {
      const utterance = new window.SpeechSynthesisUtterance(item.answer);
      utterance.lang =
        typeof navigator !== "undefined" && navigator.language
          ? navigator.language
          : "en-US";
      utterance.onend = () => {
        if (activeUtteranceRef.current === utterance) {
          activeUtteranceRef.current = null;
          setSpeakingId(null);
        }
      };
      utterance.onerror = () => {
        if (activeUtteranceRef.current === utterance) {
          activeUtteranceRef.current = null;
          setSpeakingId(null);
        }
      };

      activeUtteranceRef.current = utterance;
      setSpeakingId(item.id);
      window.speechSynthesis.speak(utterance);
    } catch {
      activeUtteranceRef.current = null;
      setSpeakingId(null);
    }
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

        {/* Unified ChatGPT-style text + voice composer */}
        <form onSubmit={handleSubmit}>
          <label htmlFor="ask-match-input" className="sr-only">
            Ask a question about this match
          </label>
          <div
            className={`flex items-end gap-1.5 rounded-3xl border bg-white py-1.5 pl-4 pr-2 shadow-xs transition-colors ${
              isListening
                ? "border-red-400 ring-2 ring-red-100"
                : "border-slate-300 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-100"
            }`}
          >
            <textarea
              ref={textareaRef}
              id="ask-match-input"
              rows={1}
              maxLength={MAX_LENGTH}
              value={question}
              disabled={isLoading}
              aria-invalid={Boolean(error || voiceError)}
              aria-describedby={
                error
                  ? "ask-match-error"
                  : voiceError
                    ? "ask-match-voice-error"
                    : !speechSupported
                      ? "ask-match-voice-unsupported"
                      : undefined
              }
              onChange={(e) => {
                setQuestion(e.target.value);
                if (error) setError(null);
              }}
              onKeyDown={handleTextareaKeyDown}
              placeholder="Ask anything about this match..."
              className="max-h-32 min-h-[36px] min-w-0 flex-1 resize-none bg-transparent py-1.5 text-sm leading-5 text-slate-900 placeholder:text-slate-400 outline-none disabled:cursor-not-allowed disabled:text-slate-500"
            />

            <button
              type="button"
              onClick={handleToggleVoice}
              disabled={isLoading || !speechSupported}
              aria-pressed={isListening}
              aria-label={
                !speechSupported
                  ? "Voice input not supported in this browser"
                  : isListening
                    ? "Stop voice input"
                    : "Start voice input"
              }
              title={
                !speechSupported
                  ? "Voice input not supported in this browser"
                  : isListening
                    ? "Stop listening"
                    : "Speak your question"
              }
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                isListening
                  ? "animate-pulse bg-red-600 text-white hover:bg-red-700"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              {isListening ? (
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  className="h-4 w-4 fill-current"
                >
                  <rect x="6" y="6" width="12" height="12" rx="2" />
                </svg>
              ) : (
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-4 w-4"
                >
                  <rect x="9" y="3" width="6" height="11" rx="3" />
                  <path d="M5 11a7 7 0 0 0 14 0" />
                  <line x1="12" y1="18" x2="12" y2="21" />
                </svg>
              )}
            </button>

            <button
              type="submit"
              disabled={isLoading || !question.trim()}
              aria-label={isLoading ? "Sending question" : "Send question"}
              title={isLoading ? "Sending..." : "Send question"}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              {isLoading ? (
                <span
                  aria-hidden="true"
                  className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white"
                />
              ) : (
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-4 w-4"
                >
                  <line x1="12" y1="19" x2="12" y2="5" />
                  <polyline points="6 11 12 5 18 11" />
                </svg>
              )}
            </button>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2 text-[11px]">
            <div>
              {isListening && (
                <span
                  role="status"
                  aria-live="polite"
                  className="inline-flex items-center gap-1.5 font-medium text-red-600"
                >
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 rounded-full bg-red-600"
                  />
                  Listening... speak now, then edit or press Send.
                </span>
              )}
              {!isListening && !speechSupported && (
                <span
                  id="ask-match-voice-unsupported"
                  className="text-slate-500"
                >
                  Voice input isn&apos;t supported in this browser — type your question above.
                </span>
              )}
            </div>
            <span className="ml-auto tabular-nums text-slate-400">
              {question.length}/{MAX_LENGTH}
            </span>
          </div>
        </form>

        {voiceError && !isListening && (
          <div
            id="ask-match-voice-error"
            role="alert"
            className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-800"
          >
            {voiceError}
          </div>
        )}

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

        {history.length > 0 && (
          <div className="space-y-2.5">
            {history.map((item, index) => {
              const isSpeaking = speakingId === item.id;
              return (
                <div
                  key={item.id}
                  role={index === 0 && !isLoading ? "status" : undefined}
                  aria-live={index === 0 && !isLoading ? "polite" : undefined}
                  aria-atomic={index === 0 && !isLoading ? "true" : undefined}
                  className={`rounded-xl border px-4 py-3 ${
                    index === 0
                      ? "border-indigo-200 bg-indigo-50/50"
                      : "border-slate-200 bg-slate-50/60"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[11px] font-medium text-indigo-700">
                      Q: {item.question}
                    </p>
                    {ttsSupported && (
                      <button
                        type="button"
                        onClick={() => handleToggleSpeak(item)}
                        aria-pressed={isSpeaking}
                        aria-label={
                          isSpeaking
                            ? "Stop reading answer aloud"
                            : "Read answer aloud"
                        }
                        title={isSpeaking ? "Stop playback" : "Read aloud"}
                        className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors ${
                          isSpeaking
                            ? "border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        {isSpeaking ? (
                          <>
                            <svg
                              aria-hidden="true"
                              viewBox="0 0 24 24"
                              className="h-3 w-3 fill-current"
                            >
                              <rect x="6" y="6" width="12" height="12" rx="2" />
                            </svg>
                            <span>Stop</span>
                          </>
                        ) : (
                          <>
                            <svg
                              aria-hidden="true"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              className="h-3 w-3"
                            >
                              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                              <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                              <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                            </svg>
                            <span>Listen</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                  <p className="mt-1 text-sm leading-relaxed text-slate-900">
                    {item.answer}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
