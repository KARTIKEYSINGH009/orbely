import type { Metadata } from "next";
import Link from "next/link";
import { PRODUCT_NAME } from "@/lib/brand";
import { ForgotPasswordForm } from "@/components/forgot-password-form";

export const metadata: Metadata = {
  title: "Reset your password — Orbely",
  robots: { index: false, follow: false },
};

type ForgotPasswordPageProps = {
  searchParams: Promise<{ error?: string | string[] }>;
};

export default async function ForgotPasswordPage({
  searchParams,
}: ForgotPasswordPageProps) {
  const sp = await searchParams;
  const errorParam = Array.isArray(sp.error) ? sp.error[0] : sp.error;
  const isExpired = errorParam === "expired";

  return (
    <main className="mx-auto max-w-md px-6 py-16">
      <p className="text-xs font-semibold uppercase tracking-[0.25em] text-brass">
        {PRODUCT_NAME}
      </p>
      <h1 className="mt-3 text-3xl font-bold tracking-tight">
        Forgot your password?
      </h1>
      <p className="mt-2 text-sm text-muted">
        Enter the email you signed up with and we will send a link to set a
        new one.
      </p>

      {isExpired && (
        <div
          role="alert"
          className="mt-6 rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink"
        >
          That reset link expired or was already used. Request a fresh one
          below.
        </div>
      )}

      <div className="mt-8 rounded-xl border border-line bg-surface p-6">
        <ForgotPasswordForm />
      </div>

      <p className="mt-6 text-center text-sm text-muted">
        Remembered it?{" "}
        <Link
          href="/login"
          className="font-medium text-brass hover:text-brass-strong"
        >
          Sign in
        </Link>
      </p>
    </main>
  );
}
