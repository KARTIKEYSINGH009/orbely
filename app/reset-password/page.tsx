import type { Metadata } from "next";
import Link from "next/link";
import { PRODUCT_NAME } from "@/lib/brand";
import { ResetPasswordForm } from "@/components/reset-password-form";

export const metadata: Metadata = {
  title: "Set a new password — Orbely",
  robots: { index: false, follow: false },
};

export default function ResetPasswordPage() {
  return (
    <main className="mx-auto max-w-md px-6 py-16">
      <p className="text-xs font-semibold uppercase tracking-[0.25em] text-brass">
        {PRODUCT_NAME}
      </p>
      <h1 className="mt-3 text-3xl font-bold tracking-tight">
        Set a new password
      </h1>
      <p className="mt-2 text-sm text-muted">
        Choose a new password for your Orbely account.
      </p>

      <div className="mt-8 rounded-xl border border-line bg-surface p-6">
        <ResetPasswordForm />
      </div>

      <p className="mt-6 text-center text-sm text-muted">
        <Link
          href="/login"
          className="font-medium text-brass hover:text-brass-strong"
        >
          Back to sign in
        </Link>
      </p>
    </main>
  );
}
