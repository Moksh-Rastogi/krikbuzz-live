import { getApiBaseUrl } from "./matchApi";
import type { AuthUser } from "./types";

interface LoginResponse {
  token: string;
  user: {
    name: string;
    email: string;
    role: "fan" | "admin";
  };
}

interface SignupResponse {
  message: string;
  user: {
    name: string;
    email: string;
    role: "fan" | "admin";
  };
}

export const extractUserIdFromToken = (token: string | null): string | null => {
  if (!token || !token.includes(".")) return null;
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = JSON.parse(window.atob(base64)) as { id?: unknown };
    return typeof decoded.id === "string" ? decoded.id : null;
  } catch {
    return null;
  }
};

const parseAuthError = async (response: Response, fallback: string): Promise<string> => {
  try {
    const body = (await response.json()) as { message?: string; error?: string };
    return body.message || body.error || fallback;
  } catch {
    return fallback;
  }
};

export const loginUser = async (
  email: string,
  password: string
): Promise<{ token: string; user: AuthUser }> => {
  const res = await fetch(`${getApiBaseUrl()}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });

  if (!res.ok) {
    throw new Error(await parseAuthError(res, "Invalid email or password"));
  }

  const data = (await res.json()) as LoginResponse;
  const id = extractUserIdFromToken(data.token);
  return {
    token: data.token,
    user: {
      id,
      name: data.user.name,
      email: data.user.email,
      role: data.user.role,
    },
  };
};

export const signupUser = async (
  name: string,
  email: string,
  password: string
): Promise<SignupResponse> => {
  const res = await fetch(`${getApiBaseUrl()}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, email, password }),
  });

  if (!res.ok) {
    throw new Error(await parseAuthError(res, "Unable to create account"));
  }

  return (await res.json()) as SignupResponse;
};
