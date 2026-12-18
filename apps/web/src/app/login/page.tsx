"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Activity, ArrowRight, Eye, EyeOff, Globe2, ShieldCheck } from "lucide-react";
import { Brand } from "@/components/workspace";

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [visible, setVisible] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    const values = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: values.get("email"), password: values.get("password") }),
      });
      if (response.status === 429) {
        const seconds = Number(response.headers.get("Retry-After")) || 60;
        setError(`Too many sign-in attempts. Try again in ${seconds} seconds.`);
        return;
      }
      if (!response.ok) {
        setError(response.status === 401 ? "Check your email and password and try again." : "Sign-in is unavailable. Try again shortly.");
        return;
      }
      router.replace("/dashboard");
      router.refresh();
    } catch {
      setError("Could not connect. Try again shortly.");
    } finally {
      setPending(false);
    }
  }

  return <main className="login-layout">
    <section className="login-side">
      <Brand />
      <div className="login-intro"><Activity size={34} /><h2>Website health,<br />in one place.</h2><p>See how your sites are performing and track incidents across your team’s workspace.</p>
        <div className="login-feature"><Globe2 size={18} /> Website monitoring</div><div className="login-feature"><ShieldCheck size={18} /> Organization access</div>
      </div>
    </section>
    <section className="login-main"><div className="login-form">
      <span className="login-mobile-brand"><Brand /></span>
      <h1>Sign in</h1><p>Enter your work email and password to continue.</p>
      <form onSubmit={submit}>
        <label htmlFor="email">Work email</label><input id="email" name="email" type="email" placeholder="you@company.com" required autoComplete="username" />
        <label htmlFor="password">Password</label><div className="password-field"><input id="password" name="password" type={visible ? "text" : "password"} required autoComplete="current-password" />
          <button type="button" className="icon-button" aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button></div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="primary-button" disabled={pending}>{pending ? "Signing in…" : "Sign in"} <ArrowRight size={17} /></button>
      </form>
      <p className="login-help">Need access? Contact your workspace administrator.</p>
    </div></section>
  </main>;
}
