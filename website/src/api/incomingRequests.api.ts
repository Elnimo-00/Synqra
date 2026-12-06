import type { AcceptIncomingResponse, IncomingRequest, RejectIncomingResponse, TargetStatus } from "../types/requests";
import { apiRequest } from "./client";

export const incomingRequestsApi = {
  /** No status = still-open only; "ALL" = full history (accepted/closed too). */
  list: (token: string, status?: TargetStatus | "ALL") => apiRequest<IncomingRequest[]>(`/api/v1/incoming-requests${status ? `?status=${status}` : ""}`, { token }),
  accept: (token: string, requestId: number) => apiRequest<AcceptIncomingResponse>(`/api/v1/incoming-requests/${requestId}/accept`, { method: "POST", token }),
  reject: (token: string, requestId: number) => apiRequest<RejectIncomingResponse>(`/api/v1/incoming-requests/${requestId}/reject`, { method: "POST", token }),
};
