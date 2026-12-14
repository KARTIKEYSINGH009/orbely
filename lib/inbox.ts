// Phase 5 unified approval inbox. Pure merge and ordering; no
// database. One queue for everything waiting on a human decision:
// pending approvals, unverified reports, tasks in review. The inbox
// never decides anything itself; deciding stays on the source pages
// where edit-before-approve and the report content gate live.

export type InboxItemKind = "approval" | "report" | "review_task";

export type InboxItem = {
  kind: InboxItemKind;
  id: string;
  title: string;
  agentId: string | null;
  createdAt: string;
  href: string;
  isSpend: boolean;
};

const REPORT_SUMMARY_MAX_CHARS = 80;

function truncateSummary(summary: string): string {
  const trimmed = summary.trim();
  if (trimmed.length <= REPORT_SUMMARY_MAX_CHARS) return trimmed;
  return `${trimmed.slice(0, REPORT_SUMMARY_MAX_CHARS).trimEnd()}…`;
}

function timestampMs(iso: string): number {
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

export function buildInboxItems(args: {
  workspaceId: string;
  approvals: {
    id: string;
    agent_id: string;
    action_type: string;
    reason: string | null;
    created_at: string;
  }[];
  reports: {
    id: string;
    agent_id: string;
    summary: string;
    period_date: string;
    created_at: string;
  }[];
  reviewTasks: {
    id: string;
    title: string;
    assigned_agent_id: string | null;
    updated_at: string;
  }[];
}): InboxItem[] {
  const base = `/workspace/${args.workspaceId}`;

  const approvalItems: InboxItem[] = args.approvals.map((row) => {
    const label = row.action_type.replace(/_/g, " ");
    const reason = row.reason?.trim();
    return {
      kind: "approval",
      id: row.id,
      title: reason ? `${label} — ${reason}` : label,
      agentId: row.agent_id,
      createdAt: row.created_at,
      href: `${base}/approvals`,
      isSpend: row.action_type === "spend",
    };
  });

  const reportItems: InboxItem[] = args.reports.map((row) => ({
    kind: "report",
    id: row.id,
    title: `Daily report ${row.period_date}: ${truncateSummary(row.summary)}`,
    agentId: row.agent_id,
    createdAt: row.created_at,
    href: `${base}/reports`,
    isSpend: false,
  }));

  const taskItems: InboxItem[] = args.reviewTasks.map((row) => ({
    kind: "review_task",
    id: row.id,
    title: row.title,
    agentId: row.assigned_agent_id,
    createdAt: row.updated_at,
    href: `${base}/tasks`,
    isSpend: false,
  }));

  const combined = [...approvalItems, ...reportItems, ...taskItems];
  // Spend approvals first, because money waits on a human. Everything
  // else oldest first, so nothing stalls at the bottom of the queue.
  combined.sort((a, b) => {
    if (a.isSpend !== b.isSpend) return a.isSpend ? -1 : 1;
    return timestampMs(a.createdAt) - timestampMs(b.createdAt);
  });
  return combined;
}

export function inboxAgeLabel(createdAt: string, now: Date): string {
  const diffMs = now.getTime() - new Date(createdAt).getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) return "just now";
  const diffMinutes = Math.floor(diffMs / 60_000);
  if (diffMinutes < 5) return "just now";
  if (diffMinutes < 60) return `${diffMinutes}m old`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h old`;
  return `${Math.floor(diffHours / 24)}d old`;
}
