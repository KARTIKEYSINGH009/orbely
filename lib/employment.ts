// Phase 3: earned autonomy and employment cycles. Pure policy and
// review drafting, no database access. Levels are human-granted only,
// never automatic. The auto-drafted review may recommend keep, coach,
// or PIP, never fire: firing and rehiring are human-only decisions.

export type EmploymentStatus = "active" | "coaching" | "pip" | "fired";

export type AutonomyLevel = 0 | 1 | 2;

// Spend is never auto-approved at any level, so it appears in no list.
export const AUTO_APPROVABLE_ACTIONS: Record<AutonomyLevel, string[]> = {
  0: [],
  1: ["send_message", "other"],
  2: ["send_message", "other", "external_call", "publish"],
};

export function decideAutoApproval(args: {
  autonomyLevel: number;
  employmentStatus: string;
  actionType: string;
  todayAutoApprovedCostInr: number;
  dailyCapInr: number;
}): { autoApprove: boolean; reason: string } {
  const {
    autonomyLevel,
    employmentStatus,
    actionType,
    todayAutoApprovedCostInr,
    dailyCapInr,
  } = args;

  // Coaching, PIP, or fired revokes autonomy in effect without
  // erasing the granted level; returning to active restores it.
  if (employmentStatus !== "active") {
    return {
      autoApprove: false,
      reason: `Agent employment status is "${employmentStatus}"; only active agents can auto-approve.`,
    };
  }

  if (actionType === "spend") {
    return {
      autoApprove: false,
      reason: "Spend actions always require human approval.",
    };
  }

  if (autonomyLevel !== 1 && autonomyLevel !== 2) {
    return {
      autoApprove: false,
      reason: `Autonomy level ${autonomyLevel} requires human approval for all actions.`,
    };
  }

  const allowed = AUTO_APPROVABLE_ACTIONS[autonomyLevel];
  if (!allowed.includes(actionType)) {
    return {
      autoApprove: false,
      reason: `Action "${actionType}" is not auto-approvable at autonomy level ${autonomyLevel}.`,
    };
  }

  if (todayAutoApprovedCostInr >= dailyCapInr) {
    return {
      autoApprove: false,
      reason: `Today's auto-approved spend (₹${todayAutoApprovedCostInr.toFixed(2)}) has reached the daily cap of ₹${dailyCapInr.toFixed(2)}.`,
    };
  }

  const headroom = Math.max(0, dailyCapInr - todayAutoApprovedCostInr);
  return {
    autoApprove: true,
    reason: `Auto-approved "${actionType}" under autonomy level ${autonomyLevel} (₹${headroom.toFixed(2)} remaining in daily cap).`,
  };
}

export type ReviewRecommendation =
  | "keep"
  | "coach"
  | "pip"
  | "insufficient_data";

export type PerformanceReview = {
  headline: string;
  strengths: string[];
  concerns: string[];
  recommendation: ReviewRecommendation;
};

function formatPercent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

