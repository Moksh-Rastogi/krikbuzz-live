"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { extractUserIdFromToken } from "@/services/authApi";
import type { AuthUser } from "@/services/types";

const TOKEN_KEY = "token";
const USER_KEY = "user";
const AUTH_CHANGE_EVENT = "krikbuzz-auth-change";
const EMPTY_SNAPSHOT = "";

interface AuthContextValue {
  token: string | null;
  user: AuthUser | null;
  isAuthenticated: boolean;
  setSession: (token: string, user: AuthUser) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const subscribeAuthStore = (callback: () => void) => {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", callback);
  window.addEventListener(AUTH_CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(AUTH_CHANGE_EVENT, callback);
  };
};

const readAuthSnapshot = (): string => {
  if (typeof window === "undefined") return EMPTY_SNAPSHOT;
  try {
    const token = window.localStorage.getItem(TOKEN_KEY);
    if (!token) return EMPTY_SNAPSHOT;
    const rawUser = window.localStorage.getItem(USER_KEY);
    return JSON.stringify({ token, rawUser });
  } catch {
    return EMPTY_SNAPSHOT;
  }
};

const parseAuthSnapshot = (
  snapshot: string
): { token: string | null; user: AuthUser | null } => {
  if (!snapshot) return { token: null, user: null };
  try {
    const { token, rawUser } = JSON.parse(snapshot) as {
      token?: string;
      rawUser?: string | null;
    };
    if (!token) return { token: null, user: null };

    const tokenId = extractUserIdFromToken(token);
    if (!rawUser) {
      return {
        token,
        user: { id: tokenId, name: "Fan", email: "", role: "fan" },
      };
    }

    const parsed = JSON.parse(rawUser) as Partial<AuthUser> & { _id?: string };
    return {
      token,
      user: {
        id: parsed.id || parsed._id || tokenId,
        name: parsed.name || "Fan",
        email: parsed.email || "",
        role: parsed.role === "admin" ? "admin" : "fan",
      },
    };
  } catch {
    return { token: null, user: null };
  }
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const snapshot = useSyncExternalStore(
    subscribeAuthStore,
    readAuthSnapshot,
    () => EMPTY_SNAPSHOT
  );

  const { token, user } = useMemo(() => parseAuthSnapshot(snapshot), [snapshot]);

  const setSession = useCallback((nextToken: string, nextUser: AuthUser) => {
    if (typeof window === "undefined") return;
    const userPayload: AuthUser = {
      id: nextUser.id || extractUserIdFromToken(nextToken),
      name: nextUser.name,
      email: nextUser.email,
      role: nextUser.role,
    };
    window.localStorage.setItem(TOKEN_KEY, nextToken);
    window.localStorage.setItem(USER_KEY, JSON.stringify(userPayload));
    window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
  }, []);

  const logout = useCallback(() => {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(USER_KEY);
    window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      token,
      user,
      isAuthenticated: Boolean(token && user),
      setSession,
      logout,
    }),
    [token, user, setSession, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = (): AuthContextValue => {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
};
