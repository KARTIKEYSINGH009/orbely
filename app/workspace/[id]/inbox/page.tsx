import Link from "next/link";
import { requireWorkspace } from "@/lib/workspace";
import {
  buildInboxItems,
  inboxAgeLabel,
  type InboxItemKind,
} from "@/lib/inbox";
import { PageHeader, EmptyState, fmtDateTime } from "@/components/workspace-ui";

// Phase 5 approval inbox: one queue for everything waiting on a
// human decision. Spend first, then oldest first. Deciding happens
// on the linked page, so edit-before-approve and the report gate
// stay in one place and are never duplicated here.

const KIND_LABEL: Record<InboxItemKind, string> = {
  approval: "Approval",
  report: "Report",
  review_task: "Task in review",
};

const ACTION_LABEL: Record<InboxItemKind, string> = {
  approval: "Decide",
  report: "Verify",
  review_task: "Review",
};

function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export default async function InboxPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { supabase, workspace } = await requireWorkspace(id);

  const [approvalsRes, reportsRes, tasksRes, agentsRes] = await Promise.all([
    supabase
      .from("approvals")
      .select("id, agent_id, action_type, reason, created_at")
      .eq("workspace_id", id)
      .eq("status", "pending"),
    supabase
      .from("reports")
      .select("id, agent_id, summary, period_date, created_at")
      .eq("workspace_id", id)
      .eq("verified", false),
    supabase
      .from("tasks")
      .select("id, title, assigned_agent_id, updated_at")
      .eq("workspace_id", id)
      .eq("status", "in_review"),
    supabase.from("agents").select("id, name").eq("workspace_id", id),
  ]);

  const approvals =
    approvalsRes.error || !approvalsRes.data ? [] : approvalsRes.data;
  const reports = reportsRes.error || !reportsRes.data ? [] : reportsRes.data;
  const reviewTasks =
    tasksRes.error || !tasksRes.data ? [] : tasksRes.data;
  const agents = agentsRes.error || !agentsRes.data ? [] : agentsRes.data;

  const agentNameById = new Map<string, string>();
  for (const agent of agents) agentNameById.set(agent.id, agent.name);

  const items = buildInboxItems({
    workspaceId: workspace.id,
    approvals,
    reports,
    reviewTasks,
  });
  const now = new Date();
  const summaryLine = [
    plural(approvals.length, "approval", "approvals"),
    plural(reports.length, "report", "reports"),
    plural(reviewTasks.length, "task in review", "tasks in review"),
  ].join(", ");

  return (
    <div>
      <PageHeader
        title="Approval inbox"
        description="Everything waiting on a human decision in this workspace. Spend approvals appear first because money waits on a human; everything else is oldest first. Deciding happens on the linked page, so edits and checks stay in one place."
      />
      <p className="mt-4 text-sm text-muted">{summaryLine}</p>

      {items.length === 0 ? (
        <div className="mt-6">
          <EmptyState
            title="Nothing waiting on you"
            hint="Pending approvals, unverified reports, and tasks in review will appear here."
          />
        </div>
      ) : (
        <div className="mt-6 space-y-3">
          {items.map((item) => {
            const agentName = item.agentId
              ? agentNameById.get(item.agentId)
              : null;
            return (
              <div
                key={`${item.kind}-${item.id}`}
                className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md border border-line px-2 py-0.5 text-xs font-medium text-muted">
                      {KIND_LABEL[item.kind]}
                    </span>
                    {item.isSpend && (
                      <span className="rounded-md bg-ink px-2 py-0.5 text-xs font-medium text-white">
                        Spend
                      </span>
                    )}
                    <span className="text-xs text-muted">
                      {inboxAgeLabel(item.createdAt, now)}
                    </span>
                  </div>
                  <p className="text-sm font-medium text-ink">{item.title}</p>
                  <p className="text-xs text-muted">
                    {agentName ? `${agentName} · ` : ""}
                    {fmtDateTime(item.createdAt)}
                  </p>
                </div>
                <div className="shrink-0">
                  <Link
                    href={item.href}
                    className={
                      item.isSpend
                        ? "inline-flex rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink-2"
                        : "inline-flex rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-muted hover:border-sand"
                    }
                  >
                    {ACTION_LABEL[item.kind]}
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