// Evidence-based review draft from receipt numbers only. Every
// sentence uses a real input value; nothing is invented. The
// recommendation is advice for a human cycle decision, never an
// automatic action, and it never recommends firing.
export function draftPerformanceReview(args: {
  agentName: string;
  verifiedOutcomes: number;
  approvalRate: number | null;
  reworkRate: number | null;
  trustScore: number | null;
  costPerAcceptedUsd: number | null;
  escalationRate: number | null;
  trustTrend: number | null;
}): PerformanceReview {
  const {
    agentName,
    verifiedOutcomes,
    approvalRate,
    reworkRate,
    trustScore,
    costPerAcceptedUsd,
    escalationRate,
    trustTrend,
  } = args;

  const strengths: string[] = [];
  const concerns: string[] = [];

  if (approvalRate !== null) {
    if (approvalRate >= 0.8) {
      strengths.push(
        `High approval rate at ${formatPercent(approvalRate)} across decided requests.`
      );
    } else if (approvalRate < 0.5) {
      concerns.push(
        `Low approval rate at ${formatPercent(approvalRate)} across decided requests.`
      );
    } else {
      concerns.push(
        `Moderate approval rate at ${formatPercent(approvalRate)} leaves room to improve.`
      );
    }
  }

  if (reworkRate !== null) {
    if (reworkRate <= 0.2) {
      strengths.push(
        `Low human rework rate at ${formatPercent(reworkRate)} of verified outcomes.`
      );
    } else if (reworkRate > 0.5) {
      concerns.push(
        `High human rework rate at ${formatPercent(reworkRate)} of verified outcomes.`
      );
    } else {
      concerns.push(
        `Rework rate of ${formatPercent(reworkRate)} shows frequent human edits.`
      );
    }
  }

  if (trustScore !== null) {
    if (trustScore >= 80) {
      strengths.push(`Strong trust score of ${trustScore}/100.`);
    } else if (trustScore < 50) {
      concerns.push(`Low trust score of ${trustScore}/100.`);
    }
  }

  if (trustTrend !== null && Math.abs(trustTrend) >= 0.15) {
    const deltaPoints = Math.round(Math.abs(trustTrend) * 100);
    if (trustTrend > 0) {
      strengths.push(
        `Trust quality is trending up (+${deltaPoints} points in the recent half of receipts).`
      );
    } else {
      concerns.push(
        `Trust quality is trending down (-${deltaPoints} points in the recent half of receipts).`
      );
    }
  }

  if (costPerAcceptedUsd !== null) {
    strengths.push(
      `Average cost per accepted outcome is $${costPerAcceptedUsd.toFixed(4)}.`
    );
  }

  if (escalationRate !== null && escalationRate > 0.5) {
    concerns.push(
      `High escalation rate at ${formatPercent(escalationRate)} of assigned tasks.`
    );
  }

  if (verifiedOutcomes < 5) {
    return {
      headline: `${agentName} does not have enough verified work yet (${verifiedOutcomes} outcomes) to judge performance.`,
      strengths,
      concerns,
      recommendation: "insufficient_data",
    };
  }

  if (
    approvalRate !== null &&
    approvalRate >= 0.8 &&
    (reworkRate ?? 0) <= 0.2
  ) {
    return {
      headline: `${agentName} is performing reliably across ${verifiedOutcomes} verified outcomes; recommend keeping as-is.`,
      strengths,
      concerns,
      recommendation: "keep",
    };
  }

  if (
    (approvalRate !== null && approvalRate < 0.5) ||
    (reworkRate !== null && reworkRate > 0.5)
  ) {
    return {
      headline: `${agentName} is showing significant quality issues across ${verifiedOutcomes} verified outcomes; recommend a PIP.`,
      strengths,
      concerns,
      recommendation: "pip",
    };
  }

  return {
    headline: `${agentName} has mixed results across ${verifiedOutcomes} verified outcomes; recommend coaching.`,
    strengths,
    concerns,
    recommendation: "coach",
  };
}

// Second-half minus first-half average receipt weight, chronological
// order. Null under 4 receipts: too little history to call a trend.
export function trustTrendFromWeights(weights: number[]): number | null {
  if (weights.length < 4) {
    return null;
  }
  const split = Math.floor(weights.length / 2);
  const firstHalf = weights.slice(0, split);
  const secondHalf = weights.slice(split);
  const firstAvg =
    firstHalf.reduce((sum, w) => sum + w, 0) / firstHalf.length;
  const secondAvg =
    secondHalf.reduce((sum, w) => sum + w, 0) / secondHalf.length;
  return secondAvg - firstAvg;
}

// One trust-weight rule everywhere (passport, review trend): clean
// independent human approval counts full; human-edited, self-approved,
// and auto-approved each count half again, multiplicatively.
export function receiptWeight(args: {
  humanEdited: boolean;
  selfApproved: boolean;
  autoApproved: boolean;
}): number {
  let weight = 1.0;
  if (args.humanEdited) weight *= 0.5;
  if (args.selfApproved) weight *= 0.5;
  if (args.autoApproved) weight *= 0.5;
  return weight;
}
