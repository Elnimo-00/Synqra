import type {
  AdminOverview,
  AssetChunk,
  AssetStatus,
  DemandSignal,
  Hospital,
  Role,
  SimulateOutbreakPayload,
  Transaction,
} from "./types";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(
  path: string,
  options: RequestInit & { token?: string } = {}
): Promise<T> {
  const { token, headers, body, ...rest } = options;
  const isFormData = body instanceof FormData;

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...rest,
    body,
    headers: {
      ...(body && !isFormData ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });

  if (!res.ok) {
    let detail = res.statusText;
    try {
      const parsed = await res.json();
      detail = parsed.detail ?? detail;
    } catch {
      // response body wasn't JSON -- fall back to statusText
    }
    throw new ApiError(res.status, detail);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  login: (username: string, password: string) =>
    request<{ token: string; role: Role; hospital_id: string | null }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),

  myAssets: (token: string) => request<AssetChunk[]>("/hospitals/me/assets", { token }),

  myStatus: (token: string) => request<AssetStatus[]>("/hospitals/me/status", { token }),

  myTransactions: (token: string) => request<Transaction[]>("/hospitals/me/transactions", { token }),

  uploadAsset: (token: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<{ filename: string; chunks_stored: number }>("/hospitals/me/assets/upload", {
      method: "POST",
      token,
      body: form,
    });
  },

  approveTransaction: (token: string, id: number) =>
    request<Transaction>(`/hospitals/me/transactions/${id}/approve`, { method: "POST", token }),

  rejectTransaction: (token: string, id: number) =>
    request<Transaction>(`/hospitals/me/transactions/${id}/reject`, { method: "POST", token }),

  adminHospitals: (token: string) => request<Hospital[]>("/admin/hospitals", { token }),

  adminOverview: (token: string) => request<AdminOverview>("/admin/overview", { token }),

  simulateOutbreak: (token: string, payload: SimulateOutbreakPayload) =>
    request<DemandSignal>("/admin/simulate-outbreak", {
      method: "POST",
      token,
      body: JSON.stringify(payload),
    }),

  activeSignals: (token: string) => request<DemandSignal[]>("/admin/signals", { token }),

  // Omit category to end every active outbreak.
  endOutbreak: (token: string, category?: string) =>
    request<{ deactivated: number }>("/admin/end-outbreak", {
      method: "POST",
      token,
      body: JSON.stringify(category ? { category } : {}),
    }),
};
