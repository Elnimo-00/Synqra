"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { AUTH_STORAGE_KEY } from "./api";
import type { User } from "./types";

type AuthState = { token: string; user: User };

type AuthContextValue = {
  auth: AuthState | null;
  loading: boolean;
  login: (token: string, user: User) => void;
  logout: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // localStorage only exists in the browser, so it's read once after mount.
    try {
      const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time load, not a render cascade
      if (raw) setAuth(JSON.parse(raw));
    } catch {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
    }
    setLoading(false);
  }, []);

  function login(token: string, user: User) {
    const next = { token, user };
    setAuth(next);
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(next));
  }

  function logout() {
    setAuth(null);
    window.localStorage.removeItem(AUTH_STORAGE_KEY);
  }

  return <AuthContext.Provider value={{ auth, loading, login, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
