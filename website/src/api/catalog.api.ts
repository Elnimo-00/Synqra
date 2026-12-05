import type { CatalogItem } from "../types/catalog";
import { apiRequest } from "./client";

export const catalogApi = { list: (token: string) => apiRequest<CatalogItem[]>("/api/v1/items", { token }) };
