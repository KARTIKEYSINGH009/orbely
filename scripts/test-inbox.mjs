// Standalone verification for Phase 5 inbox ordering and age labels.
// Replicates buildInboxItems and inboxAgeLabel from lib/inbox.ts so
// it runs under plain Node without a TypeScript loader. Keep in sync.

const REPORT_SUMMARY_MAX_CHARS = 80;
function truncateSummary(summary) {
  const trimmed = summary.trim();
  if (trimmed.length <= REPORT_SUMMARY_MAX_CHARS) return trimmed;
  return `${trimmed.slice(0, REPORT_SUMMARY_MAX_CHARS).trimEnd()}…`;
}
function timestampMs(iso) {
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}
function buildInboxItems({ workspaceId, approvals, reports, reviewTasks }) {
  const base = `/workspace/${workspaceId}`;
  const approvalItems = approvals.map((row) => {
    const label = row.action_type.replace(/_/g, " ");
    const reason = row.reason?.trim();
    return {
      kind: "approval", id: row.id,
      title: reason ? `${label} — ${reason}` : label,
      agentId: row.agent_id, createdAt: row.created_at,
      href: `${base}/approvals`, isSpend: row.action_type === "spend",
    };
  });
  const reportItems = reports.map((row) => ({
    kind: "report", id: row.id,
    title: `Daily report ${row.period_date}: ${truncateSummary(row.summary)}`,
    agentId: row.agent_id, createdAt: row.created_at,
    href: `${base}/reports`, isSpend: false,
  }));
  const taskItems = reviewTasks.map((row) => ({
    kind: "review_task", id: row.id, title: row.title,
    agentId: row.assigned_agent_id, createdAt: row.updated_at,
    href: `${base}/tasks`, isSpend: false,
  }));
  const combined = [...approvalItems, ...reportItems, ...taskItems];
  combined.sort((a, b) => {
    if (a.isSpend !== b.isSpend) return a.isSpend ? -1 : 1;
    return timestampMs(a.createdAt) - timestampMs(b.createdAt);
  });
  return combined;
}
function inboxAgeLabel(createdAt, now) {
  const diffMs = now.getTime() - new Date(createdAt).getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) return "just now";
  const diffMinutes = Math.floor(diffMs / 60_000);
  if (diffMinutes < 5) return "just now";
  if (diffMinutes < 60) return `${diffMinutes}m old`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h old`;
  return `${Math.floor(diffHours / 24)}d old`;
}

let failed = 0;
function check(name, condition, detail = "") {
  if (condition) console.log(`PASS: ${name}`);
  else { failed += 1; console.error(`FAIL: ${name}${detail ? ` (${detail})` : ""}`); }
}

const mixed = buildInboxItems({
  workspaceId: "ws-1",
  approvals: [
    { id: "app-msg", agent_id: "ag-1", action_type: "send_message", reason: "First receipt", created_at: "2026-12-14T10:00:00Z" },
    { id: "app-spend", agent_id: "ag-2", action_type: "spend", reason: null, created_at: "2026-12-14T12:00:00Z" },
  ],
  reports: [
    { id: "rep-1", agent_id: "ag-1", summary: "A".repeat(100), period_date: "2026-12-14", created_at: "2026-12-14T09:00:00Z" },
  ],
  reviewTasks: [
    { id: "task-1", title: "Ship it", assigned_agent_id: "ag-3", updated_at: "2026-12-14T08:00:00Z" },
  ],
});
check("spend first, then oldest first",
  JSON.stringify(mixed.map((i) => i.id)) === JSON.stringify(["app-spend", "task-1", "rep-1", "app-msg"]),
  JSON.stringify(mixed.map((i) => i.id)));
check("spend flag", mixed[0].isSpend === true);
check("approval title", mixed[3].title === "send message — First receipt", mixed[3].title);
check("report title truncated",
  mixed[2].title.startsWith("Daily report 2026-12-14: ") && mixed[2].title.endsWith("…"));
check("hrefs",
  mixed[0].href === "/workspace/ws-1/approvals" &&
  mixed[1].href === "/workspace/ws-1/tasks" &&
  mixed[2].href === "/workspace/ws-1/reports" &&
  mixed[3].href === "/workspace/ws-1/approvals");
check("empty input", buildInboxItems({ workspaceId: "ws-1", approvals: [], reports: [], reviewTasks: [] }).length === 0);

const now = new Date("2026-12-14T12:00:00Z");
for (const [ts, expected] of [
  ["2026-12-14T11:58:00Z", "just now"],
  ["2026-12-14T11:30:00Z", "30m old"],
  ["2026-12-14T09:00:00Z", "3h old"],
  ["2026-12-12T12:00:00Z", "2d old"],
  ["2026-12-14T13:00:00Z", "just now"],
]) {
  check(`age ${ts} -> ${expected}`, inboxAgeLabel(ts, now) === expected, inboxAgeLabel(ts, now));
}

if (failed > 0) { console.error(`\n${failed} check(s) failed.`); process.exit(1); }
console.log("\nAll inbox checks passed.");
