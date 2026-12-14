// Server-only module: never import this file from client components.
// It uses Node's built-in crypto module via lib/receipts signing keys.

import crypto from "node:crypto";
import {
  type WorkReceipt,
  canonicalJson,
  loadSigningKeyPairFromEnv,
} from "@/lib/receipts";
import { receiptWeight } from "@/lib/employment";

export interface PassportScores {
  verifiedOutcomes: number;
  approvalRate: number | null;
  reworkRate: number | null;
  cleanFirstPassRate: number | null;
  totalCostUsd: number | null;
  costPerVerifiedOutcomeUsd: number | null;
  escalationRate: number | null;
  independentApprovals: number;
  selfApprovals: number;
  autoApprovals: number;
  trustScore: number | null;
}

export interface ComputePassportScoresArgs {
  receipts: WorkReceipt[];
  approvedApprovals: number;
  rejectedApprovals: number;
  approvalRequests: number;
  assignedTasks: number;
  agentMemberId: string;
  // Phase 3: approvals granted by autonomy policy instead of a human
  // click. Their receipts count half in the trust score, same as
  // self-approval. Absent or empty keeps Phase 1 behaviour exactly.
  autoApprovedApprovalIds?: ReadonlySet<string>;
}

export interface PassportAgentSummary {
  id: string;
  name: string;
  role: string | null;
  provider: string | null;
  model: string | null;
}

export interface PassportExportPayload {
  kind: "orbely-verified-work-passport";
  version: 1;
  exported_at: string;
  workspace_id: string;
  agent: PassportAgentSummary;
  scores: PassportScores;
  receipts: WorkReceipt[];
  public_key_spki_base64: string | null;
  signed: boolean;
  export_signature: string | null;
}

export interface BuildPassportExportArgs {
  workspaceId: string;
  agent: PassportAgentSummary;
  scores: PassportScores;
  receipts: WorkReceipt[];
  exportedAt?: string;
}

export interface VerifyPassportExportResult {
  ok: boolean;
  reason: string;
}

export function computePassportScores(
  args: ComputePassportScoresArgs,
): PassportScores {
  const {
    receipts,
    approvedApprovals,
    rejectedApprovals,
    approvalRequests,
    assignedTasks,
    agentMemberId,
  } = args;

  const verifiedOutcomes = receipts.length;
  const decidedApprovals = approvedApprovals + rejectedApprovals;
  const approvalRate =
    decidedApprovals > 0 ? approvedApprovals / decidedApprovals : null;

  let humanEditedCount = 0;
  let independentApprovals = 0;
  let selfApprovals = 0;
  let autoApprovals = 0;
  let costSum = 0;
  let receiptsWithCost = 0;
  let weightSum = 0;

  for (const receipt of receipts) {
    const isSelfApproved = receipt.approver_member_id === agentMemberId;
    if (isSelfApproved) {
      selfApprovals += 1;
    } else {
      independentApprovals += 1;
    }

    if (receipt.human_edited) {
      humanEditedCount += 1;
    }

    if (receipt.cost_usd !== null && Number.isFinite(receipt.cost_usd)) {
      costSum += receipt.cost_usd;
      receiptsWithCost += 1;
    }

    const isAutoApproved = Boolean(
      receipt.approval_id &&
        args.autoApprovedApprovalIds?.has(receipt.approval_id)
    );
    if (isAutoApproved) {
      autoApprovals += 1;
    }
    weightSum += receiptWeight({
      humanEdited: Boolean(receipt.human_edited),
      selfApproved: isSelfApproved,
      autoApproved: isAutoApproved,
    });
  }

  const reworkRate =
    verifiedOutcomes > 0 ? humanEditedCount / verifiedOutcomes : null;
  const cleanFirstPassRate = reworkRate !== null ? 1 - reworkRate : null;

  const totalCostUsd = receiptsWithCost > 0 ? costSum : null;
  const costPerVerifiedOutcomeUsd =
    receiptsWithCost > 0 ? costSum / receiptsWithCost : null;

  const escalationRate =
    assignedTasks > 0 ? approvalRequests / assignedTasks : null;

  const trustScore =
    verifiedOutcomes > 0
      ? Math.round((100 * weightSum) / verifiedOutcomes)
      : null;

  return {
    verifiedOutcomes,
    approvalRate,
    reworkRate,
    cleanFirstPassRate,
    totalCostUsd,
    costPerVerifiedOutcomeUsd,
    escalationRate,
    independentApprovals,
    selfApprovals,
    autoApprovals,
    trustScore,
  };
}

