import Link from "next/link";
import { notFound } from "next/navigation";
import {
  EmptyState,
  MetricCard,
  PageHeader,
  fmtDateTime,
} from "@/components/workspace-ui";
import { formatUsd } from "@/lib/cost";
import { computePassportScores } from "@/lib/passport";
import { normalizeReceiptRow } from "@/lib/receipts";
import { requireWorkspace } from "@/lib/workspace";

interface AgentRow {
  id: string;
  name: string;
  role: string | null;
  provider: string | null;
  model: string | null;
  member_id: string;
  status: string;
  created_at: string;
}

function formatPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return "—";
  }
  return `${Math.round(value * 100)}%`;
}

function formatActionType(actionType: string): string {
  const cleaned = actionType.replace(/[_-]+/g, " ").trim();
  if (!cleaned) {
    return "Approved action";
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export default async function AgentPassportPage({
  params,
}: {
  params: Promise<{ id: string; agentId: string }>;
}) {
  const { id, agentId } = await params;
  const { supabase } = await requireWorkspace(id);

  const { data: agentData } = await supabase
    .from("agents")
    .select("id, name, role, provider, model, member_id, status, created_at")
    .eq("id", agentId)
    .eq("workspace_id", id)
    .maybeSingle();

  const agent = agentData as AgentRow | null;
  if (!agent) {
    notFound();
  }

  const [
    receiptsRes,
    approvedRes,
    rejectedRes,
    totalApprovalsRes,
    tasksRes,
  ] = await Promise.all([
    supabase
      .from("work_receipts")
      .select("*")
      .eq("workspace_id", id)
      .eq("agent_id", agentId)
      .order("created_at", { ascending: false }),
    supabase
      .from("approvals")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", id)
      .eq("agent_id", agentId)
      .eq("status", "approved"),
    supabase
      .from("approvals")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", id)
      .eq("agent_id", agentId)
      .eq("status", "rejected"),
    supabase
      .from("approvals")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", id)
      .eq("agent_id", agentId),
    supabase
      .from("tasks")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", id)
      .eq("assigned_agent_id", agentId),
  ]);

  const receipts = ((receiptsRes.data ?? []) as Record<string, unknown>[]).map(
    normalizeReceiptRow,
  );
  const approvedApprovals = approvedRes.count ?? 0;
  const rejectedApprovals = rejectedRes.count ?? 0;
  const approvalRequests = totalApprovalsRes.count ?? 0;
  const assignedTasks = tasksRes.count ?? 0;

  // Phase 3: auto-approved receipts count half in trust. Best-effort
  // query; before migration 014 there are no auto-approvals.
  const autoApprovedApprovalIds = new Set<string>();
  try {
    const { data: autoRows, error: autoError } = await supabase
      .from("approvals")
      .select("id")
      .eq("workspace_id", id)
      .eq("agent_id", agentId)
      .eq("auto_approved", true);
    if (!autoError && autoRows) {
      for (const row of autoRows) autoApprovedApprovalIds.add(row.id);
    }
  } catch {
    // Pre-migration 014.
  }

  const scores = computePassportScores({
    receipts,
    approvedApprovals,
    rejectedApprovals,
    approvalRequests,
    assignedTasks,
    agentMemberId: agent.member_id,
    autoApprovedApprovalIds,
  });

  const recentReceipts = receipts.slice(0, 20);
  const hasEarlierApprovalsWithoutReceipts =
    approvedApprovals > scores.verifiedOutcomes;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${agent.name} - Verified work passport`}
        description="Every number below comes from work a human approved."
        actions={
          <>
            <Link
              href={`/workspace/${id}/agents/${agentId}`}
              className="rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-muted hover:border-sand"
            >
              Back to agent
            </Link>
            <a
              href={`/api/workspaces/${id}/agents/${agentId}/passport`}
              className="rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-muted hover:border-sand"
            >
              Export signed JSON
            </a>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="Verified outcomes"
          value={String(scores.verifiedOutcomes)}
          hint={
            scores.verifiedOutcomes === 0
              ? "No data yet"
              : `${scores.independentApprovals} independent, ${scores.selfApprovals} self`
          }
        />
        <MetricCard
          label="Approval rate"
          value={formatPercent(scores.approvalRate)}
          hint={
            scores.approvalRate === null
              ? "No data yet"
              : `${approvedApprovals} approved, ${rejectedApprovals} rejected`
          }
        />
        <MetricCard
          label="Rework rate"
          value={formatPercent(scores.reworkRate)}
          hint={
            scores.reworkRate === null
              ? "No data yet"
              : `${formatPercent(scores.cleanFirstPassRate)} clean first pass`
          }
        />
        <MetricCard
          label="Cost per verified outcome"
          value={
            scores.costPerVerifiedOutcomeUsd !== null
              ? formatUsd(scores.costPerVerifiedOutcomeUsd)
              : "—"
          }
          hint={
            scores.costPerVerifiedOutcomeUsd === null
              ? "No data yet"
              : "Average across receipts with cost"
          }
        />
      </div>

      <section className="rounded-xl border border-line bg-surface p-5">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">
              Trust score
            </p>
            {scores.trustScore !== null ? (
              <div className="flex items-baseline gap-2">
                <span className="text-4xl font-semibold tracking-tight text-ink">
                  {scores.trustScore}
                </span>
                <span className="text-sm text-muted">/ 100</span>
              </div>
            ) : (
              <p className="text-2xl font-semibold text-muted">
                Not scored yet
              </p>
            )}
            <p className="max-w-2xl text-sm text-muted">
              Clean first-pass approvals count full, work a human had to edit
              counts half, approvals by the agent&apos;s own owner count half,
              and independent approvers count full.
            </p>
          </div>

          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3 lg:min-w-[420px]">
            <div className="rounded-lg border border-line bg-surface p-3">
              <dt className="text-xs font-semibold uppercase tracking-wider text-muted">
                Approvers
              </dt>
              <dd className="mt-1 text-sm font-medium text-ink">
                {scores.independentApprovals} independent /{" "}
                {scores.selfApprovals} self
              </dd>
            </div>
            <div className="rounded-lg border border-line bg-surface p-3">
              <dt className="text-xs font-semibold uppercase tracking-wider text-muted">
                Total verified cost
              </dt>
              <dd className="mt-1 text-sm font-medium text-ink">
                {scores.totalCostUsd !== null
                  ? formatUsd(scores.totalCostUsd)
                  : "—"}
              </dd>
            </div>
            <div className="rounded-lg border border-line bg-surface p-3">
              <dt className="text-xs font-semibold uppercase tracking-wider text-muted">
                Escalation rate
              </dt>
              <dd className="mt-1 text-sm font-medium text-ink">
                {formatPercent(scores.escalationRate)}
              </dd>
              <p className="mt-1 text-xs text-muted">
                How often this agent&apos;s work needed a human decision gate,
                per assigned task.
              </p>
            </div>
          </dl>
        </div>

        {hasEarlierApprovalsWithoutReceipts && (
          <p className="mt-4 border-t border-line pt-3 text-xs text-muted">
            Note: Verified receipts began when verified work history was
            switched on, so earlier approvals ({approvedApprovals} total
            approved) do not have a receipt.
          </p>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
            Recent verified work
          </h2>
          {receipts.length > 0 && (
            <span className="text-xs text-muted">
              Showing {recentReceipts.length} of {receipts.length}
            </span>
          )}
        </div>

        {recentReceipts.length === 0 ? (
          <div className="space-y-3">
            <EmptyState
              title="No verified work yet"
              hint="A receipt appears here each time a leader approves this agent's work."
            />
            {approvalRequests > 0 && (
              <p className="text-sm text-muted">
                Approval history on record: {approvedApprovals} approved,{" "}
                {rejectedApprovals} rejected, {approvalRequests} total requests.
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {recentReceipts.map((receipt) => (
              <div
                key={receipt.id}
                className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-ink">
                      {formatActionType(receipt.action_type)}
                    </span>
                    {receipt.human_edited && (
                      <span className="rounded-md border border-line px-2 py-0.5 text-xs font-medium text-muted">
                        Human edited
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                    <span>{fmtDateTime(receipt.created_at)}</span>
                    {receipt.model && <span>{receipt.model}</span>}
                    {receipt.cost_usd !== null && (
                      <span>{formatUsd(receipt.cost_usd)}</span>
                    )}
                  </div>
                </div>

                <a
                  href={`/api/receipts/${receipt.id}/verify`}
                  className="self-start rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-muted hover:border-sand sm:self-center"
                >
                  Verify
                </a>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
