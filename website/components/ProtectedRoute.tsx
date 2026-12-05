"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import type { Role } from "@/lib/types";

export function ProtectedRoute({
  role,
  children,
}: {
  role: Role;
  children: React.ReactNode;
}) {
  const { auth, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (!auth || auth.role !== role) {
      router.replace("/login");
    }
  }, [auth, loading, role, router]);

  if (loading || !auth || auth.role !== role) {
    return (
      <p className="p-8 text-sm" style={{ color: "var(--text-muted)" }}>
        Checking session…
      </p>
    );
  }

  return <>{children}</>;
}
