export type Role = "hospital" | "admin";

export type Hospital = {
  id: string;
  name: string;
  rag_url: string;
};

export type AssetChunk = {
  content: string;
  score?: number;
  metadata: Record<string, unknown>;
};

export type AssetStatus = {
  item_description: string;
  category: string | null;
  quantity: number | string | null;
  unit: string | null;
  par_level: number | string | null;
  status: "surplus" | "deficit" | "ok";
  as_of: string;
};

// /admin/overview returns full rows (SELECT *), which include the hospital_id
// the per-hospital /hospitals/me/status endpoint omits since it's already scoped.
export type HospitalAssetStatusRow = AssetStatus & {
  id: number;
  hospital_id: string;
};

export type Transaction = {
  id: number;
  from_hospital: string | null;
  to_hospital: string | null;
  item_description: string;
  category: string | null;
  quantity: number | string | null;
  status: string;
  approved_by_from: boolean;
  approved_by_to: boolean;
  created_at: string;
  updated_at: string;
  notes: string | null;
};

export type PipelineHealthSnapshot = {
  transactions_by_status: Record<string, number>;
  open_deficits: number;
  open_surplus: number;
};

export type PipelineHealth = {
  snapshot: PipelineHealthSnapshot;
  recorded_at: string;
} | null;

export type AdminOverview = {
  asset_status: HospitalAssetStatusRow[];
  transactions: Transaction[];
  pipeline_health: PipelineHealth;
};

export type SimulateOutbreakPayload = {
  category: string;
  region?: string;
  demand_multiplier: number;
  source?: string;
};

export type DemandSignal = {
  id: number;
  category: string;
  region: string;
  demand_multiplier: number | string;
  source: string | null;
  detected_at: string;
  active: boolean;
};
