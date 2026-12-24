"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, sendChatMessage } from "@/services/matchApi";
import type { ChatMessage, ConnectionState } from "@/services/types";

interface FanChatCardProps {
  matchId: string;
  messages: ChatMessage[];
  connectionState: ConnectionState;
  isAuthenticated: boolean;
  token: string | null;
  currentUserId: string | null;
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
  onRequestLogin: () => void;
  onUnauthorized: () => void;
  onMessageSent: (message: ChatMessage) => void;
}

const MAX_LENGTH = 300;

const formatTime = (iso: string): string => {
  try {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
};

export function FanChatCard({
  matchId,
  messages,
  connectionState,
  isAuthenticated,
  token,
  currentUserId,
  isLoading,
  error,
  onRetry,
  onRequestLogin,
  onUnauthorized,
  onMessageSent,
}: FanChatCardProps) {
  const [draft, setDraft] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<{
    kind: "moderation" | "ratelimit" | "error";
    text: string;
  } | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (messages.length > 0) {
      listEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [messages.length]);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!isAuthenticated || !token) {
      onRequestLogin();
      return;
    }

    const trimmed = draft.trim();
    if (!trimmed || isSending) return;

    setIsSending(true);
    setSendError(null);

    try {
      const response = await sendChatMessage(matchId, trimmed, token);
      setDraft("");
      onMessageSent(response.chat);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          onUnauthorized();
          setSendError({
            kind: "error",
            text: "Your session expired. Please sign in again.",
          });
        } else if (err.status === 422) {
          setSendError({
            kind: "moderation",
            text: err.message || "Message blocked by moderation.",
          });
        } else if (err.status === 429) {
          setSendError({
            kind: "ratelimit",
            text: err.message || "Too many messages. Please wait a few seconds.",
          });
        } else {
          setSendError({ kind: "error", text: err.message });
        }
      } else {
        setSendError({
          kind: "error",
          text: err instanceof Error ? err.message : "Failed to send message",
        });
      }
    } finally {
      setIsSending(false);
    }
  };

  const isDisconnected =
    connectionState === "disconnected" || connectionState === "reconnecting";
  const latestMessage = messages.length > 0 ? messages[messages.length - 1] : null;
  const latestChatAnnouncement = latestMessage
    ? `${
        currentUserId && latestMessage.userId === currentUserId
          ? "You"
          : latestMessage.username
      }: ${latestMessage.message}`
    : "";

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 sm:px-6">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 sm:text-base">
            Fan Chat
          </h2>
          <p className="text-[11px] text-slate-500">
            Moderated live chat · max 5 messages per 10s
          </p>
        </div>

        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
            connectionState === "connected"
              ? "bg-emerald-50 text-emerald-700"
              : "bg-slate-100 text-slate-600"
          }`}
        >
          {connectionState === "connected" ? "Live" : connectionState}
        </span>
      </div>

      {!isAuthenticated ? (
        <div className="px-4 py-10 text-center sm:px-6">
          <p className="text-sm font-medium text-slate-800">
            Sign in to join the live fan chat
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Chat history and posting require an authenticated account.
          </p>
          <button
            type="button"
            onClick={onRequestLogin}
            className="mt-4 inline-flex items-center justify-center rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            Sign In to Chat
          </button>
        </div>
      ) : (
        <>
          {isDisconnected && (
            <div
              role="status"
              aria-live="polite"
              className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-800 sm:px-6"
            >
              {connectionState === "reconnecting"
                ? "Reconnecting to live chat..."
                : "Live chat disconnected. Messages may be delayed until reconnected."}
            </div>
          )}

          {/* Announce only the newest incoming chat message politely */}
          <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {latestChatAnnouncement}
          </div>

          {/* Message history */}
          <div className="h-72 overflow-y-auto px-4 py-3 sm:px-6">
            {isLoading ? (
              <div className="space-y-2.5 py-2" aria-busy="true" aria-label="Loading chat messages">
                <div className="h-11 w-3/4 animate-pulse rounded-xl bg-slate-100" />
                <div className="ml-auto h-11 w-2/3 animate-pulse rounded-xl bg-slate-100" />
                <div className="h-11 w-4/5 animate-pulse rounded-xl bg-slate-100" />
              </div>
            ) : error ? (
              <div role="alert" className="flex h-full flex-col items-center justify-center text-center">
                <p className="text-sm font-medium text-red-700">
                  Unable to load chat history
                </p>
                <p className="mt-1 text-xs text-slate-500">{error}</p>
                <button
                  type="button"
                  onClick={onRetry}
                  className="mt-3 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                >
                  Retry
                </button>
              </div>
            ) : messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center">
                <p className="text-sm font-medium text-slate-700">
                  No messages yet
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Be the first fan to cheer for your team!
                </p>
              </div>
            ) : (
              <ul className="space-y-2.5">
                {messages.map((msg) => {
                  const isOwn = Boolean(currentUserId && msg.userId === currentUserId);
                  return (
                    <li
                      key={msg._id}
                      className={`flex flex-col ${isOwn ? "items-end" : "items-start"}`}
                    >
                      <div
                        className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm shadow-2xs ${
                          isOwn
                            ? "bg-emerald-600 text-white"
                            : "border border-slate-200 bg-slate-50 text-slate-900"
                        }`}
                      >
                        <div className="mb-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span
                            className={`font-semibold ${
                              isOwn ? "text-emerald-100" : "text-slate-700"
                            }`}
                          >
                            {isOwn ? "You" : msg.username}
                          </span>
                          {msg.role === "admin" && (
                            <span
                              className={`rounded px-1 py-0.2 text-[9px] font-bold uppercase ${
                                isOwn
                                  ? "bg-white/20 text-white"
                                  : "bg-slate-900 text-white"
                              }`}
                            >
                              Admin
                            </span>
                          )}
                          <span
                            className={`tabular-nums ${
                              isOwn ? "text-emerald-200" : "text-slate-400"
                            }`}
                          >
                            {formatTime(msg.createdAt)}
                          </span>
                        </div>
                        <p className="break-words leading-snug">{msg.message}</p>
                      </div>
                    </li>
                  );
                })}
                <div ref={listEndRef} />
              </ul>
            )}
          </div>

          {/* Composer */}
          <form
            onSubmit={handleSubmit}
            className="border-t border-slate-100 bg-slate-50/70 px-4 py-3 sm:px-6"
          >
            {sendError && (
              <div
                id="fan-chat-send-error"
                role="alert"
                className={`mb-2.5 rounded-lg border px-3 py-2 text-xs font-medium ${
                  sendError.kind === "moderation"
                    ? "border-red-200 bg-red-50 text-red-700"
                    : sendError.kind === "ratelimit"
                      ? "border-amber-200 bg-amber-50 text-amber-800"
                      : "border-red-200 bg-red-50 text-red-700"
                }`}
              >
                {sendError.text}
              </div>
            )}

            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <label htmlFor="fan-chat-input" className="sr-only">
                  Send a chat message
                </label>
                <input
                  id="fan-chat-input"
                  type="text"
                  maxLength={MAX_LENGTH}
                  value={draft}
                  disabled={isSending}
                  aria-invalid={Boolean(sendError)}
                  aria-describedby={sendError ? "fan-chat-send-error" : undefined}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    if (sendError) setSendError(null);
                  }}
                  placeholder="Write a message..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100 disabled:bg-slate-100"
                />
                <p className="mt-1 text-right text-[10px] tabular-nums text-slate-400">
                  {draft.length}/{MAX_LENGTH}
                </p>
              </div>
              <button
                type="submit"
                disabled={isSending || !draft.trim()}
                className="mb-4 min-h-[40px] shrink-0 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSending ? "Sending..." : "Send"}
              </button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
