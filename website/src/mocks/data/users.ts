import type { AuthUser } from "../../types/auth";
export const mockUsers: Record<string, AuthUser> = {
  "hospital-a-requester": { id: 1, name: "Northside Requester", role: "requester", hospital_id: "hospital-a" },
  "hospital-b-manager": { id: 2, name: "Priya Menon", role: "inventory_manager", hospital_id: "hospital-b" },
  "hospital-a-manager": { id: 3, name: "Northside Manager", role: "inventory_manager", hospital_id: "hospital-a" },
  "hospital-b-requester": { id: 4, name: "Riverside Requester", role: "requester", hospital_id: "hospital-b" },
  "hospital-c-manager": { id: 5, name: "Lakeview Manager", role: "inventory_manager", hospital_id: "hospital-c" },
  "hospital-c-requester": { id: 6, name: "Lakeview Requester", role: "requester", hospital_id: "hospital-c" },
  "admin": { id: 7, name: "Platform Admin", role: "admin", hospital_id: null },
};
