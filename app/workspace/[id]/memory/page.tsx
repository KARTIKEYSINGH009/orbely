import { revalidatePath } from "next/cache";
import { isLeader, requireWorkspace } from "@/lib/workspace";
import { PageHeader, EmptyState, fmtDateTime } from "@/components/workspace-ui";
import { findReuseCandidates } from "@/lib/memory";
import { validateFactInput, type MemoryFact } from "@/lib/governed-memory";

// Shared memory, two layers:
// 1. Governed memory (Phase 4): facts with provenance. Never silently
//    edited; a correction supersedes the old fact, which stays
//    readable. Per-fact visibility: whole workspace (agents may use
//    it) or leaders only (never sent to agents). Relevant active
//    workspace facts join agent runs in lib/execution.ts.
// 2. Reuse suggestions (earlier): verified outputs similar todo tasks
//    could reuse. Suggestions only, never automatic, because a
//    similar title is not proof the answer is the same.

async function auditMemory(
  supabase: Awaited<ReturnType<typeof requireWorkspace>>["supabase"],
  workspaceId: string,
  membershipId: string,
  action: string,
  factId: string,
  summary: Record<string, unknown>
) {
  try {
    await supabase.from("audit_logs").insert({
      workspace_id: workspaceId,
      actor_type: "member",
      actor_id: membershipId,
      action,
      target_type: "memory_fact",
      target_id: factId,
      summary,
    });
  } catch {
    // Audit logging is best-effort; it never blocks the change.
  }
}

async function addFact(workspaceId: string, formData: FormData) {
  "use server";
  const { supabase, membership } = await requireWorkspace(workspaceId);
  const validation = validateFactInput(String(formData.get("fact") ?? ""));
  if (!validation.ok) return;
  const visibility =
    String(formData.get("visibility") ?? "workspace") === "leaders"
      ? "leaders"
      : "workspace";
  const { data: inserted, error } = await supabase
    .from("memory_facts")
    .insert({
      workspace_id: workspaceId,
      fact: validation.fact,
      source_type: "human",
      created_by_member_id: membership.id,
      visibility,
      status: "active",
    })
    .select("id")
    .single();
  if (error || !inserted) return;
  await auditMemory(supabase, workspaceId, membership.id, "memory_fact_added", inserted.id, {
    visibility,
    source_type: "human",
  });
  revalidatePath(`/workspace/${workspaceId}/memory`);
}

async function correctFact(workspaceId: string, formData: FormData) {
  "use server";
  const { supabase, membership } = await requireWorkspace(workspaceId);
  if (!isLeader(membership)) return;
  const factId = String(formData.get("fact_id") ?? "");
  const validation = validateFactInput(
    String(formData.get("corrected_fact") ?? "")
  );
  if (!factId || !validation.ok) return;
  const note = String(formData.get("correction_note") ?? "").trim() || null;

  const { data: existing, error: fetchError } = await supabase
    .from("memory_facts")
    .select("id, visibility, status")
    .eq("id", factId)
    .eq("workspace_id", workspaceId)
    .single();
  if (fetchError || !existing || existing.status !== "active") return;

  const { data: replacement, error: insertError } = await supabase
    .from("memory_facts")
    .insert({
      workspace_id: workspaceId,
      fact: validation.fact,
      source_type: "human",
      created_by_member_id: membership.id,
      visibility: existing.visibility,
      status: "active",
      supersedes_id: existing.id,
      correction_note: note,
    })
    .select("id")
    .single();
  if (insertError || !replacement) return;

  await supabase
    .from("memory_facts")
    .update({ status: "corrected", updated_at: new Date().toISOString() })
    .eq("id", existing.id)
    .eq("workspace_id", workspaceId);

  await auditMemory(supabase, workspaceId, membership.id, "memory_fact_corrected", replacement.id, {
    old_fact_id: existing.id,
    new_fact_id: replacement.id,
    correction_note: note,
  });
  revalidatePath(`/workspace/${workspaceId}/memory`);
}

