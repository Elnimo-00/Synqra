import type { AuthUser, LoginRequest, LoginResponse } from "../types/auth";
import { apiRequest } from "./client";

export const authApi = {
  login: (payload: LoginRequest) => apiRequest<LoginResponse>("/auth/login", { method: "POST", body: payload }),
  me: (token: string) => apiRequest<AuthUser>("/auth/me", { token }),
};
