"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

const NAV = [
  { href: "/dashboard", label: "Dashboard", managerOnly: false },
  { href: "/inventory", label: "Inventory", managerOnly: true },
  { href: "/incoming", label: "Incoming requests", managerOnly: true },
  { href: "/requests", label: "Request supplies", managerOnly: false },
];

// Frame for every logged-in page: hospital header, nav, and a client-side login guard.
// (The guard is UX only -- the backend scopes every call by the token's hospital.)
export function AppShell({ title, children }: { title: string; children: ReactNode }) {
  const { auth, loading, logout } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const [hospitalName, setHospitalName] = useState<string>("");

  const user = auth?.user;
  const allowed = !!user && user.role !== "admin" && !!user.hospital_id;

  useEffect(() => {
    if (!loading && !allowed) router.replace("/login");
  }, [loading, allowed, router]);

  useEffect(() => {
    if (!allowed) return;
    api.hospitals().then(
      (hs) => setHospitalName(hs.find((h) => h.id === user?.hospital_id)?.name ?? user?.hospital_id ?? ""),
      () => {},
    );
  }, [allowed, user?.hospital_id]);

  if (loading || !allowed) {
    return <p className="p-8 text-sm text-[var(--text-muted)]">Checking session…</p>;
  }

  const isManager = user.role === "inventory_manager";

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-[var(--border)] bg-[var(--surface-1)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">Equilibrium</div>
            <div className="text-lg font-semibold">{hospitalName || "…"}</div>
          </div>
          <div className="flex items-center gap-4 text-sm">
            <span className="text-[var(--text-secondary)]">
              {user.name} · {isManager ? "Inventory manager" : "Requester"}
            </span>
            <button
              onClick={() => {
                logout();
                router.replace("/login");
              }}
              className="rounded-md border border-[var(--border)] px-3 py-1.5 hover:bg-[var(--page-plane)]"
            >
              Log out
            </button>
          </div>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 px-6">
          {NAV.filter((n) => isManager || !n.managerOnly).map((n) => {
            const active = path?.startsWith(n.href);
            return (
              <Link
                key={n.href}
                href={n.href}
                className={`border-b-2 px-3 py-2 text-sm font-medium ${
                  active
                    ? "border-[var(--accent)] text-[var(--text-primary)]"
                    : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {n.label}
              </Link>
            );
          })}
        </nav>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-6">
        <h1 className="mb-5 text-2xl font-semibold">{title}</h1>
        {children}
      </main>
    </div>
  );
}

export function Card({ title, children, action }: { title?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="mb-6 rounded-lg border border-[var(--border)] bg-[var(--surface-1)] p-5">
      {(title || action) && (
        <div className="mb-4 flex items-center justify-between">
          {title && <h2 className="text-base font-semibold">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null;
  return <p className="mb-3 rounded-md bg-[var(--status-critical)]/10 px-3 py-2 text-sm text-[var(--status-critical)]">{message}</p>;
}

export const th = "px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-[var(--text-secondary)]";
export const td = "px-3 py-2 text-sm border-t border-[var(--border)]";
export const btn =
  "rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed";
export const btnPrimary = `${btn} bg-[var(--accent)] text-white hover:opacity-90`;
export const btnGhost = `${btn} border border-[var(--border)] hover:bg-[var(--page-plane)]`;
export const input =
  "w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]";
