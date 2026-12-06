import type { Advice, AgentEventsPage, ConfirmSuggestionResponse, DemandSignal, DismissSuggestionResponse, Hospital, Suggestion } from "../types/agents";
import { apiRequest } from "./client";

export const hospitalsApi = {
  list: (token: string) => apiRequest<Hospital[]>("/api/v1/hospitals", { token }),
};

export const agentsApi = {
  suggestions: (token: string) => apiRequest<Suggestion[]>("/api/v1/suggestions", { token }),
  confirmSuggestion: (token: string, id: number) =>
    apiRequest<ConfirmSuggestionResponse>(`/api/v1/suggestions/${id}/confirm`, { method: "POST", token, body: {} }),
  dismissSuggestion: (token: string, id: number) =>
    apiRequest<DismissSuggestionResponse>(`/api/v1/suggestions/${id}/dismiss`, { method: "POST", token }),
  advice: (token: string, requestId: number) => apiRequest<Advice>(`/api/v1/incoming-requests/${requestId}/advice`, { token }),
  signals: (token: string) => apiRequest<DemandSignal[]>("/api/v1/signals", { token }),
  /** Cursor-based queue read: no afterId = latest page; afterId = only newer events. */
  events: (token: string, afterId?: number | null, limit = 30) =>
    apiRequest<AgentEventsPage>(`/api/v1/agent-events?limit=${limit}${afterId ? `&after_id=${afterId}` : ""}`, { token }),
};
