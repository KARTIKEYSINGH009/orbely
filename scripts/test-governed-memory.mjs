// Standalone verification for Phase 4 governed memory. Replicates
// titleSimilarity from lib/memory.ts and the pure functions from
// lib/governed-memory.ts so it runs under plain Node without a
// TypeScript loader, database, or env vars. Keep in sync.

function titleSimilarity(a, b) {
  const words = (s) => new Set(s.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
  const A = words(a), B = words(b);
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0; A.forEach((w) => { if (B.has(w)) inter += 1; });
  return inter / Math.max(A.size, B.size);
}

const MEMORY_HEADER =
  "Workspace memory (facts recorded by your team; they may be wrong or outdated, and the task instructions win on any conflict):";

function rankFactsForTask(facts, taskText, limit = 5) {
  if (!taskText.trim() || limit <= 0) return [];
  const scored = [];
  for (const fact of facts) {
    if (fact.status !== "active" || fact.visibility !== "workspace") continue;
    const score = titleSimilarity(taskText, fact.fact);
    if (score > 0) scored.push({ fact, score });
  }
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.fact.created_at.localeCompare(a.fact.created_at);
  });
  return scored.slice(0, limit);
}

function formatDateYmd(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  return date.toISOString().slice(0, 10);
}

function buildMemoryContext(ranked, maxChars = 1600) {
  if (ranked.length === 0) return null;
  const lines = [MEMORY_HEADER];
  let currentLength = MEMORY_HEADER.length;
  for (let i = 0; i < ranked.length; i++) {
    const { fact } = ranked[i];
    const provenance = `(source: ${fact.source_type}, recorded ${formatDateYmd(fact.created_at)})`;
    const fullLine = `- ${fact.fact} ${provenance}`;
    const candidateLength = currentLength + 1 + fullLine.length;
    if (candidateLength <= maxChars) {
      lines.push(fullLine);
      currentLength = candidateLength;
      continue;
    }
    if (i === 0) {
      const suffix = `... ${provenance}`;
      const availableForFact = maxChars - (currentLength + 1 + 2 + suffix.length);
      if (availableForFact > 0) {
        lines.push(`- ${fact.fact.slice(0, availableForFact).trimEnd()}${suffix}`);
      } else {
        const fallbackRoom = Math.max(10, maxChars - currentLength - 1);
        const clipped = fullLine.slice(0, Math.max(1, fallbackRoom - 3)).trimEnd();
        lines.push(`${clipped}...`);
      }
    }
    break;
  }
  return lines.join("\n");
}

function validateFactInput(raw) {
  const normalized = raw.trim().replace(/\s+/g, " ");
  if (normalized.length === 0) return { ok: false, error: "Fact cannot be empty." };
  if (normalized.length > 2000) return { ok: false, error: "Fact must be 2000 characters or fewer." };
  return { ok: true, fact: normalized };
}

let failures = 0;
function check(name, condition, detail = "") {
  if (condition) console.log(`PASS: ${name}`);
  else { failures += 1; console.error(`FAIL: ${name}${detail ? ` — ${detail}` : ""}`); }
}
function makeFact(o) {
  return {
    id: o.id ?? "f1", fact: o.fact, source_type: o.source_type ?? "human",
    visibility: o.visibility ?? "workspace", status: o.status ?? "active",
    created_at: o.created_at ?? "2026-12-01T10:00:00.000Z",
    created_by_member_id: null, supersedes_id: null, correction_note: null,
  };
}

{
  const facts = [
    makeFact({ id: "refunds-active", fact: "Refunds above 5000 rupees need leader approval" }),
    makeFact({ id: "leaders-secret", fact: "Secret pricing floor is 999", visibility: "leaders" }),
    makeFact({ id: "refunds-retired", fact: "Refunds are unlimited", status: "retired" }),
    makeFact({ id: "wifi", fact: "Office wifi password rotates monthly" }),
  ];
  const ranked = rankFactsForTask(facts, "refund approval for customer");
  check("rank excludes leaders, retired, unrelated",
    ranked.length === 1 && ranked[0].fact.id === "refunds-active",
    JSON.stringify(ranked.map((r) => r.fact.id)));
}
{
  const ranked = rankFactsForTask(
    [makeFact({ id: "f1", fact: "Refunds above 5000 rupees need leader approval" })],
    "quantum banana telescope"
  );
  check("rank empty on zero overlap", ranked.length === 0);
}
{
  const facts = Array.from({ length: 7 }, (_, i) =>
    makeFact({ id: `r-${i + 1}`, fact: `Weekly report rule number ${i + 1}`, created_at: `2026-12-0${i + 1}T10:00:00.000Z` }));
  const ranked = rankFactsForTask(facts, "report");
  check("rank caps at 5, newest first on tie",
    ranked.length === 5 && ranked[0].fact.id === "r-7",
    `length ${ranked.length}, first ${ranked[0]?.fact.id}`);
}
{
  check("context null when empty", buildMemoryContext([]) === null);
  const ctx = buildMemoryContext([{ fact: makeFact({ id: "f1", fact: "Refunds above 5000 rupees need leader approval", created_at: "2026-12-10T08:30:00.000Z" }), score: 0.5 }]);
  check("context has header, fact, source, date",
    Boolean(ctx && ctx.includes(MEMORY_HEADER) && ctx.includes("Refunds above 5000") && ctx.includes("source: human") && ctx.includes("recorded 2026-12-10")));
  const threeLong = [1, 2, 3].map((n) => ({
    fact: makeFact({ id: `long-${n}`, fact: `Long policy statement number ${n} describing detailed operational steps for customer escalations and approvals across regions.`, created_at: `2026-12-0${n}T08:00:00.000Z` }),
    score: 0.8,
  }));
  const tight = buildMemoryContext(threeLong, 120);
  const lines = tight ? tight.split("\n").slice(1) : [];
  check("context tight cap, no unmarked partial lines",
    Boolean(tight && tight.length <= 200 && lines.length === 1 && lines.every((l) => l.endsWith(")") || l.endsWith("..."))),
    `length=${tight?.length}, lines=${lines.length}`);
}
{
  const ok = validateFactInput("  hello   world  ");
  check("validate trims and collapses", ok.ok === true && ok.fact === "hello world");
  check("validate rejects empty", validateFactInput("").ok === false);
  check("validate rejects 2001 chars", validateFactInput("a".repeat(2001)).ok === false);
}

if (failures > 0) { console.error(`\n${failures} check(s) failed.`); process.exit(1); }
console.log("\nAll governed memory checks passed.");
