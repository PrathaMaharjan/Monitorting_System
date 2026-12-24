"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

export default function DomainExpiryForm({ id, domain, date, registrar }: {
  id: string; domain: string; date: string | null; registrar: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(method: "PUT" | "DELETE", values?: FormData) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/domain-expiration", {
        method, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, date: values?.get("date"), registrar: values?.get("registrar") }),
      });
      if (!response.ok) {
        setError((await response.json().catch(() => null))?.error ?? "Could not save the expiry date.");
        return;
      }
      router.replace("/domains");
      router.refresh();
    } catch {
      setError("Could not connect. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save("PUT", new FormData(event.currentTarget));
  }

  return <form className="panel team-form" onSubmit={onSubmit}>
    <h2>Expiry date for {domain}</h2>
    <p className="text-sm text-slate-600">Use the date shown by your registrar. It applies to every website on this domain in this workspace.</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    <fieldset className="grid gap-3 sm:grid-cols-2" disabled={busy}>
      <label>Expiry date (Nepal time)<input name="date" type="date" defaultValue={date ?? ""} required /></label>
      <label>Registrar (optional)<input name="registrar" defaultValue={registrar ?? ""} maxLength={200} /></label>
    </fieldset>
    <div className="flex flex-wrap items-center gap-4">
      <button className="primary-button" disabled={busy}>Save expiry date</button>
      {date && <button className="underline" type="button" onClick={() => void save("DELETE")} disabled={busy}>Use automatic lookup</button>}
      <Link className="underline" href="/domains">Cancel</Link>
    </div>
  </form>;
}
