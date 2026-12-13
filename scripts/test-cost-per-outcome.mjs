// Standalone verification script for Phase 2 cost-per-outcome and learned
// routing. Replicates the pure functions from lib/cost.ts,
// lib/cost-per-outcome.ts, and lib/learned-routing.ts directly so this
// script runs under plain Node without a TypeScript loader, database
// connection, or environment variables. Keep in sync with those files.

const USD_INR_RATE = 92.24;

function usdToInr(usd) {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return null;
  return usd * USD_INR_RATE;
}

function formatInr(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (value === 0) return "₹0.00";
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs < 1) return `${sign}₹${abs.toFixed(4)}`;
  return `${sign}₹${abs.toFixed(2)}`;
}

function normalizeCostUsd(value) {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

function aggregateOutcomeCosts(rows, keyOf) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    let acc = groups.get(key);
    if (!acc) {
      acc = { verifiedOutcomes: 0, effectiveOutcomes: 0, humanEditedCount: 0, receiptsWithCost: 0, effectiveOutcomesWithCost: 0, totalCostUsd: 0 };
      groups.set(key, acc);
    }
    const outcomeWeight = row.human_edited ? 0.5 : 1;
    acc.verifiedOutcomes += 1;
    acc.effectiveOutcomes += outcomeWeight;
    if (row.human_edited) acc.humanEditedCount += 1;
    const cost = normalizeCostUsd(row.cost_usd);
    if (cost !== null) {
      acc.receiptsWithCost += 1;
      acc.effectiveOutcomesWithCost += outcomeWeight;
      acc.totalCostUsd += cost;
    }
  }
  const summaries = [];
  for (const [key, acc] of groups.entries()) {
    const hasCost = acc.receiptsWithCost > 0;
    summaries.push({
      key,
      verifiedOutcomes: acc.verifiedOutcomes,
      effectiveOutcomes: acc.effectiveOutcomes,
      receiptsWithCost: acc.receiptsWithCost,
      totalCostUsd: hasCost ? acc.totalCostUsd : null,
      costPerAcceptedUsd: hasCost ? acc.totalCostUsd / acc.receiptsWithCost : null,
      costPerEffectiveUsd: hasCost && acc.effectiveOutcomesWithCost > 0 ? acc.totalCostUsd / acc.effectiveOutcomesWithCost : null,
      reworkRate: acc.verifiedOutcomes > 0 ? acc.humanEditedCount / acc.verifiedOutcomes : null,
    });
  }
  summaries.sort((a, b) => {
    if (a.costPerEffectiveUsd === null && b.costPerEffectiveUsd === null) return a.key.localeCompare(b.key);
    if (a.costPerEffectiveUsd === null) return 1;
    if (b.costPerEffectiveUsd === null) return -1;
    if (a.costPerEffectiveUsd !== b.costPerEffectiveUsd) return a.costPerEffectiveUsd - b.costPerEffectiveUsd;
    return a.key.localeCompare(b.key);
  });
  return summaries;
}

function costPerOutcomeByAgent(rows) {
  return aggregateOutcomeCosts(rows, (row) => row.agent_id);
}

function costPerOutcomeByActionType(rows) {
  return aggregateOutcomeCosts(rows, (row) => row.action_type);
}

