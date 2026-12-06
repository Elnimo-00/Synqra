import { zodResolver } from "@hookform/resolvers/zod";
import { useState, type KeyboardEvent } from "react";
import { useForm } from "react-hook-form";
import { Navigate, useNavigate } from "react-router-dom";
import { z } from "zod";
import { ApiError } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { Button } from "../../components/ui/Button";
import { Callout } from "../../components/ui/Callout";
import { Input } from "../../components/ui/Input";

const schema = z.object({ username: z.string().min(1, "Enter your username or work email"), password: z.string().min(1, "Enter your password") });
type LoginValues = z.infer<typeof schema>;

export function LoginPage() {
  const { user, login, logout } = useAuth();
  const navigate = useNavigate();
  const [portal, setPortalState] = useState<"request" | "manage">(() => localStorage.getItem("equilibrium.loginPortal") === "request" ? "request" : "manage");
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<LoginValues>({ resolver: zodResolver(schema), defaultValues: { username: "hospital-b-manager", password: "equilibrium-demo" } });
  if (user) return <Navigate to={user.role === "admin" ? "/admin" : user.role === "inventory_manager" ? "/manage/overview" : "/request/new"} replace />;

  const submit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const authenticated = await login(values);
      const allowed = portal === "request" ? authenticated.role === "requester" : authenticated.role === "inventory_manager";
      if (authenticated.role === "admin") { logout(); setFormError("Admins sign in at /admin/login."); return; }
      if (!allowed) { logout(); setFormError(`This account can't open ${portal === "request" ? "Request supplies" : "Manage inventory"}. Switch to the other portal and try again.`); return; }
      navigate(portal === "request" ? "/request/new" : "/manage/overview", { replace: true });
    } catch (error) { setFormError(error instanceof ApiError ? error.detail : "Sign-in failed. Check your details and try again."); }
  });

  const setPortal = (next: "request" | "manage") => { setPortalState(next); localStorage.setItem("equilibrium.loginPortal", next); setFormError(null); };
  const handleTabKey = (event: KeyboardEvent<HTMLButtonElement>) => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); setPortal(portal === "manage" ? "request" : "manage"); } };

  return <main className="login-page"><section className="login-frame"><aside className="login-hero"><span className="login-logo">S</span><div><h1>Balance supply with <strong>real need.</strong></h1><p>Coordinate hospital resources through one calm, trusted workspace.</p></div><small>Synqra · Secure role-based access</small></aside><div className="login-form"><div><h2>Sign in</h2><p>Use your Synqra username.</p></div><div className="portal-tabs" role="tablist" aria-label="Choose portal"><button type="button" role="tab" aria-selected={portal === "manage"} tabIndex={portal === "manage" ? 0 : -1} onKeyDown={handleTabKey} onClick={() => setPortal("manage")}>Manage inventory</button><button type="button" role="tab" aria-selected={portal === "request"} tabIndex={portal === "request" ? 0 : -1} onKeyDown={handleTabKey} onClick={() => setPortal("request")}>Request supplies</button></div>{formError && <Callout variant="alert" title="Unable to continue">{formError}</Callout>}<form onSubmit={submit} noValidate><Input label="Username" autoComplete="username" error={errors.username?.message} {...register("username")} /><div className="password-field"><Input label="Password" type={showPassword ? "text" : "password"} autoComplete="current-password" error={errors.password?.message} {...register("password")} /><button type="button" className="button button--ghost button--sm" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((value) => !value)}>{showPassword ? "Hide" : "Show"}</button></div><Button size="lg" type="submit" loading={isSubmitting}>{isSubmitting ? "Signing in…" : `Continue to ${portal === "request" ? "Request supplies" : "Manage inventory"}`}</Button></form><p className="login-hint">Demo accounts: hospital-b-manager for Manage or hospital-a-requester for Request. The shared demo password is in the API guide. Need access help? Ask your hospital's Synqra admin.</p></div></section></main>;
}
