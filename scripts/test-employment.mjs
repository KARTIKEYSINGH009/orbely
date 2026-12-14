// Standalone verification script for Phase 3 earned autonomy.
// Replicates the pure functions from lib/employment.ts so it runs
// under plain Node without a TypeScript loader, database, or env
// vars. draftPerformanceReview is replicated for its recommendation
// rules; headline/strength/concern wording lives in lib/employment.ts.
// Keep the policy numbers in sync with that file.

const AUTO_APPROVABLE_ACTIONS = {
  0: [],
  1: ["send_message", "other"],
  2: ["send_message", "other", "external_call", "publish"],
};

function decideAutoApproval({ autonomyLevel, employmentStatus, actionType, todayAutoApprovedCostInr, dailyCapInr }) {
  if (employmentStatus !== "active") return { autoApprove: false, reason: `Agent employment status is "${employmentStatus}"; only active agents can auto-approve.` };
  if (actionType === "spend") return { autoApprove: false, reason: "Spend actions always require human approval." };
  if (autonomyLevel !== 1 && autonomyLevel !== 2) return { autoApprove: false, reason: `Autonomy level ${autonomyLevel} requires human approval for all actions.` };
  const allowed = AUTO_APPROVABLE_ACTIONS[autonomyLevel];
  if (!allowed.includes(actionType)) return { autoApprove: false, reason: `Action "${actionType}" is not auto-approvable at autonomy level ${autonomyLevel}.` };
  if (todayAutoApprovedCostInr >= dailyCapInr) return { autoApprove: false, reason: `Today's auto-approved spend (₹${todayAutoApprovedCostInr.toFixed(2)}) has reached the daily cap of ₹${dailyCapInr.toFixed(2)}.` };
  const headroom = Math.max(0, dailyCapInr - todayAutoApprovedCostInr);
  return { autoApprove: true, reason: `Auto-approved "${actionType}" under autonomy level ${autonomyLevel} (₹${headroom.toFixed(2)} remaining in daily cap).` };
}

function draftPerformanceReview({ agentName, verifiedOutcomes, approvalRate, reworkRate }) {
  if (verifiedOutcomes < 5) return { headline: `${agentName} does not have enough verified work yet (${verifiedOutcomes} outcomes) to judge performance.`, strengths: [], concerns: [], recommendation: "insufficient_data" };
  if (approvalRate !== null && approvalRate >= 0.8 && (reworkRate ?? 0) <= 0.2) return { headline: `${agentName} is performing reliably across ${verifiedOutcomes} verified outcomes; recommend keeping as-is.`, strengths: [], concerns: [], recommendation: "keep" };
  if ((approvalRate !== null && approvalRate < 0.5) || (reworkRate !== null && reworkRate > 0.5)) return { headline: `${agentName} is showing significant quality issues across ${verifiedOutcomes} verified outcomes; recommend a PIP.`, strengths: [], concerns: [], recommendation: "pip" };
  return { headline: `${agentName} has mixed results across ${verifiedOutcomes} verified outcomes; recommend coaching.`, strengths: [], concerns: [], recommendation: "coach" };
}

function trustTrendFromWeights(weights) {
  if (weights.length < 4) return null;
  const split = Math.floor(weights.length / 2);
  const firstHalf = weights.slice(0, split);
  const secondHalf = weights.slice(split);
  const firstAvg = firstHalf.reduce((s, w) => s + w, 0) / firstHalf.length;
  const secondAvg = secondHalf.reduce((s, w) => s + w, 0) / secondHalf.length;
  return secondAvg - firstAvg;
}

function receiptWeight({ humanEdited, selfApproved, autoApproved }) {
  let weight = 1.0;
  if (humanEdited) weight *= 0.5;
  if (selfApproved) weight *= 0.5;
  if (autoApproved) weight *= 0.5;
  return weight;
}

let failures = 0;
function check(name, actual, expected) {
  if (Object.is(actual, expected)) {
    console.log(`PASS: ${name}`);
  } else {
    failures += 1;
    console.error(`FAIL: ${name} (expected ${expected}, got ${actual})`);
  }
}