function decideLearnedTier(args) {
  const minSamples = args.minSamples ?? 5;
  const approvalRateFloor = args.approvalRateFloor ?? 0.5;
  const reworkRateCeiling = args.reworkRateCeiling ?? 0.5;
  const entry = args.history.find((item) => item.model === args.cheapModel);
  const decided = entry ? entry.approved + entry.rejected : 0;
  if (!entry || decided < minSamples) {
    return { useStrongFirst: false, reason: `Only ${decided} reviewed outcome${decided === 1 ? "" : "s"} for ${args.cheapModel} (need ${minSamples}); keeping cheap-first routing.` };
  }
  const approvalRate = entry.approved / decided;
  const reworkRate = entry.approved > 0 ? entry.humanEdited / entry.approved : 0;
  const approvalPct = Math.round(approvalRate * 100);
  const reworkPct = Math.round(reworkRate * 100);
  if (approvalRate < approvalRateFloor || reworkRate > reworkRateCeiling) {
    return { useStrongFirst: true, reason: `${args.cheapModel} has ${entry.approved} approved and ${entry.rejected} rejected (${approvalPct}% approval, ${reworkPct}% rework); starting with the strong model for this workspace.` };
  }
  return { useStrongFirst: false, reason: `${args.cheapModel} has ${entry.approved} approved and ${entry.rejected} rejected (${approvalPct}% approval, ${reworkPct}% rework); keeping cheap-first routing.` };
}

