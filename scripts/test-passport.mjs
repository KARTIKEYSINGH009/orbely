import crypto from "node:crypto";

// Pure functions are replicated here so this script runs with plain `node`
// without a TypeScript compiler, Next.js bundler, database, or env vars,
// matching the pattern in scripts/test-receipts.mjs.

function sortKeysDeep(value) {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (value !== null && typeof value === "object") {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = sortKeysDeep(value[key]);
    }
    return sorted;
  }
  return value;
}

function canonicalJson(value) {
  return JSON.stringify(sortKeysDeep(value));
}

function computePassportScores({
  receipts,
  approvedApprovals,
  rejectedApprovals,
  approvalRequests,
  assignedTasks,
  agentMemberId,
}) {
  const verifiedOutcomes = receipts.length;
  const decidedApprovals = approvedApprovals + rejectedApprovals;
  const approvalRate =
    decidedApprovals > 0 ? approvedApprovals / decidedApprovals : null;

  let humanEditedCount = 0;
  let independentApprovals = 0;
  let selfApprovals = 0;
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

    let weight = 1.0;
    if (receipt.human_edited) {
      weight *= 0.5;
    }
    if (isSelfApproved) {
      weight *= 0.5;
    }
    weightSum += weight;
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
    trustScore,
  };
}

function buildPassportExport({ workspaceId, agent, scores, receipts, keyPair }) {
  const exportedAt = new Date().toISOString();

  if (!keyPair) {
    return {
      kind: "orbely-verified-work-passport",
      version: 1,
      exported_at: exportedAt,
      workspace_id: workspaceId,
      agent,
      scores,
      receipts,
      public_key_spki_base64: null,
      signed: false,
      export_signature: null,
    };
  }

  const publicKeySpkiBase64 = keyPair.publicKey
    .export({ type: "spki", format: "der" })
    .toString("base64");

  const unsignedPayload = {
    kind: "orbely-verified-work-passport",
    version: 1,
    exported_at: exportedAt,
    workspace_id: workspaceId,
    agent,
    scores,
    receipts,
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

function verifyPassportExport(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, reason: "Export must be a JSON object." };
  }
  if (payload.kind !== "orbely-verified-work-passport") {
    return { ok: false, reason: "File is not an Orbely verified work passport." };
  }
  if (payload.version !== 1) {
    return { ok: false, reason: "Unsupported passport format version." };
  }
  if (payload.signed !== true) {
    return { ok: false, reason: "This export is unsigned and cannot be verified." };
  }
  if (
    typeof payload.public_key_spki_base64 !== "string" ||
    payload.public_key_spki_base64.length === 0
  ) {
    return { ok: false, reason: "Export is missing the embedded public verification key." };
  }
  if (
    typeof payload.export_signature !== "string" ||
    payload.export_signature.length === 0
  ) {
    return { ok: false, reason: "Export is missing its signature." };
  }

  const { export_signature: exportSignature, ...unsignedPayload } = payload;

  let publicKey;
  try {
    publicKey = crypto.createPublicKey({
      key: Buffer.from(payload.public_key_spki_base64, "base64"),
      format: "der",
      type: "spki",
    });
  } catch {
    return { ok: false, reason: "Embedded public verification key could not be read." };
  }

  const payloadBytes = Buffer.from(canonicalJson(unsignedPayload), "utf8");
  const signatureBytes = Buffer.from(exportSignature, "base64");
  const isValid = crypto.verify(null, payloadBytes, publicKey, signatureBytes);

  if (!isValid) {
    return {
      ok: false,
      reason: "Signature check failed. The file may have been changed after export.",
    };
  }

  return {
    ok: true,
    reason: "Signature is valid. The passport has not been altered since export.",
  };
}

let failures = 0;
function check(name, condition, detail = "") {
  if (condition) {
    console.log(`PASS: ${name}`);
  } else {
    failures += 1;
    console.error(`FAIL: ${name}${detail ? ` (${detail})` : ""}`);
  }
}

const keyPair = crypto.generateKeyPairSync("ed25519");
const ownerMemberId = "member-owner-1";
const independentMemberId = "member-leader-2";

