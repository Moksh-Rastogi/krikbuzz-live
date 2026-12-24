"use client";

import type { ConnectionState } from "@/services/types";

interface ConnectionBadgeProps {
  state: ConnectionState;
  detail?: string;
}

const STATE_CONFIG: Record<
  ConnectionState,
  { label: string; dotClass: string; badgeClass: string }
> = {
  connecting: {
    label: "Connecting",
    dotClass: "bg-amber-500",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
  },
  connected: {
    label: "Live",
    dotClass: "bg-emerald-500",
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
  },
  reconnecting: {
    label: "Reconnecting",
    dotClass: "bg-amber-500",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
  },
  disconnected: {
    label: "Disconnected",
    dotClass: "bg-slate-400",
    badgeClass: "bg-slate-100 text-slate-700 border-slate-300",
  },
  error: {
    label: "Error",
    dotClass: "bg-red-500",
    badgeClass: "bg-red-50 text-red-700 border-red-200",
  },
};

export function ConnectionBadge({ state, detail }: ConnectionBadgeProps) {
  const cfg = STATE_CONFIG[state];

  return (
    <span
      role="status"
      aria-live="polite"
      aria-atomic="true"
      title={detail || cfg.label}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${cfg.badgeClass}`}
    >
      <span className={`h-2 w-2 rounded-full ${cfg.dotClass}`} aria-hidden="true" />
      <span>{cfg.label}</span>
    </span>
  );
}
