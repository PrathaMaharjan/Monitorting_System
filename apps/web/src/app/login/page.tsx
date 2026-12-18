"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const values = new FormData(event.currentTarget);
    const response = await fetch("/api/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: values.get("email"), password: values.get("password") }),
    });
    if (!response.ok) { setError("Invalid email or password"); return; }
    router.replace("/dashboard");
    router.refresh();
  }

  return <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
    <h1 className="mb-6 text-2xl font-semibold">Sign in</h1>
    <form onSubmit={submit} className="space-y-4">
      <label className="block">Email<input name="email" type="email" required autoComplete="username" className="mt-1 w-full rounded border p-2" /></label>
      <label className="block">Password<input name="password" type="password" required autoComplete="current-password" className="mt-1 w-full rounded border p-2" /></label>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <button className="rounded bg-black px-4 py-2 text-white">Sign in</button>
    </form>
  </main>;
}
