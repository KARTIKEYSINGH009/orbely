import Link from "next/link";

// Light 404 page, same language as the rest of the app. There was no
// app/not-found.tsx, so unknown routes rendered Next's default page,
// which the Nov 23 walkthrough found entirely dark. This page renders
// inside the root layout (paper background, light header), so the
// whole missing-route experience is light now.
export default function NotFound() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-24 text-center">
      <p className="text-xs font-semibold uppercase tracking-[0.25em] text-brass">
        Orbely
      </p>
      <h1 className="mt-3 text-4xl font-bold tracking-tight text-ink">
        This page doesn&apos;t exist
      </h1>
      <p className="mx-auto mt-3 max-w-md text-sm text-muted">
        The link you followed may be mistyped, or the page may have
        moved. Your workspaces are still right where you left them.
      </p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/"
          className="rounded-lg bg-ink px-5 py-2.5 text-sm font-semibold text-white hover:bg-ink-2"
        >
          Back to Orbely
        </Link>
        <Link
          href="/workspaces"
          className="rounded-lg border border-line bg-surface px-5 py-2.5 text-sm font-medium text-ink hover:border-sand"
        >
          Open your workspaces
        </Link>
      </div>
    </main>
  );
}
