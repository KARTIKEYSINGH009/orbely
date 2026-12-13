// Phase 2: cost per accepted outcome. Pure aggregation over signed
// work receipts (lib/receipts.ts), no database access here. Every
// number comes from work a human approved; receipts are the only
// input, so nothing here can invent an outcome.

export type ReceiptCostRow = {
  agent_id: string;
  action_type: string;
  model: string | null;
  cost_usd: number | string | null;
  human_edited: boolean;
};

export type OutcomeCostSummary = {
  key: string;
  verifiedOutcomes: number;
  effectiveOutcomes: number;
  receiptsWithCost: number;
  totalCostUsd: number | null;
  costPerAcceptedUsd: number | null;
  costPerEffectiveUsd: number | null;
  reworkRate: number | null;
};

// Postgres numeric columns often arrive as strings through PostgREST.
// Treat missing, non-finite, or negative values as absent cost data rather than zero.
function normalizeCostUsd(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const parsed = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null;
  }
  return parsed;
}

type GroupAccumulator = {
  verifiedOutcomes: number;
  effectiveOutcomes: number;
  humanEditedCount: number;
  receiptsWithCost: number;
  effectiveOutcomesWithCost: number;
  totalCostUsd: number;
};

export function aggregateOutcomeCosts(
  rows: ReceiptCostRow[],
  keyOf: (row: ReceiptCostRow) => string,
): OutcomeCostSummary[] {
  const groups = new Map<string, GroupAccumulator>();

  for (const row of rows) {
    const key = keyOf(row);
    let acc = groups.get(key);
    if (!acc) {
      acc = {
        verifiedOutcomes: 0,
        effectiveOutcomes: 0,
        humanEditedCount: 0,
        receiptsWithCost: 0,
        effectiveOutcomesWithCost: 0,
        totalCostUsd: 0,
      };
      groups.set(key, acc);
    }

    // Match passport trust weights: clean approval = 1.0, human-edited approval = 0.5.
    const outcomeWeight = row.human_edited ? 0.5 : 1;
    acc.verifiedOutcomes += 1;
    acc.effectiveOutcomes += outcomeWeight;
    if (row.human_edited) {
      acc.humanEditedCount += 1;
    }

    const cost = normalizeCostUsd(row.cost_usd);
    if (cost !== null) {
      acc.receiptsWithCost += 1;
      acc.effectiveOutcomesWithCost += outcomeWeight;
      acc.totalCostUsd += cost;
    }
  }

  const summaries: OutcomeCostSummary[] = [];

  for (const [key, acc] of groups.entries()) {
    const hasCost = acc.receiptsWithCost > 0;
    const totalCostUsd = hasCost ? acc.totalCostUsd : null;
    const costPerAcceptedUsd = hasCost ? acc.totalCostUsd / acc.receiptsWithCost : null;
    // Keep numerator and denominator on the same subset of receipts that have recorded cost.
    const costPerEffectiveUsd =
      hasCost && acc.effectiveOutcomesWithCost > 0
        ? acc.totalCostUsd / acc.effectiveOutcomesWithCost
        : null;
    const reworkRate =
      acc.verifiedOutcomes > 0 ? acc.humanEditedCount / acc.verifiedOutcomes : null;

    summaries.push({
      key,
      verifiedOutcomes: acc.verifiedOutcomes,
      effectiveOutcomes: acc.effectiveOutcomes,
      receiptsWithCost: acc.receiptsWithCost,
      totalCostUsd,
      costPerAcceptedUsd,
      costPerEffectiveUsd,
      reworkRate,
    });
  }

  summaries.sort((a, b) => {
    if (a.costPerEffectiveUsd === null && b.costPerEffectiveUsd === null) {
      return a.key.localeCompare(b.key);
    }
    if (a.costPerEffectiveUsd === null) {
      return 1;
    }
    if (b.costPerEffectiveUsd === null) {
      return -1;
    }
    if (a.costPerEffectiveUsd !== b.costPerEffectiveUsd) {
      return a.costPerEffectiveUsd - b.costPerEffectiveUsd;
    }
    return a.key.localeCompare(b.key);
  });

  return summaries;
}

export function costPerOutcomeByAgent(rows: ReceiptCostRow[]): OutcomeCostSummary[] {
  return aggregateOutcomeCosts(rows, (row) => row.agent_id);
}

export function costPerOutcomeByActionType(rows: ReceiptCostRow[]): OutcomeCostSummary[] {
  return aggregateOutcomeCosts(rows, (row) => row.action_type);
}

export function costPerOutcomeByModel(rows: ReceiptCostRow[]): OutcomeCostSummary[] {
  return aggregateOutcomeCosts(rows, (row) => row.model ?? "unknown model");
}