export function buildPassportExport(
  args: BuildPassportExportArgs,
): PassportExportPayload {
  const keyPair = loadSigningKeyPairFromEnv();
  const exportedAt = args.exportedAt ?? new Date().toISOString();

  if (!keyPair) {
    return {
      kind: "orbely-verified-work-passport",
      version: 1,
      exported_at: exportedAt,
      workspace_id: args.workspaceId,
      agent: {
        id: args.agent.id,
        name: args.agent.name,
        role: args.agent.role,
        provider: args.agent.provider,
        model: args.agent.model,
      },
      scores: args.scores,
      receipts: args.receipts,
      public_key_spki_base64: null,
      signed: false,
      export_signature: null,
    };
  }

  const publicKeySpkiBase64 = keyPair.publicKey
    .export({ type: "spki", format: "der" })
    .toString("base64");

  const unsignedPayload = {
    kind: "orbely-verified-work-passport" as const,
    version: 1 as const,
    exported_at: exportedAt,
    workspace_id: args.workspaceId,
    agent: {
      id: args.agent.id,
      name: args.agent.name,
      role: args.agent.role,
      provider: args.agent.provider,
      model: args.agent.model,
    },
    scores: args.scores,
    receipts: args.receipts,
    public_key_spki_base64: publicKeySpkiBase64,
    signed: true,
  };

  const payloadBytes = Buffer.from(canonicalJson(unsignedPayload), "utf8");
  const exportSignature = crypto
    .sign(null, payloadBytes, keyPair.privateKey)
    .toString("base64");

  return {
    ...unsignedPayload,
    export_signature: exportSignature,
  };
}

export function verifyPassportExport(
  payload: unknown,
): VerifyPassportExportResult {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, reason: "Export must be a JSON object." };
  }

  const record = payload as Record<string, unknown>;

  if (record.kind !== "orbely-verified-work-passport") {
    return {
      ok: false,
      reason: "File is not an Orbely verified work passport.",
    };
  }

  if (record.version !== 1) {
    return {
      ok: false,
      reason: "Unsupported passport format version.",
    };
  }

  if (record.signed !== true) {
    return {
      ok: false,
      reason: "This export is unsigned and cannot be verified.",
    };
  }

  if (
    typeof record.public_key_spki_base64 !== "string" ||
    record.public_key_spki_base64.length === 0
  ) {
    return {
      ok: false,
      reason: "Export is missing the embedded public verification key.",
    };
  }

  if (
    typeof record.export_signature !== "string" ||
    record.export_signature.length === 0
  ) {
    return {
      ok: false,
      reason: "Export is missing its signature.",
    };
  }

  const { export_signature: exportSignature, ...unsignedPayload } = record;

  let publicKey: crypto.KeyObject;
  try {
    publicKey = crypto.createPublicKey({
      key: Buffer.from(record.public_key_spki_base64, "base64"),
      format: "der",
      type: "spki",
    });
  } catch {
    return {
      ok: false,
      reason: "Embedded public verification key could not be read.",
    };
  }

  let signatureBytes: Buffer;
  try {
    signatureBytes = Buffer.from(exportSignature as string, "base64");
  } catch {
    return {
      ok: false,
      reason: "Export signature could not be decoded.",
    };
  }

  const payloadBytes = Buffer.from(canonicalJson(unsignedPayload), "utf8");
  const isValid = crypto.verify(null, payloadBytes, publicKey, signatureBytes);

  if (!isValid) {
    return {
      ok: false,
      reason:
        "Signature check failed. The file may have been changed after export.",
    };
  }

  return {
    ok: true,
    reason:
      "Signature is valid. The passport has not been altered since export.",
  };
}
