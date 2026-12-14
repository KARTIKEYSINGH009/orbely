"use client";

import { useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

// Forgot-password request. The reset email links back through
// /auth/callback?next=/reset-password, where the PKCE code is
// exchanged server-side. The code alone is useless to a mail scanner
// because exchange needs the verifier cookie set in this browser,
// which is the failure that killed dashboard magic links before.
export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isErrorStatus, setIsErrorStatus] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFieldError(null);
    setStatusMessage(null);
    setIsErrorStatus(false);

    const trimmed = email.trim();
    if (!EMAIL_RE.test(trimmed)) {
      setFieldError("Enter a valid email address.");
      return;
    }

    setLoading(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.resetPasswordForEmail(trimmed, {
        redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
      });

      if (error) {
        const isRateLimited =
          error.status === 429 ||
          /rate limit|too many requests/i.test(error.message);
        setIsErrorStatus(true);
        setStatusMessage(
          isRateLimited
            ? "Too many requests. Wait a few minutes and try again."
            : "We could not send a reset link right now. Please try again."
        );
        return;
      }

      // Neutral on purpose: never reveal whether the email has an
      // account.
      setStatusMessage(
        "If an account exists for that email, a reset link is on its way. Check your inbox and spam folder — the link expires soon."
      );
    } catch {
      setIsErrorStatus(true);
      setStatusMessage(
        "We could not send a reset link right now. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div>
        <label
          htmlFor="forgot-email"
          className="block text-sm font-medium text-ink"
        >
          Email
        </label>
        <input
          id="forgot-email"
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={loading}
          className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-brass focus:outline-none"
        />
        {fieldError && (
          <p className="mt-1 text-xs text-red-600" role="alert">
            {fieldError}
          </p>
        )}
      </div>

      <button
        type="submit"
        disabled={loading}
        className="mt-4 w-full rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink-2 disabled:opacity-60"
      >
        {loading ? "Sending…" : "Send reset link"}
      </button>

      {statusMessage && (
        <p
          role={isErrorStatus ? "alert" : "status"}
          aria-live="polite"
          className={`mt-4 text-sm ${
            isErrorStatus ? "text-red-600" : "text-muted"
          }`}
        >
          {statusMessage}
        </p>
      )}
    </form>
  );
}
