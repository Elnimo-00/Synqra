import { z } from "zod";

const publicEnvSchema = z.object({
  // Empty means same-origin. The production nginx container proxies /api and /auth.
  VITE_API_BASE_URL: z.union([z.literal(""), z.string().url()]).default(""),
  // Real API traffic is the default. Mocking must be explicitly opted into.
  VITE_USE_MOCK_API: z.enum(["true", "false"]).default("false"),
  VITE_POLL_INTERVAL_MS: z.coerce.number().int().min(1000).default(7000),
  VITE_ENABLE_FUTURE_FEATURES: z.enum(["true", "false"]).default("false"),
});

const parsed = publicEnvSchema.parse(import.meta.env);

export const env = {
  apiBaseUrl: parsed.VITE_API_BASE_URL.replace(/\/$/, ""),
  useMockApi: parsed.VITE_USE_MOCK_API === "true",
  pollIntervalMs: parsed.VITE_POLL_INTERVAL_MS,
  enableFutureFeatures: parsed.VITE_ENABLE_FUTURE_FEATURES === "true",
} as const;
