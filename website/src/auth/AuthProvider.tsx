/* eslint-disable react-refresh/only-export-components -- The provider and its hook intentionally share one auth module. */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { authApi } from "../api/auth.api";
import { UNAUTHORIZED_EVENT } from "../api/client";
import type { AuthUser, LoginRequest, UserRole } from "../types/auth";

interface AuthContextValue {
  user: AuthUser | null;
  accessToken: string | null;
  isLoading: boolean;
  login: (credentials: LoginRequest) => Promise<AuthUser>;
  logout: () => void;
  hasRole: (...roles: UserRole[]) => boolean;
  hospitalId: string | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const TOKEN_KEY = "equilibrium.accessToken";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(() => sessionStorage.getItem(TOKEN_KEY));
  const [isLoading, setIsLoading] = useState(Boolean(accessToken));

  const logout = useCallback(() => {
    sessionStorage.removeItem(TOKEN_KEY);
    setAccessToken(null);
    setUser(null);
    setIsLoading(false);
  }, []);

  useEffect(() => {
    if (!accessToken) return;
    authApi.me(accessToken).then(setUser).catch(logout).finally(() => setIsLoading(false));
  }, [accessToken, logout]);

  useEffect(() => {
    window.addEventListener(UNAUTHORIZED_EVENT, logout);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, logout);
  }, [logout]);

  const login = useCallback(async (credentials: LoginRequest) => {
    const response = await authApi.login(credentials);
    sessionStorage.setItem(TOKEN_KEY, response.token);
    setAccessToken(response.token);
    setUser(response.user);
    return response.user;
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    user, accessToken, isLoading, login, logout,
    hasRole: (...roles) => Boolean(user && roles.includes(user.role)),
    hospitalId: user?.hospital_id ?? null,
  }), [accessToken, isLoading, login, logout, user]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
