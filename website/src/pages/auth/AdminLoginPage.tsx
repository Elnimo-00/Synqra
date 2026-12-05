import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Navigate, useNavigate } from "react-router-dom";
import { z } from "zod";
import { useAuth } from "../../auth/AuthProvider";
import { Button } from "../../components/ui/Button";
import { Callout } from "../../components/ui/Callout";
import { Input } from "../../components/ui/Input";
const schema = z.object({ username: z.string().min(1), password: z.string().min(1) });
type Values = z.infer<typeof schema>;
export function AdminLoginPage() {
  const { user, login, logout } = useAuth(); const navigate = useNavigate(); const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { username: "admin", password: "equilibrium-demo" } });
  if (user?.role === "admin") return <Navigate to="/admin" replace />;
  const submit = handleSubmit(async (values) => { setError(null); try { const next = await login(values); if (next.role !== "admin") { logout(); setError("This account is not authorized for the admin console."); return; } navigate("/admin", { replace: true }); } catch { setError("Admin sign-in failed."); } });
  return <main className="login-page"><section className="login-frame"><aside className="login-hero"><span className="login-logo">S</span><div><h1>Synqra <strong>Admin</strong></h1><p>Platform inspection for authorized operators.</p></div><small>Admin access is isolated from hospital portals.</small></aside><div className="login-form"><div><h2>Admin sign in</h2><p>Use an authorized platform account.</p></div>{error && <Callout variant="alert" title="Unable to continue">{error}</Callout>}<form onSubmit={submit}><Input label="Username" {...register("username")} /><Input label="Password" type="password" {...register("password")} /><Button size="lg" type="submit" loading={isSubmitting}>Continue to Admin</Button></form></div></section></main>;
}
