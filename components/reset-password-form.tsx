"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

type SessionState = "checking" | "ready" | "expired";

const MIN_PASSWORD_LENGTH = 6;

// Set a new password using the recovery session that /auth/callback
// created from the emailed PKCE code. No session means the link
// expired, was already used, or the page was opened directly; in
// that case no password fields are shown at all.
export function ResetPasswordForm() {
  const router = useRouter();
  const [sessionState, setSessionState] = useState<SessionState>("checking");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    async function verifySession() {
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!active) return;
      setSessionState(session ? "ready" : "expired");
    }
    verifySession();
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPasswordError(null);
    setConfirmError(null);
    setSubmitError(null);

    let hasError = false;
    if (password.length < MIN_PASSWORD_LENGTH) {
      setPasswordError(
        `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`
      );
      hasError = true;
    }
    if (confirmPassword !== password) {
      setConfirmError("Passwords do not match.");
      hasError = true;
    }
    if (hasError) return;

    setSaving(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        // Authenticated by the recovery session, so Supabase's own
        // validation message is safe and useful to show.
        setSubmitError(error.message);
        return;
      }
      router.push("/workspaces");
      router.refresh();
    } catch {
      setSubmitError("Could not update your password. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (sessionState === "checking") {
    return <p className="text-sm text-muted">Checking your reset link…</p>;
  }

  if (sessionState === "expired") {
    return (
      <div className="space-y-4">
        <p className="text-sm text-ink">
          This reset link has expired or was already used.
        </p>
        <Link
          href="/forgot-password"
          className="inline-block text-sm font-medium text-brass hover:text-brass-strong"
        >
          Request a new reset link
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div>
        <label
          htmlFor="new-password"
          className="block text-sm font-medium text-ink"
        >
          New password
        </label>
        <input
          id="new-password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={MIN_PASSWORD_LENGTH}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={saving}
          className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-brass focus:outline-none"
        />
        {passwordError && (
          <p className="mt-1 text-xs text-red-600" role="alert">
            {passwordError}
          </p>
        )}
      </div>

      <div className="mt-4">
        <label
          htmlFor="confirm-password"
          className="block text-sm font-medium text-ink"
        >
          Confirm new password
        </label>
        <input
          id="confirm-password"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          required
          minLength={MIN_PASSWORD_LENGTH}
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          disabled={saving}
          className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-brass focus:outline-none"
        />
        {confirmError && (
          <p className="mt-1 text-xs text-red-600" role="alert">
            {confirmError}
          </p>
        )}
      </div>

      <button
        type="submit"
        disabled={saving}
        className="mt-4 w-full rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink-2 disabled:opacity-60"
      >
        {saving ? "Saving…" : "Set new password"}
      </button>

      {submitError && (
        <p className="mt-4 text-sm text-red-600" role="alert">
          {submitError}
        </p>
      )}
    </form>
  );
}
