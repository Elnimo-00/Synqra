import type { CatalogItem } from "./catalog";
import type { SupplyRequest } from "./requests";

export interface Hospital {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
}

export type SuggestionStatus = "PENDING" | "CONFIRMED" | "DISMISSED" | "RESOLVED";

/** Drafted by the shortage watcher; a person confirms (creates a real request) or dismisses it. */
export interface Suggestion {
  id: number;
  item: CatalogItem;
  quantity_available: number;
  par_quantity: number;
  open_request_quantity: number;
  suggested_quantity: number;
  reason: string;
  status: SuggestionStatus;
  request_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface ConfirmSuggestionResponse { suggestion_id: number; status: "CONFIRMED"; request: SupplyRequest; }
export interface DismissSuggestionResponse { suggestion_id: number; status: "DISMISSED"; }

export type Recommendation = "ACCEPT" | "CONSIDER_DECLINING" | "DECLINE" | "NONE";

export interface Advice {
  request_id: number;
  recommendation: Recommendation;
  explanation: string;
  reasons: string[];
  source: "claude" | "rules";
  facts: {
    quantity: number;
    urgency: string;
    hours_left: number | null;
    my_stock: number;
    my_target: number | null;
    others_can_cover: number;
    competing_requests: number;
    signal: string | null;
  };
}

export interface DemandSignal {
  id: number;
  item: { id: number; name: string };
  multiplier: number;
  region: string;
  summary: string;
  sources: string[];
  origin: "scout" | "manual";
  active: boolean;
  expires_at: string;
  created_at: string;
}

export type AgentName = "scout" | "watcher" | "advisor" | "admin";

export interface AgentEvent {
  id: number;
  agent: AgentName;
  kind: string;
  hospital_id: string | null;
  item: { id: number; name: string } | null;
  message: string;
  data: Record<string, unknown> | null;
  created_at: string;
}

export interface AgentEventsPage { events: AgentEvent[]; last_id: number | null; }
