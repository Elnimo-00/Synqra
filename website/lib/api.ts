import type {
  CreatedRequest, Hospital, IncomingRequest, InventoryRow, Item, MyRequest, NewRequest,
  TargetStatus, UploadResult, User,
} from "./types";

// Empty = same origin: in production nginx serves this site and proxies /api and /auth to
// backend-api, so no URL is baked in. For `npm run dev`, set NEXT_PUBLIC_API_BASE_URL=http://localhost:8000.
const BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";
const STORAGE_KEY = "equilibrium-auth";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function token(): string | null {
  try {
    return JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null")?.token ?? null;
  } catch {
    return null;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const t = token();
  if (t) headers.set("Authorization", `Bearer ${t}`);
  if (init.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const res = await fetch(`${BASE}${path}`, { ...init, headers });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      detail = (await res.json()).detail ?? detail;
    } catch {}
    if (res.status === 401 && !path.startsWith("/auth/login")) {
      window.localStorage.removeItem(STORAGE_KEY);
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- outside React; hard reset on expired token
      window.location.href = "/login";
    }
    throw new ApiError(res.status, typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  return res.json() as Promise<T>;
}

export const AUTH_STORAGE_KEY = STORAGE_KEY;

export const api = {
  login: (username: string, password: string) =>
    request<{ token: string; user: User }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  me: () => request<User>("/auth/me"),
  items: () => request<Item[]>("/api/v1/items"),
  hospitals: () => request<Hospital[]>("/api/v1/hospitals"),
  inventory: () => request<InventoryRow[]>("/api/v1/inventory"),
  setInventory: (itemId: number, quantity: number) =>
    request<InventoryRow>(`/api/v1/inventory/${itemId}`, {
      method: "PATCH",
      body: JSON.stringify({ quantity_available: quantity }),
    }),
  uploadInventory: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<UploadResult>("/api/v1/inventory/upload", { method: "POST", body: form });
  },
  createRequest: (body: NewRequest) =>
    request<CreatedRequest>("/api/v1/requests", { method: "POST", body: JSON.stringify(body) }),
  myRequests: () => request<MyRequest[]>("/api/v1/requests/mine"),
  cancelRequest: (id: number) => request<unknown>(`/api/v1/requests/${id}/cancel`, { method: "POST" }),
  incoming: (status?: TargetStatus) =>
    request<IncomingRequest[]>(`/api/v1/incoming-requests${status ? `?status=${status}` : ""}`),
  accept: (id: number) =>
    request<{ remaining_inventory: number }>(`/api/v1/incoming-requests/${id}/accept`, { method: "POST" }),
  reject: (id: number) => request<unknown>(`/api/v1/incoming-requests/${id}/reject`, { method: "POST" }),
};
