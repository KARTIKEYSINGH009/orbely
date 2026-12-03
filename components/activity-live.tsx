"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

// Live activity updates for the Activity page. Subscribes to Postgres
// changes on the workspace's task_events, task_handoffs, reports, and
// approvals, and refreshes the server-rendered feed when a change
// arrives. This is local code only: realtime is NOT claimed as
// live-verified until Kartikey verifies it against a live Supabase
// project with realtime enabled. If the channel errors or realtime is
// unavailable, the page keeps working as a normal feed with a manual
// refresh button, and the banner below says so plainly.
//
// Two things must BOTH be true live for events to arrive: Realtime
// enabled on the Supabase project, AND the four tables added to the
// supabase_realtime publication (SQL: ALTER PUBLICATION
// supabase_realtime ADD TABLE public.task_events, public.task_handoffs,
// public.reports, public.approvals;). No migration in this repo does
// that yet, so it is a live step for Kartikey, not a code change.
export default function ActivityLive({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const router = useRouter();
  const [live, setLive] = useState<boolean | null>(null);

  useEffect(() => {
    let supabase: ReturnType<typeof createClient> | null = null;
    let channel: RealtimeChannel | null = null;
    // The subscribe callback never fires when the websocket cannot
    // even start (for example Realtime disabled on the project, or
    // the tables not in the supabase_realtime publication). Without
    // this timer the banner would sit on "Connecting live updates…"
    // forever, which is what the Nov 23 walkthrough saw. After 10s
    // with no verdict, say plainly that live updates are unavailable
    // instead of hanging on "connecting".
    const timer = setTimeout(() => {
      setLive((current) => (current === null ? false : current));
    }, 10_000);
    try {
      supabase = createClient();
      channel = supabase
        .channel(`workspace-activity-${workspaceId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "task_events",
            filter: `workspace_id=eq.${workspaceId}`,
          },
          () => router.refresh()
        )
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "task_handoffs",
            filter: `workspace_id=eq.${workspaceId}`,
          },
          () => router.refresh()
        )
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "reports",
            filter: `workspace_id=eq.${workspaceId}`,
          },
          () => router.refresh()
        )
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "approvals",
            filter: `workspace_id=eq.${workspaceId}`,
          },
          () => router.refresh()
        )
        .subscribe((status) => {
          if (status === "SUBSCRIBED") setLive(true);
          if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            setLive(false);
          }
        });
    } catch {
      setLive(false);
    }
    return () => {
      clearTimeout(timer);
      if (supabase && channel) {
        void supabase.removeChannel(channel);
      }
    };
  }, [workspaceId, router]);

  return (
    <div className="mt-6 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3">
      <p className="text-sm text-muted">
        {live === null && "Connecting live updates…"}
        {live === true &&
          "Live updates on. New activity refreshes this feed automatically."}
        {live === false &&
          "Live updates unavailable here. The feed below is still accurate, use Refresh to see new activity. Realtime is not live-verified yet."}
      </p>
      <button
        type="button"
        onClick={() => router.refresh()}
        className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-muted hover:border-sand"
      >
        Refresh feed
      </button>
    </div>
  );
}