async function retireFact(workspaceId: string, formData: FormData) {
  "use server";
  const { supabase, membership } = await requireWorkspace(workspaceId);
  if (!isLeader(membership)) return;
  const factId = String(formData.get("fact_id") ?? "");
  if (!factId) return;
  const { error } = await supabase
    .from("memory_facts")
    .update({ status: "retired", updated_at: new Date().toISOString() })
    .eq("id", factId)
    .eq("workspace_id", workspaceId);
  if (error) return;
  await auditMemory(supabase, workspaceId, membership.id, "memory_fact_retired", factId, {
    status: "retired",
  });
  revalidatePath(`/workspace/${workspaceId}/memory`);
}

async function toggleVisibility(workspaceId: string, formData: FormData) {
  "use server";
  const { supabase, membership } = await requireWorkspace(workspaceId);
  if (!isLeader(membership)) return;
  const factId = String(formData.get("fact_id") ?? "");
  if (!factId) return;
  const { data: existing, error: fetchError } = await supabase
    .from("memory_facts")
    .select("id, visibility")
    .eq("id", factId)
    .eq("workspace_id", workspaceId)
    .single();
  if (fetchError || !existing) return;
  const nextVisibility =
    existing.visibility === "leaders" ? "workspace" : "leaders";
  const { error } = await supabase
    .from("memory_facts")
    .update({
      visibility: nextVisibility,
      updated_at: new Date().toISOString(),
    })
    .eq("id", factId)
    .eq("workspace_id", workspaceId);
  if (error) return;
  await auditMemory(supabase, workspaceId, membership.id, "memory_fact_visibility_changed", factId, {
    from: existing.visibility,
    to: nextVisibility,
  });
  revalidatePath(`/workspace/${workspaceId}/memory`);
}

function sortFactsForDisplay(facts: MemoryFact[]): MemoryFact[] {
  const order: Record<string, number> = { active: 0, corrected: 1, retired: 2 };
  return [...facts].sort((a, b) => {
    const rankDiff = (order[a.status] ?? 9) - (order[b.status] ?? 9);
    if (rankDiff !== 0) return rankDiff;
    return b.created_at.localeCompare(a.created_at);
  });
}

