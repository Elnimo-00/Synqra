import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "react-router-dom";
import { queryClient } from "./app/queryClient";
import { router } from "./app/router";
import { AuthProvider } from "./auth/AuthProvider";
import { featureFlags } from "./app/featureFlags";
import "./styles/tokens.css";
import "./styles/global.css";
import "./styles/utilities.css";
import "./styles/agents.css";

async function enableMocking() {
  if (!import.meta.env.DEV || !featureFlags.useMockApi) return;
  const { worker } = await import("./mocks/browser");
  await worker.start();
}

enableMocking().then(() => createRoot(document.getElementById("root")!).render(<StrictMode><QueryClientProvider client={queryClient}><AuthProvider><RouterProvider router={router} /></AuthProvider></QueryClientProvider></StrictMode>));
