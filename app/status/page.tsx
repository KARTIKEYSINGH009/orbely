// Public status page. No secrets are read or shown here: the only
// check is whether the public Supabase URL is configured and whether
// its Auth health endpoint answers. The page is force-dynamic so the
// check runs on every visit instead of serving a stale build-time
// result. No external uptime service is wired in and no account was
// created for this page.
export const dynamic = "force-dynamic";

async function checkSupabaseAuthHealth(): Promise<{
  configured: boolean;
  reachable: boolean | null;
  httpStatus: number | null;
}> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url) {
    return { configured: false, reachable: null, httpStatus: null };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    // The Supabase gateway rejects keyless requests to /auth/v1/health
    // (401 "No API key found in request"), which this page used to read as
    // "Unreachable" even when Auth was up. The anon key is public by
    // design (it ships in the client bundle), so sending it here is safe.
    const headers: Record<string, string> = anonKey
      ? { apikey: anonKey, Authorization: `Bearer ${anonKey}` }
      : {};
    const res = await fetch(`${url.replace(/\/$/, "")}/auth/v1/health`, {
      method: "GET",
      headers,
      signal: controller.signal,
      cache: "no-store",
    });
    return { configured: true, reachable: res.ok, httpStatus: res.status };
  } catch {
    return { configured: true, reachable: false, httpStatus: null };
  } finally {
    clearTimeout(timer);
  }
}

export default async function StatusPage() {
  const checkedAt = new Date().toISOString();
  const supabase = await checkSupabaseAuthHealth();
  const allOk = supabase.configured && supabase.reachable === true;

  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <p className="text-xs font-semibold uppercase tracking-[0.25em] text-brass">
        Orbely status
      </p>
      <h1 className="mt-3 text-3xl font-bold tracking-tight text-ink">
        {allOk ? "All systems up" : "Something needs attention"}
      </h1>
      <p className="mt-2 text-sm text-muted">
        Checked just now, {checkedAt}. This page checks only what it can
        see without secrets: that the app served this page, and that the
        public Supabase Auth endpoint answers.
      </p>

      <section className="mt-8 space-y-3">
        <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3">
          <span className="text-sm font-medium text-ink">
            App (this page served)
          </span>
          <span className="rounded-full border border-[#CFE5DA] bg-[#EAF4EF] px-2.5 py-0.5 text-xs font-medium text-[#1A7A57]">
            Up
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3">
          <span className="text-sm font-medium text-ink">
            Supabase Auth (public health endpoint)
          </span>
          {!supabase.configured ? (
            <span className="rounded-full border border-[#EFD3CD] bg-[#FBEDEA] px-2.5 py-0.5 text-xs font-medium text-[#AC4136]">
              Not configured
            </span>
          ) : supabase.reachable ? (
            <span className="rounded-full border border-[#CFE5DA] bg-[#EAF4EF] px-2.5 py-0.5 text-xs font-medium text-[#1A7A57]">
              Reachable{supabase.httpStatus ? ` (${supabase.httpStatus})` : ""}
            </span>
          ) : (
            <span className="rounded-full border border-[#EFD3CD] bg-[#FBEDEA] px-2.5 py-0.5 text-xs font-medium text-[#AC4136]">
              Unreachable
            </span>
          )}
        </div>
      </section>

      <p className="mt-6 text-xs text-muted">
        No uptime history is kept here yet, and no external monitoring
        service is connected. If the Auth check shows unreachable, sign-in
        and workspace pages will fail too; check Supabase first, then
        Vercel.
      </p>
    </main>
  );
}
