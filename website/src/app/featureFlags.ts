import { env } from "../config/env";

export const featureFlags = {
  useMockApi: env.useMockApi,
  enableFutureFeatures: env.enableFutureFeatures,
  enableAllocations: false,
  enableTransfers: false,
  enableInventoryLots: false,
  enablePartialFulfillment: false,
  enableSubstitutions: false,
} as const;
