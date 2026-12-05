"use client";

import Link from "next/link";
import CloudForgeBrand from "@/components/cloudforge-brand";
import { useEffect, useState, type FormEvent } from "react";

export default function RecoverPassword() {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [finished, setFinished] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    function readFragment() {
      const fragment = new URLSearchParams(window.location.hash.slice(1));
      if (window.location.hash) window.history.replaceState(null, "", "/recover");
      setToken(fragment.get("token"));
      setFinished(false);
      setError("");
      setReady(true);
    }
    const timer = window.setTimeout(readFragment, 0);
    window.addEventListener("hashchange", readFragment);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("hashchange", readFragment);
    };
  }, []);

  const replacing = token !== null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    setPending(true);
    try {
      const response = await fetch("/api/auth/recovery/" + (replacing ? "complete" : "request"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(replacing ? { token, password: form.get("password") } : { email: form.get("email") }),
        cache: "no-store",
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) {
        setError(result.error ?? "Password recovery is unavailable. Try again later.");
        return;
      }
      setFinished(true);
    } catch {
      setError("Password recovery is unavailable. Try again later.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="auth-screen">
      <section className="auth-card">
        <CloudForgeBrand />
        <p className="eyebrow">CloudForge account security</p>
        <h1>{replacing ? "Choose a new password" : "Recover your password"}</h1>
        {finished ? (
          <p role="status">{replacing
            ? "Your password was changed. Sign in with your new password and existing authenticator, if enabled."
            : "If a verified recovery address is available, you will receive a recovery link."}</p>
        ) : ready && (
          <form onSubmit={submit}>
            {replacing ? (
              <>
                <label>New password<input name="password" required type="password" autoComplete="new-password"
                  minLength={14} maxLength={256} aria-describedby="recovery-password-rules" /></label>
                <small id="recovery-password-rules" className="password-hint">
                  Use at least 14 characters, including uppercase, lowercase, a number, and a symbol.
                </small>
              </>
            ) : (
              <label>Email<input name="email" required type="email" maxLength={254} autoComplete="email" /></label>
            )}
            {error && <p role="alert" className="form-error">{error}</p>}
            <button className="primary-button auth-submit" disabled={pending}>
              {pending ? "Please wait…" : replacing ? "Change password" : "Send recovery link"}
            </button>
          </form>
        )}
        <Link href="/">Return to sign in</Link>
      </section>
    </main>
  );
}
