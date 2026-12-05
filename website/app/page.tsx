"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";

export default function Home() {
  const { auth, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (!auth) {
      router.replace("/login");
    } else if (auth.role === "admin") {
      router.replace("/admin");
    } else {
      router.replace("/hospital");
    }
  }, [auth, loading, router]);

  return (
    <p className="p-8 text-sm" style={{ color: "var(--text-muted)" }}>
      Loading…
    </p>
  );
}