export default async function MemoryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { supabase, workspace, membership } = await requireWorkspace(id);
  const leader = isLeader(membership);

  // Governed facts, isolated so the page degrades cleanly before
  // migration 015 runs.
  let facts: MemoryFact[] | null = null;
  try {
    const { data, error } = await supabase
      .from("memory_facts")
      .select(
        "id, fact, source_type, visibility, status, created_at, created_by_member_id, supersedes_id, correction_note"
      )
      .eq("workspace_id", id)
      .order("created_at", { ascending: false });
    if (!error && data) facts = sortFactsForDisplay(data as MemoryFact[]);
  } catch {
    facts = null;
  }

  const { data: tasks } = await supabase
    .from("tasks")
    .select("id, title, status, result")
    .eq("workspace_id", id)
    .order("created_at", { ascending: false });
  const all = (tasks ?? []) as {
    id: string;
    title: string;
    status: string;
    result: string | null;
  }[];
  const verified = all.filter(
    (t) => (t.status === "done" || t.status === "in_review") && t.result
  );
  const todos = all.filter((t) => t.status === "todo");

  const inputCls =
    "w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-brass focus:outline-none";

  return (
    <div>
      <PageHeader
        title="Shared memory"
        description={`Governed facts with provenance, plus verified work in ${workspace.name} that other tasks can reuse. Facts are never silently edited; corrections supersede.`}
      />

      <section className="mt-10">
        <h2 className="font-semibold text-ink">Governed memory</h2>
        <p className="mt-1 text-sm text-muted">
          Relevant active facts join agent runs with their provenance.
          Leaders-only facts never reach agents.
        </p>

        {facts === null ? (
          <p className="mt-3 rounded-xl border border-line bg-surface p-5 text-sm text-muted">
            Governed memory needs database migration 015. Once it runs,
            leaders and members can record facts here.
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            <form
              action={addFact.bind(null, id)}
              className="space-y-3 rounded-xl border border-line bg-surface p-5"
            >
              <label
                htmlFor="fact"
                className="block text-sm font-medium text-ink"
              >
                Record a fact
              </label>
              <textarea
                id="fact"
                name="fact"
                rows={3}
                required
                maxLength={2000}
                placeholder="Example: Refunds above 5,000 rupees need leader approval."
                className={inputCls}
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <label htmlFor="visibility" className="text-sm text-muted">
                    Visibility
                  </label>
                  <select
                    id="visibility"
                    name="visibility"
                    defaultValue="workspace"
                    className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-brass focus:outline-none"
                  >
                    <option value="workspace">
                      Whole workspace, agents may use it
                    </option>
                    <option value="leaders">
                      Leaders only, never sent to agents
                    </option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink-2"
                >
                  Add fact
                </button>
              </div>
            </form>

            {facts.length === 0 && (
              <EmptyState
                title="No memory facts yet"
                hint="Facts recorded here are shared with agents on relevant tasks, with provenance."
              />
            )}

            {facts.map((item) => {
              const isActive = item.status === "active";
              return (
                <div
                  key={item.id}
                  className="space-y-3 rounded-xl border border-line bg-surface p-5"
                >
                  <p className="whitespace-pre-wrap text-sm text-ink">
                    {item.fact}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                    <span>Source: {item.source_type}</span>
                    <span>Recorded: {fmtDateTime(item.created_at)}</span>
                    <span>
                      Visibility:{" "}
                      {item.visibility === "leaders"
                        ? "Leaders only"
                        : "Whole workspace"}
                    </span>
                    {!isActive && <span>Status: {item.status}</span>}
                    {item.supersedes_id && (
                      <span>Supersedes an earlier fact</span>
                    )}
                  </div>
                  {item.correction_note && (
                    <p className="text-xs text-muted">
                      Correction note: {item.correction_note}
                    </p>
                  )}

                  {leader && isActive && (
                    <div className="space-y-3 border-t border-line pt-3">
                      <form
                        action={correctFact.bind(null, id)}
                        className="space-y-2"
                      >
                        <input type="hidden" name="fact_id" value={item.id} />
                        <textarea
                          name="corrected_fact"
                          rows={2}
                          required
                          maxLength={2000}
                          placeholder="Corrected fact"
                          className={inputCls}
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            name="correction_note"
                            placeholder="Why is this being corrected?"
                            className="min-w-[200px] flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-brass focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink-2"
                          >
                            Save correction
                          </button>
                        </div>
                      </form>
                      <div className="flex flex-wrap items-center gap-2">
                        <form action={toggleVisibility.bind(null, id)}>
                          <input
                            type="hidden"
                            name="fact_id"
                            value={item.id}
                          />
                          <button
                            type="submit"
                            className="rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-muted hover:border-sand"
                          >
                            {item.visibility === "leaders"
                              ? "Make visible to workspace"
                              : "Restrict to leaders"}
                          </button>
                        </form>
                        <form action={retireFact.bind(null, id)}>
                          <input
                            type="hidden"
                            name="fact_id"
                            value={item.id}
                          />
                          <button
                            type="submit"
                            className="rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-muted hover:border-sand"
                          >
                            Retire
                          </button>
                        </form>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="mt-10">
        <h2 className="font-semibold text-ink">
          Reuse suggestions for todo tasks
        </h2>
        <div className="mt-3 space-y-3">
          {todos.length === 0 && (
            <EmptyState
              title="No todo tasks"
              hint="Create a todo task, then similar verified work will be suggested here."
            />
          )}
          {todos.map((t) => {
            const cands = findReuseCandidates(t.title, verified);
            return (
              <div
                key={t.id}
                className="rounded-xl border border-line bg-surface p-5"
              >
                <p className="font-medium text-ink">{t.title}</p>
                {cands.length === 0 ? (
                  <p className="mt-2 text-sm text-muted">
                    No similar verified work found. Run this fresh.
                  </p>
                ) : (
                  cands.map((c) => (
                    <p key={c.id} className="mt-2 text-sm text-muted">
                      Reuse candidate: {c.title} (
                      {(c.score * 100).toFixed(0)}% title overlap). Check the
                      verified result before reusing it.
                    </p>
                  ))
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section className="mt-10">
        <h2 className="font-semibold text-ink">Verified outputs</h2>
        <div className="mt-3 space-y-3">
          {verified.length === 0 && (
            <EmptyState
              title="No verified outputs yet"
              hint="Complete and accept a task, then its result will appear here as reusable memory."
            />
          )}
          {verified.map((t) => (
            <div
              key={t.id}
              className="rounded-xl border border-line bg-surface p-5"
            >
              <p className="font-medium text-ink">{t.title}</p>
              <p className="mt-2 text-sm text-muted">{t.result}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
