export type UserRole = "requester" | "inventory_manager" | "admin";

export interface AuthUser {
  id: number;
  name: string;
  role: UserRole;
  hospital_id: string | null;
}

export interface LoginRequest { username: string; password: string; }
export interface LoginResponse { token: string; user: AuthUser; }