check("level 0 send_message -> false", decideAutoApproval({ autonomyLevel: 0, employmentStatus: "active", actionType: "send_message", todayAutoApprovedCostInr: 0, dailyCapInr: 100 }).autoApprove, false);
check("level 1 send_message active, today 0 cap 100 -> true", decideAutoApproval({ autonomyLevel: 1, employmentStatus: "active", actionType: "send_message", todayAutoApprovedCostInr: 0, dailyCapInr: 100 }).autoApprove, true);
check("level 1 publish -> false", decideAutoApproval({ autonomyLevel: 1, employmentStatus: "active", actionType: "publish", todayAutoApprovedCostInr: 0, dailyCapInr: 100 }).autoApprove, false);
check("level 2 publish -> true", decideAutoApproval({ autonomyLevel: 2, employmentStatus: "active", actionType: "publish", todayAutoApprovedCostInr: 0, dailyCapInr: 100 }).autoApprove, true);
check("level 2 spend -> false", decideAutoApproval({ autonomyLevel: 2, employmentStatus: "active", actionType: "spend", todayAutoApprovedCostInr: 0, dailyCapInr: 100 }).autoApprove, false);
check("level 2 send_message but pip -> false", decideAutoApproval({ autonomyLevel: 2, employmentStatus: "pip", actionType: "send_message", todayAutoApprovedCostInr: 0, dailyCapInr: 100 }).autoApprove, false);
check("level 2 send_message but fired -> false", decideAutoApproval({ autonomyLevel: 2, employmentStatus: "fired", actionType: "send_message", todayAutoApprovedCostInr: 0, dailyCapInr: 100 }).autoApprove, false);
check("level 1 send_message today 100 cap 100 -> false", decideAutoApproval({ autonomyLevel: 1, employmentStatus: "active", actionType: "send_message", todayAutoApprovedCostInr: 100, dailyCapInr: 100 }).autoApprove, false);
check("level 1 send_message today 99.5 cap 100 -> true", decideAutoApproval({ autonomyLevel: 1, employmentStatus: "active", actionType: "send_message", todayAutoApprovedCostInr: 99.5, dailyCapInr: 100 }).autoApprove, true);

check("outcomes 3 -> insufficient_data", draftPerformanceReview({ agentName: "Scout", verifiedOutcomes: 3, approvalRate: 1.0, reworkRate: 0.0 }).recommendation, "insufficient_data");
check("outcomes 10, approval 0.9, rework 0.1 -> keep", draftPerformanceReview({ agentName: "Scout", verifiedOutcomes: 10, approvalRate: 0.9, reworkRate: 0.1 }).recommendation, "keep");
check("outcomes 10, approval 0.4, rework 0.1 -> pip", draftPerformanceReview({ agentName: "Scout", verifiedOutcomes: 10, approvalRate: 0.4, reworkRate: 0.1 }).recommendation, "pip");
check("outcomes 10, approval 0.9, rework 0.6 -> pip", draftPerformanceReview({ agentName: "Scout", verifiedOutcomes: 10, approvalRate: 0.9, reworkRate: 0.6 }).recommendation, "pip");
check("outcomes 10, approval 0.7, rework 0.3 -> coach", draftPerformanceReview({ agentName: "Scout", verifiedOutcomes: 10, approvalRate: 0.7, reworkRate: 0.3 }).recommendation, "coach");

check("trustTrend [1,1,0.5,0.5] -> -0.5", trustTrendFromWeights([1, 1, 0.5, 0.5]), -0.5);
check("trustTrend [0.5,0.5,1,1] -> 0.5", trustTrendFromWeights([0.5, 0.5, 1, 1]), 0.5);
check("trustTrend [1,1,1] -> null", trustTrendFromWeights([1, 1, 1]), null);

check("receiptWeight clean independent human -> 1", receiptWeight({ humanEdited: false, selfApproved: false, autoApproved: false }), 1);
check("receiptWeight edited -> 0.5", receiptWeight({ humanEdited: true, selfApproved: false, autoApproved: false }), 0.5);
check("receiptWeight self -> 0.5", receiptWeight({ humanEdited: false, selfApproved: true, autoApproved: false }), 0.5);
check("receiptWeight auto -> 0.5", receiptWeight({ humanEdited: false, selfApproved: false, autoApproved: true }), 0.5);
check("receiptWeight edited+self+auto -> 0.125", receiptWeight({ humanEdited: true, selfApproved: true, autoApproved: true }), 0.125);

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll employment checks passed.");
