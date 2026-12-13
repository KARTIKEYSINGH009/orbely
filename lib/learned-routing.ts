// Phase 2: routing learned from verification history. Pure functions,
// no database access. If the cheap model keeps failing human review
// in a workspace (low approval rate or high rework), routing starts
// with the strong model instead of paying for a cheap failure first.
// Leader pins still win: this only overrides the cheap tier, and only
// with enough reviewed outcomes to mean something.

export type ModelHistory = {
  model: string;
  approved: number;
  rejected: number;
  humanEdited: number;
};

export type LearnedRouteDecision = {
  useStrongFirst: boolean;
  reason: string;
};

export function buildModelHistory(args: {
  receipts: { model: string | null; human_edited: boolean }[];
  rejectedApprovals: { agent_id: string }[];
  agentModelById: Record<string, string | null>;
}): ModelHistory[] {
  const byModel = new Map<string, ModelHistory>();

  function getOrCreate(model: string): ModelHistory {
    let entry = byModel.get(model);
    if (!entry) {
      entry = { model, approved: 0, rejected: 0, humanEdited: 0 };
      byModel.set(model, entry);
    }
    return entry;
  }

  for (const receipt of args.receipts) {
    if (!receipt.model) {
      continue;
    }
    const entry = getOrCreate(receipt.model);
    entry.approved += 1;
    if (receipt.human_edited) {
      entry.humanEdited += 1;
    }
  }

  // Rejection attribution is an approximation: rejected approvals do not produce
  // a signed work_receipt naming the model that ran, so we attribute each rejection
  // to the agent's current configured model.
  for (const rejection of args.rejectedApprovals) {
    const model = args.agentModelById[rejection.agent_id];
    if (!model) {
      continue;
    }
    const entry = getOrCreate(model);
    entry.rejected += 1;
  }

  return Array.from(byModel.values());
}

export function decideLearnedTier(args: {
  cheapModel: string;
  history: ModelHistory[];
  minSamples?: number;
  approvalRateFloor?: number;
  reworkRateCeiling?: number;
}): LearnedRouteDecision {
  const minSamples = args.minSamples ?? 5;
  const approvalRateFloor = args.approvalRateFloor ?? 0.5;
  const reworkRateCeiling = args.reworkRateCeiling ?? 0.5;

  const entry = args.history.find((item) => item.model === args.cheapModel);
  const decided = entry ? entry.approved + entry.rejected : 0;

  if (!entry || decided < minSamples) {
    return {
      useStrongFirst: false,
      reason: `Only ${decided} reviewed outcome${decided === 1 ? "" : "s"} for ${args.cheapModel} (need ${minSamples}); keeping cheap-first routing.`,
    };
  }

  const approvalRate = entry.approved / decided;
  const reworkRate = entry.approved > 0 ? entry.humanEdited / entry.approved : 0;
  const approvalPct = Math.round(approvalRate * 100);
  const reworkPct = Math.round(reworkRate * 100);

  if (approvalRate < approvalRateFloor || reworkRate > reworkRateCeiling) {
    return {
      useStrongFirst: true,
      reason: `${args.cheapModel} has ${entry.approved} approved and ${entry.rejected} rejected (${approvalPct}% approval, ${reworkPct}% rework); starting with the strong model for this workspace.`,
    };
  }

  return {
    useStrongFirst: false,
    reason: `${args.cheapModel} has ${entry.approved} approved and ${entry.rejected} rejected (${approvalPct}% approval, ${reworkPct}% rework); keeping cheap-first routing.`,
  };
}