const EPSILON = 1e-9;
let failures = 0;
function check(name, condition, detail = "") {
  if (condition) {
    console.log(`PASS: ${name}`);
  } else {
    failures += 1;
    console.error(`FAIL: ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
function approxEqual(actual, expected) {
  return typeof actual === "number" && typeof expected === "number" && Math.abs(actual - expected) < EPSILON;
}

const agentRows = [
  { agent_id: "agent-a", action_type: "draft_email", model: "openai/gpt-oss-20b", cost_usd: 0.10, human_edited: false },
  { agent_id: "agent-a", action_type: "draft_email", model: "openai/gpt-oss-20b", cost_usd: 0.10, human_edited: false },
  { agent_id: "agent-a", action_type: "send_report", model: "openai/gpt-oss-20b", cost_usd: 0.20, human_edited: true },
  { agent_id: "agent-a", action_type: "send_report", model: "openai/gpt-oss-20b", cost_usd: null, human_edited: false },
  { agent_id: "agent-b", action_type: "draft_email", model: "openai/gpt-oss-20b", cost_usd: 0.05, human_edited: false },
  { agent_id: "agent-b", action_type: "draft_email", model: "openai/gpt-oss-20b", cost_usd: 0.05, human_edited: false },
  { agent_id: "agent-c", action_type: "triage_ticket", model: "openai/gpt-oss-20b", cost_usd: null, human_edited: false },
];

const byAgent = costPerOutcomeByAgent(agentRows);
const agentA = byAgent.find((r) => r.key === "agent-a");
const agentB = byAgent.find((r) => r.key === "agent-b");
const agentC = byAgent.find((r) => r.key === "agent-c");

check("Agent A verifiedOutcomes === 4", agentA?.verifiedOutcomes === 4, `got ${agentA?.verifiedOutcomes}`);
check("Agent A effectiveOutcomes === 3.5", approxEqual(agentA?.effectiveOutcomes, 3.5), `got ${agentA?.effectiveOutcomes}`);
check("Agent A receiptsWithCost === 3", agentA?.receiptsWithCost === 3, `got ${agentA?.receiptsWithCost}`);
check("Agent A totalCostUsd === 0.40", approxEqual(agentA?.totalCostUsd, 0.40), `got ${agentA?.totalCostUsd}`);
check("Agent A costPerAcceptedUsd === 0.40/3", approxEqual(agentA?.costPerAcceptedUsd, 0.40 / 3), `got ${agentA?.costPerAcceptedUsd}`);
check("Agent A costPerEffectiveUsd === 0.16", approxEqual(agentA?.costPerEffectiveUsd, 0.16), `got ${agentA?.costPerEffectiveUsd}`);
check("Agent A reworkRate === 0.25", approxEqual(agentA?.reworkRate, 0.25), `got ${agentA?.reworkRate}`);
check("Agent B costPerEffectiveUsd === 0.05", approxEqual(agentB?.costPerEffectiveUsd, 0.05), `got ${agentB?.costPerEffectiveUsd}`);
check("Agent B ranks before Agent A", byAgent[0]?.key === "agent-b" && byAgent[1]?.key === "agent-a", `order: ${byAgent.map((r) => r.key).join(", ")}`);
check("Agent C totalCostUsd === null", agentC?.totalCostUsd === null, `got ${agentC?.totalCostUsd}`);
check("Agent C costPerAcceptedUsd === null", agentC?.costPerAcceptedUsd === null, `got ${agentC?.costPerAcceptedUsd}`);
check("Agent C costPerEffectiveUsd === null", agentC?.costPerEffectiveUsd === null, `got ${agentC?.costPerEffectiveUsd}`);
check("Agent C ranks last", byAgent[byAgent.length - 1]?.key === "agent-c", `last: ${byAgent[byAgent.length - 1]?.key}`);

const stringCostSummary = costPerOutcomeByAgent([
  { agent_id: "agent-str", action_type: "draft_email", model: "openai/gpt-oss-20b", cost_usd: "0.30", human_edited: false },
]);
check('String cost "0.30" normalizes to 0.30', approxEqual(stringCostSummary[0]?.totalCostUsd, 0.30), `got ${stringCostSummary[0]?.totalCostUsd}`);

const byAction = costPerOutcomeByActionType(agentRows);
const draftEmail = byAction.find((r) => r.key === "draft_email");
const sendReport = byAction.find((r) => r.key === "send_report");
const triageTicket = byAction.find((r) => r.key === "triage_ticket");
check(
  "Action-type aggregation groups correctly",
  byAction.length === 3 &&
    draftEmail?.verifiedOutcomes === 4 &&
    approxEqual(draftEmail?.totalCostUsd, 0.30) &&
    sendReport?.verifiedOutcomes === 2 &&
    approxEqual(sendReport?.totalCostUsd, 0.20) &&
    triageTicket?.verifiedOutcomes === 1 &&
    triageTicket?.totalCostUsd === null,
  JSON.stringify(byAction),
);

const CHEAP_MODEL = "openai/gpt-oss-20b";
check("Learned routing: 2 approved / 4 rejected -> strong first", decideLearnedTier({ cheapModel: CHEAP_MODEL, history: [{ model: CHEAP_MODEL, approved: 2, rejected: 4, humanEdited: 0 }] }).useStrongFirst === true);
check("Learned routing: 8 approved / 1 rejected / 1 edited -> cheap first", decideLearnedTier({ cheapModel: CHEAP_MODEL, history: [{ model: CHEAP_MODEL, approved: 8, rejected: 1, humanEdited: 1 }] }).useStrongFirst === false);
check("Learned routing: 1 approved / 1 rejected -> cheap first (below min samples)", decideLearnedTier({ cheapModel: CHEAP_MODEL, history: [{ model: CHEAP_MODEL, approved: 1, rejected: 1, humanEdited: 0 }] }).useStrongFirst === false);
check("Learned routing: 6 approved / 0 rejected / 4 edited -> strong first (rework)", decideLearnedTier({ cheapModel: CHEAP_MODEL, history: [{ model: CHEAP_MODEL, approved: 6, rejected: 0, humanEdited: 4 }] }).useStrongFirst === true);
check("Learned routing: no history -> cheap first", decideLearnedTier({ cheapModel: CHEAP_MODEL, history: [] }).useStrongFirst === false);

check("usdToInr(1) === 92.24", approxEqual(usdToInr(1), 92.24), `got ${usdToInr(1)}`);
check("usdToInr(null) === null", usdToInr(null) === null, `got ${usdToInr(null)}`);
check('formatInr(null) === "—"', formatInr(null) === "—", `got ${formatInr(null)}`);
check('formatInr(0) === "₹0.00"', formatInr(0) === "₹0.00", `got ${formatInr(0)}`);
check('formatInr(0.009224) === "₹0.0092"', formatInr(0.009224) === "₹0.0092", `got ${formatInr(0.009224)}`);
check('formatInr(123.456) === "₹123.46"', formatInr(123.456) === "₹123.46", `got ${formatInr(123.456)}`);

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll checks passed.");
