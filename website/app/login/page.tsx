"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { btnPrimary, input } from "@/components/AppShell";

const DEMO = [
  ["hospital-a-manager", "Northside General"],
  ["hospital-b-manager", "Riverside Medical"],
  ["hospital-c-manager", "Lakeview Community"],
];

export default function LoginPage() {
  const { login } = useAuth();
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.login(username, password);
      if (!res.user.hospital_id) {
        setError("This portal is for hospital accounts.");
        return;
      }
      login(res.token, res.user);
      router.replace("/dashboard");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="text-sm font-semibold uppercase tracking-wider text-[var(--accent)]">Equilibrium</div>
          <h1 className="mt-1 text-2xl font-semibold">Hospital sign in</h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">Share supplies with nearby hospitals</p>
        </div>
        <form onSubmit={submit} className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface-1)] p-6">
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Username</span>
            <input className={input} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Password</span>
            <input className={input} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </label>
          {error && <p className="text-sm text-[var(--status-critical)]">{error}</p>}
          <button className={`${btnPrimary} w-full py-2`} disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <div className="mt-4 rounded-lg border border-dashed border-[var(--border)] p-4 text-xs text-[var(--text-secondary)]">
          <div className="mb-2 font-medium">Demo accounts (password <code>equilibrium-demo</code>)</div>
          {DEMO.map(([u, name]) => (
            <button key={u} type="button" onClick={() => setUsername(u)} className="block w-full py-0.5 text-left hover:text-[var(--accent)]">
              <code>{u}</code> — {name}
            </button>
          ))}
          <div className="mt-1">…or <code>hospital-a-requester</code> etc. for request-only access.</div>
        </div>
      </div>
    </div>
  );
}
