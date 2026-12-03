// Loading state for every route under /workspace/[id]. Server
// components fetch from Supabase on each navigation, and on a cold
// serverless function that can take seconds; without this file the
// page just sits with no feedback, which the Nov 23 walkthrough
// read as sluggish navigation. This skeleton shows immediately on
// navigation, in the same light language as the pages themselves.
export default function WorkspaceLoading() {
  return (
    <div className="animate-pulse" aria-label="Loading workspace">
      <div className="h-8 w-56 rounded-lg bg-line" />
      <p className="mt-2 text-sm text-muted">Loading this workspace…</p>
      <div className="mt-8 space-y-4">
        <div className="h-24 rounded-xl border border-line bg-surface" />
        <div className="h-24 rounded-xl border border-line bg-surface" />
        <div className="h-24 rounded-xl border border-line bg-surface" />
      </div>
    </div>
  );
}
