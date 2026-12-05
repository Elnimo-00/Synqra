"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";

export default function Home() {
  const { auth, loading } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!loading) router.replace(auth ? "/dashboard" : "/login");
  }, [auth, loading, router]);
  return null;
}
