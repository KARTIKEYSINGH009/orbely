import Link from "next/link";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { isLeader, requireWorkspace } from "@/lib/workspace";
import { computePassportScores } from "@/lib/passport";
import { normalizeReceiptRow } from "@/lib/receipts";
import {
  draftPerformanceReview,
  receiptWeight,
  trustTrendFromWeights,
  type AutonomyLevel,
  type EmploymentStatus,
  type ReviewRecommendation,
} from "@/lib/employment";
import { formatInr } from "@/lib/cost";
import {
  PageHeader,
  EmptyState,
  AgentStatusPill,
  TaskStatusPill,
  ExecutionStatusPill,
  DemoPill,
  fmtDateTime,
} from "@/components/workspace-ui";


// Phase 3 employment cycle: leader-only, one tap per decision. The
// auto-drafted review recommends; only a human changes status here.
// Firing disables the agent and blocks approvals/executions, but the
// passport and receipts stay readable. Rehire returns to active at
// autonomy level 0.
async function setEmploymentStatus(
  workspaceId: string,
  agentId: string,
  formData: FormData
) {
  "use server";
  const { supabase, membership } = await requireWorkspace(workspaceId);
  if (!isLeader(membership)) return;

  const rawAction = String(formData.get("employment_action") ?? "");
  const validActions = new Set(["keep", "coach", "pip", "fire", "rehire"]);
  if (!validActions.has(rawAction)) return;

  const { data: before } = await supabase
    .from("agents")
    .select("employment_status, autonomy_level, status")
    .eq("id", agentId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();

  const patch: Record<string, unknown> = {
    reviewed_at: new Date().toISOString(),
    reviewed_by_member_id: membership.id,
  };
  if (rawAction === "keep") {
    patch.employment_status = "active";
  } else if (rawAction === "coach") {
    patch.employment_status = "coaching";
  } else if (rawAction === "pip") {
    patch.employment_status = "pip";
  } else if (rawAction === "fire") {
    patch.employment_status = "fired";
    patch.status = "disabled";
  } else if (rawAction === "rehire") {
    patch.employment_status = "active";
    patch.autonomy_level = 0;
    patch.status = "idle";
  }

  const { error } = await supabase
    .from("agents")
    .update(patch)
    .eq("id", agentId)
    .eq("workspace_id", workspaceId);

  if (!error) {
    try {
      await supabase.from("audit_logs").insert({
        workspace_id: workspaceId,
        actor_type: "member",
        actor_id: membership.id,
        action: "agent_employment_changed",
        target_type: "agent",
        target_id: agentId,
        summary: {
          cycle_action: rawAction,
          previous_employment_status: before?.employment_status ?? null,
          new_employment_status: patch.employment_status,
          previous_autonomy_level: before?.autonomy_level ?? null,
          new_autonomy_level:
            patch.autonomy_level ?? before?.autonomy_level ?? null,
          previous_status: before?.status ?? null,
          new_status: patch.status ?? before?.status ?? null,
        },
      });
    } catch {
      // Audit logging is best-effort; it never blocks the decision.
    }
  }

  revalidatePath(`/workspace/${workspaceId}/agents/${agentId}`);
  revalidatePath(`/workspace/${workspaceId}/approvals`);
}

// Autonomy is human-granted only. Saving records who granted it; that
// leader is the recorded approver on any auto-approved receipt.
async function setAutonomy(
  workspaceId: string,
  agentId: string,
  formData: FormData
) {
  "use server";
  const { supabase, membership } = await requireWorkspace(workspaceId);
  if (!isLeader(membership)) return;

  const parsedLevel = Number(formData.get("autonomy_level"));
  const autonomyLevel: AutonomyLevel =
    parsedLevel === 2 ? 2 : parsedLevel === 1 ? 1 : 0;
  const parsedCap = Number(formData.get("autonomy_daily_cap_inr"));
  const dailyCapInr =
    Number.isFinite(parsedCap) && parsedCap >= 0 ? parsedCap : 100;

  const { data: before } = await supabase
    .from("agents")
    .select("autonomy_level, autonomy_daily_cap_inr")
    .eq("id", agentId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();

  const { error } = await supabase
    .from("agents")
    .update({
      autonomy_level: autonomyLevel,
      autonomy_daily_cap_inr: dailyCapInr,
      autonomy_granted_by_member_id: membership.id,
    })
    .eq("id", agentId)
    .eq("workspace_id", workspaceId);

  if (!error) {
    try {
      await supabase.from("audit_logs").insert({
        workspace_id: workspaceId,
        actor_type: "member",
        actor_id: membership.id,
        action: "agent_autonomy_changed",
        target_type: "agent",
        target_id: agentId,
        summary: {
          previous_autonomy_level: before?.autonomy_level ?? null,
          new_autonomy_level: autonomyLevel,
          previous_daily_cap_inr: before?.autonomy_daily_cap_inr ?? null,
          new_daily_cap_inr: dailyCapInr,
        },
      });
    } catch {
      // Audit logging is best-effort; it never blocks the update.
    }
  }

  revalidatePath(`/workspace/${workspaceId}/agents/${agentId}`);
  revalidatePath(`/workspace/${workspaceId}/approvals`);
}

export default async function AgentDetailPage({
  params,
}: {
  params: Promise<{ id: string; agentId: string }>;
}) {
  const { id, agentId } = await params;
  const { supabase, membership } = await requireWorkspace(id);

  const { data: agent } = await supabase
    .from("agents")
    .select(
      "id, name, role, provider, model, system_prompt, allowed_tools, status, created_at"
    )
    .eq("id", agentId)
    .eq("workspace_id", id)
    .single();
  if (!agent) notFound();
  const a = agent as {
    id: string;
    name: string;
    role: string | null;
    provider: string;
    model: string | null;
    system_prompt: string | null;
    allowed_tools: string[] | null;
    status: string;
    created_at: string;
  };

  const { data: tasks } = await supabase
    .from("tasks")
    .select("id, title, status, priority, updated_at")
    .eq("assigned_agent_id", agentId)
    .order("updated_at", { ascending: false })
    .limit(20);
  const taskList = (tasks ?? []) as {
    id: string;
    title: string;
    status: string;
    priority: string | null;
    updated_at: string;
  }[];
  const current = taskList.find(
    (t) => t.status === "in_progress" || t.status === "in_review"
  );

  const { data: reports } = await supabase
    .from("reports")
    .select("id, period_date, summary, verified, created_at")
    .eq("agent_id", agentId)
    .order("period_date", { ascending: false })
    .limit(10);
  const reportList = (reports ?? []) as {
    id: string;
    period_date: string;
    summary: string;
    verified: boolean;
    created_at: string;
  }[];

  const { data: handoffs } = await supabase
    .from("task_handoffs")
    .select("id, task_id, status, note, created_at")
    .or(`from_agent_id.eq.${agentId},to_agent_id.eq.${agentId}`)
    .order("created_at", { ascending: false })
    .limit(10);
  const handoffList = (handoffs ?? []) as {
    id: string;
    task_id: string;
    status: string;
    note: string | null;
    created_at: string;
  }[];

  // Real execution runs for this agent (queue + worker output). DEMO rows
  // are fixture outputs and always carry the DEMO label.
  let executionList: {
    id: string;
    task_id: string | null;
    status: string;
    is_demo: boolean;
    output: string | null;
    error: string | null;
    total_tokens: number | null;
    created_at: string;
    tasks: { title: string } | null;
  }[] = [];
  try {
    const { data: executions, error } = await supabase
      .from("task_executions")
      .select(
        "id, task_id, status, is_demo, output, error, total_tokens, created_at, tasks (title)"
      )
      .eq("agent_id", agentId)
      .order("created_at", { ascending: false })
      .limit(20);
    if (!error) executionList = (executions ?? []) as unknown as typeof executionList;
  } catch {
    executionList = [];
  }

  // Phase 3 employment + review evidence. Separate queries so the
  // page degrades cleanly before migration 014 runs: employment stays
  // null and the section shows a plain note instead of crashing.
  type EmploymentRow = {
    autonomy_level: number;
    autonomy_daily_cap_inr: number | string;
    autonomy_granted_by_member_id: string | null;
    employment_status: EmploymentStatus;
    reviewed_at: string | null;
    reviewed_by_member_id: string | null;
    member_id: string;
  };
  let employment: EmploymentRow | null = null;
  try {
    const { data, error } = await supabase
      .from("agents")
      .select(
        "autonomy_level, autonomy_daily_cap_inr, autonomy_granted_by_member_id, employment_status, reviewed_at, reviewed_by_member_id, member_id"
      )
      .eq("id", agentId)
      .eq("workspace_id", id)
      .single();
    if (!error && data) employment = data as EmploymentRow;
  } catch {
    employment = null;
  }

  let agentReceipts: ReturnType<typeof normalizeReceiptRow>[] = [];
  try {
    const { data, error } = await supabase
      .from("work_receipts")
      .select("*")
      .eq("workspace_id", id)
      .eq("agent_id", agentId)
      .order("created_at", { ascending: true });
    if (!error && data) {
      agentReceipts = (data as Record<string, unknown>[]).map(
        normalizeReceiptRow
      );
    }
  } catch {
    agentReceipts = [];
  }

  let approvedApprovals = 0;
  let rejectedApprovals = 0;
  let approvalRequests = 0;
  try {
    const { data, error } = await supabase
      .from("approvals")
      .select("status")
      .eq("workspace_id", id)
      .eq("agent_id", agentId);
    if (!error && data) {
      approvalRequests = data.length;
      for (const row of data) {
        if (row.status === "approved") approvedApprovals += 1;
        if (row.status === "rejected") rejectedApprovals += 1;
      }
    }
  } catch {
    approvedApprovals = 0;
    rejectedApprovals = 0;
    approvalRequests = 0;
  }

  let assignedTasksCount = 0;
  try {
    const { count, error } = await supabase
      .from("tasks")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", id)
      .eq("assigned_agent_id", agentId);
    if (!error && typeof count === "number") assignedTasksCount = count;
  } catch {
    assignedTasksCount = 0;
  }

  const autoApprovedApprovalIds = new Set<string>();
  try {
    const { data, error } = await supabase
      .from("approvals")
      .select("id")
      .eq("workspace_id", id)
      .eq("agent_id", agentId)
      .eq("auto_approved", true);
    if (!error && data) {
      for (const row of data) {
        if (row.id) autoApprovedApprovalIds.add(row.id);
      }
    }
  } catch {
    // Pre-migration 014: no auto-approvals exist yet.
  }

  const agentMemberId = employment?.member_id ?? "";
  const passportScores = computePassportScores({
    receipts: agentReceipts,
    approvedApprovals,
    rejectedApprovals,
    approvalRequests,
    assignedTasks: assignedTasksCount,
    agentMemberId,
    autoApprovedApprovalIds,
  });
  const chronologicalWeights = agentReceipts.map((r) =>
    receiptWeight({
      humanEdited: Boolean(r.human_edited),
      selfApproved: r.approver_member_id === agentMemberId,
      autoApproved: Boolean(
        r.approval_id && autoApprovedApprovalIds.has(r.approval_id)
      ),
    })
  );
  const performanceReview = draftPerformanceReview({
    agentName: a.name,
    verifiedOutcomes: passportScores.verifiedOutcomes,
    approvalRate: passportScores.approvalRate,
    reworkRate: passportScores.reworkRate,
    trustScore: passportScores.trustScore,
    costPerAcceptedUsd: passportScores.costPerVerifiedOutcomeUsd,
    escalationRate: passportScores.escalationRate,
    trustTrend: trustTrendFromWeights(chronologicalWeights),
  });
  const leader = isLeader(membership);
  const recommendationLabel: Record<ReviewRecommendation, string> = {
    keep: "Keep as-is",
    coach: "Coach",
    pip: "Put on PIP",
    insufficient_data: "Not enough data yet",
  };
  const autonomyLevelLabel: Record<number, string> = {
    0: "Level 0 — Everything gated",
    1: "Level 1 — Low-risk auto-approve",
    2: "Level 2 — Broader auto-approve (spend always gated)",
  };

  return (
    <div>
      <PageHeader
        title={a.name}
        description={`${a.role ?? "Agent"} · ${a.provider}${a.model ? ` · ${a.model}` : ""}`}
        actions={
          <>
            <Link
              href={`/workspace/${id}/agents/${agentId}/passport`}
              className="rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-muted hover:border-sand"
            >
              Verified work passport
            </Link>
            <Link
              href={`/workspace/${id}/agents`}
              className="rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-muted hover:border-sand"
            >
              ← All agents
            </Link>
          </>
        }
      />

      <section className="mt-8 grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-line bg-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">
            Status
          </p>
          <div className="mt-2">
            <AgentStatusPill status={a.status} />
          </div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">
            Current task
          </p>
          <p className="mt-2 font-medium text-ink">
            {current ? current.title : "Idle — nothing assigned"}
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">
            Usage
          </p>
          <p className="mt-2 font-medium text-ink">
            {taskList.filter((t) => t.status === "done").length} done /{" "}
            {taskList.length} recent tasks · {reportList.length} reports
          </p>
        </div>
      </section>

      <section className="mt-8 rounded-xl border border-line bg-surface p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-ink">Performance review</h2>
            <p className="mt-1 text-sm text-muted">
              {performanceReview.headline}
            </p>
          </div>
          <span className="rounded-full border border-line px-3 py-1 text-xs font-medium text-ink">
            Recommendation:{" "}
            {recommendationLabel[performanceReview.recommendation]}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-line p-3">
            <div className="text-xs text-muted">Verified outcomes</div>
            <div className="mt-1 text-lg font-semibold text-ink">
              {passportScores.verifiedOutcomes}
            </div>
          </div>
          <div className="rounded-lg border border-line p-3">
            <div className="text-xs text-muted">Approval rate</div>
            <div className="mt-1 text-lg font-semibold text-ink">
              {passportScores.approvalRate !== null
                ? `${Math.round(passportScores.approvalRate * 100)}%`
                : "—"}
            </div>
          </div>
          <div className="rounded-lg border border-line p-3">
            <div className="text-xs text-muted">Rework rate</div>
            <div className="mt-1 text-lg font-semibold text-ink">
              {passportScores.reworkRate !== null
                ? `${Math.round(passportScores.reworkRate * 100)}%`
                : "—"}
            </div>
          </div>
          <div className="rounded-lg border border-line p-3">
            <div className="text-xs text-muted">Trust score</div>
            <div className="mt-1 text-lg font-semibold text-ink">
              {passportScores.trustScore !== null
                ? `${passportScores.trustScore}/100`
                : "—"}
            </div>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
              Strengths
            </h3>
            {performanceReview.strengths.length > 0 ? (
              <ul className="list-disc space-y-1 pl-4 text-sm text-ink">
                {performanceReview.strengths.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">No recorded strengths yet.</p>
            )}
          </div>
          <div className="space-y-1.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
              Concerns
            </h3>
            {performanceReview.concerns.length > 0 ? (
              <ul className="list-disc space-y-1 pl-4 text-sm text-ink">
                {performanceReview.concerns.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">No recorded concerns yet.</p>
            )}
          </div>
        </div>

        {!employment ? (
          <p className="rounded-lg border border-line p-3 text-sm text-muted">
            Employment controls and autonomy settings need database
            migration 014. Once it runs, leaders can manage employment
            cycles and auto-approval caps here.
          </p>
        ) : (
          <div className="space-y-4 border-t border-line pt-4">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
              <div>
                <span className="text-muted">Employment status: </span>
                <span className="font-medium capitalize text-ink">
                  {employment.employment_status}
                </span>
              </div>
              <div>
                <span className="text-muted">Autonomy: </span>
                <span className="font-medium text-ink">
                  {autonomyLevelLabel[employment.autonomy_level] ??
                    `Level ${employment.autonomy_level}`}
                </span>
              </div>
              <div>
                <span className="text-muted">Daily auto-approve cap: </span>
                <span className="font-medium text-ink">
                  {formatInr(Number(employment.autonomy_daily_cap_inr ?? 100))}
                </span>
              </div>
            </div>

            {employment.employment_status === "fired" && (
              <div className="rounded-lg border border-line bg-surface p-3 text-sm text-ink">
                This agent is fired. Its passport stays readable, but it
                cannot request approvals or run executions until a leader
                rehires it.
              </div>
            )}

            {leader && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  {employment.employment_status === "fired" ? (
                    <form action={setEmploymentStatus.bind(null, id, agentId)}>
                      <input
                        type="hidden"
                        name="employment_action"
                        value="rehire"
                      />
                      <button
                        type="submit"
                        className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink-2"
                      >
                        Rehire (returns active at level 0)
                      </button>
                    </form>
                  ) : (
                    <>
                      {(["keep", "coach", "pip", "fire"] as const).map(
                        (cycleAction) => (
                          <form
                            key={cycleAction}
                            action={setEmploymentStatus.bind(null, id, agentId)}
                          >
                            <input
                              type="hidden"
                              name="employment_action"
                              value={cycleAction}
                            />
                            <button
                              type="submit"
                              className="rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-muted hover:border-sand"
                            >
                              {cycleAction === "pip"
                                ? "PIP"
                                : cycleAction[0].toUpperCase() +
                                  cycleAction.slice(1)}
                            </button>
                          </form>
                        )
                      )}
                    </>
                  )}
                </div>

                <form
                  action={setAutonomy.bind(null, id, agentId)}
                  className="flex flex-wrap items-end gap-3"
                >
                  <label className="flex flex-col gap-1 text-sm">
                    <span className="text-xs text-muted">Autonomy level</span>
                    <select
                      name="autonomy_level"
                      defaultValue={String(employment.autonomy_level)}
                      className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink"
                    >
                      <option value="0">0 — Everything gated</option>
                      <option value="1">1 — Low-risk auto-approve</option>
                      <option value="2">
                        2 — Broader auto-approve (spend always gated)
                      </option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-sm">
                    <span className="text-xs text-muted">Daily cap (₹)</span>
                    <input
                      type="number"
                      name="autonomy_daily_cap_inr"
                      min="0"
                      step="1"
                      defaultValue={String(
                        employment.autonomy_daily_cap_inr ?? 100
                      )}
                      className="w-32 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink"
                    />
                  </label>
                  <button
                    type="submit"
                    className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink-2"
                  >
                    Save autonomy
                  </button>
                </form>
              </div>
            )}
          </div>
        )}
      </section>

      {a.system_prompt && (
        <section className="mt-6 rounded-xl border border-line bg-surface p-5">
          <h2 className="font-semibold text-ink">Instructions</h2>
          <p className="mt-2 whitespace-pre-wrap text-sm text-muted">
            {a.system_prompt}
          </p>
        </section>
      )}

      <section className="mt-8">
        <h2 className="font-semibold text-ink">Execution runs</h2>
        <div className="mt-3 space-y-3">
          {executionList.length === 0 && (
            <EmptyState title="No runs yet" hint="Queued, running, and completed agent runs will appear here with their output and token usage." />
          )}
          {executionList.map((x) => (
            <div
              key={x.id}
              className="rounded-xl border border-line bg-surface px-4 py-3"
            >
              <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
                <ExecutionStatusPill status={x.status} />
                {x.is_demo && <DemoPill />}
                <span className="font-medium text-ink">
                  {x.tasks?.title ?? "No linked task"}
                </span>
                <span className="text-xs text-muted">
                  {fmtDateTime(x.created_at)}
                  {x.total_tokens !== null && ` · ${x.total_tokens} tokens`}
                </span>
              </p>
              {x.output && (
                <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm text-muted">
                  {x.output}
                </p>
              )}
              {x.error && (
                <p className="mt-1 text-sm text-[#AC4136]">{x.error}</p>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="mt-8">
        <h2 className="font-semibold text-ink">Assigned tasks</h2>
        <div className="mt-3 space-y-3">
          {taskList.length === 0 && (
            <EmptyState title="No tasks yet" hint="Tasks assigned to this agent will appear here with their status." />
          )}
          {taskList.map((t) => (
            <div
              key={t.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3"
            >
              <span className="text-sm font-medium text-ink">
                {t.title}
              </span>
              <span className="flex items-center gap-3">
                <span className="hidden text-xs text-muted sm:inline">
                  {fmtDateTime(t.updated_at)}
                </span>
                <TaskStatusPill status={t.status} />
              </span>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-8 grid gap-6 lg:grid-cols-2">
        <div>
          <h2 className="font-semibold text-ink">Reports</h2>
          <div className="mt-3 space-y-3">
            {reportList.length === 0 && (
              <EmptyState title="No reports yet" hint="This agent's daily reports will show up here once filed." />
            )}
            {reportList.map((r) => (
              <div
                key={r.id}
                className="rounded-xl border border-line bg-surface p-4"
              >
                <p className="text-sm font-medium text-ink">
                  {r.period_date} — {r.verified ? "Verified" : "Unverified"}
                </p>
                <p className="mt-1 line-clamp-2 text-sm text-muted">
                  {r.summary}
                </p>
              </div>
            ))}
          </div>
        </div>
        <div>
          <h2 className="font-semibold text-ink">Handoffs</h2>
          <div className="mt-3 space-y-3">
            {handoffList.length === 0 && (
              <EmptyState title="No handoffs yet" hint="Structured work passed to or from this agent will appear here." />
            )}
            {handoffList.map((h) => (
              <div
                key={h.id}
                className="rounded-xl border border-line bg-surface p-4"
              >
                <p className="text-sm text-muted">
                  Handoff ({h.status}) · {fmtDateTime(h.created_at)}
                </p>
                {h.note && (
                  <p className="mt-1 text-sm text-muted">{h.note}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