const receipts = [
  {
    id: "rcpt-1",
    workspace_id: "ws-1",
    agent_id: "agent-1",
    task_id: "task-1",
    approval_id: "appr-1",
    action_type: "send_report",
    model: "claude-3-7-sonnet",
    provider: "anthropic",
    tokens_in: 1200,
    tokens_out: 450,
    cost_usd: 0.04,
    human_edited: false,
    human_edit_summary: null,
    approver_member_id: independentMemberId,
    output_hash: "hash-1",
    previous_receipt_hash: null,
    receipt_hash: "rhash-1",
    signature: "sig-1",
    created_at: "2026-01-01T10:00:00.000Z",
  },
  {
    id: "rcpt-2",
    workspace_id: "ws-1",
    agent_id: "agent-1",
    task_id: "task-2",
    approval_id: "appr-2",
    action_type: "draft_email",
    model: "claude-3-7-sonnet",
    provider: "anthropic",
    tokens_in: 900,
    tokens_out: 300,
    cost_usd: 0.03,
    human_edited: true,
    human_edit_summary: { reason: "Tightened opening paragraph" },
    approver_member_id: independentMemberId,
    output_hash: "hash-2",
    previous_receipt_hash: "rhash-1",
    receipt_hash: "rhash-2",
    signature: "sig-2",
    created_at: "2026-01-02T10:00:00.000Z",
  },
  {
    id: "rcpt-3",
    workspace_id: "ws-1",
    agent_id: "agent-1",
    task_id: "task-3",
    approval_id: "appr-3",
    action_type: "update_crm",
    model: "claude-3-7-sonnet",
    provider: "anthropic",
    tokens_in: 800,
    tokens_out: 200,
    cost_usd: 0.02,
    human_edited: false,
    human_edit_summary: null,
    approver_member_id: ownerMemberId,
    output_hash: "hash-3",
    previous_receipt_hash: "rhash-2",
    receipt_hash: "rhash-3",
    signature: "sig-3",
    created_at: "2026-01-03T10:00:00.000Z",
  },
];

const scores = computePassportScores({
  receipts,
  approvedApprovals: 3,
  rejectedApprovals: 1,
  approvalRequests: 4,
  assignedTasks: 5,
  agentMemberId: ownerMemberId,
});

// Hand-computed weights:
// rcpt-1 (clean, independent): 1.0
// rcpt-2 (human-edited, independent): 0.5
// rcpt-3 (clean, self-approved): 0.5
// Total = 2.0 / 3 => round(66.666...) = 67
check(
  "Trust score matches hand-computed value (67)",
  scores.trustScore === 67,
  `got ${scores.trustScore}`,
);

const exported = buildPassportExport({
  workspaceId: "ws-1",
  agent: {
    id: "agent-1",
    name: "Avery",
    role: "Operations Analyst",
    provider: "anthropic",
    model: "claude-3-7-sonnet",
  },
  scores,
  receipts,
  keyPair,
});

const validResult = verifyPassportExport(exported);
check(
  "Untampered passport export passes verification",
  validResult.ok === true,
  validResult.reason,
);

const tamperedScore = structuredClone(exported);
tamperedScore.scores.trustScore = 99;
const tamperedScoreResult = verifyPassportExport(tamperedScore);
check(
  "Tampering a score fails verification",
  tamperedScoreResult.ok === false,
  tamperedScoreResult.reason,
);

const tamperedCost = structuredClone(exported);
tamperedCost.receipts[0].cost_usd = 0.001;
const tamperedCostResult = verifyPassportExport(tamperedCost);
check(
  "Tampering one receipt cost_usd fails verification",
  tamperedCostResult.ok === false,
  tamperedCostResult.reason,
);

const missingSignature = structuredClone(exported);
missingSignature.export_signature = null;
const missingSignatureResult = verifyPassportExport(missingSignature);
check(
  "Removing the signature fails verification",
  missingSignatureResult.ok === false,
  missingSignatureResult.reason,
);

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}

console.log("\nAll passport checks passed.");
