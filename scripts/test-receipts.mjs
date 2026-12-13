// Standalone tamper test for verified work history receipts.
// Run with: node scripts/test-receipts.mjs
//
// Note: The pure hashing, signing, and verification functions below are
// replicated from lib/receipts.ts so this script runs with plain Node
// without TypeScript compilation, env vars, or a database connection.

import crypto from "crypto";

function canonicalJson(value) {
  if (value === null || value === undefined) {
    return "null";
  }
  if (typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    return JSON.stringify(value);
  }
  if (value instanceof Date) {
    return JSON.stringify(value.toISOString());
  }
  if (Array.isArray(value)) {
    const items = value.map((item) =>
      item === undefined ? "null" : canonicalJson(item)
    );
    return `[${items.join(",")}]`;
  }
  if (typeof value === "object") {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort();
    const entries = keys.map(
      (key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`
    );
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function sha256Hex(input) {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex");
}

function computeOutputHash(actionDetail) {
  return sha256Hex(canonicalJson(actionDetail));
}

function normalizeNullableNumber(value) {
  if (value === null || value === undefined) return null;
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

function normalizeIsoTimestamp(value) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString();
}

function extractReceiptHashPayload(receipt) {
  return {
    workspace_id: receipt.workspace_id,
    agent_id: receipt.agent_id,
    task_id: receipt.task_id ?? null,
    approval_id: receipt.approval_id,
    action_type: receipt.action_type,
    model: receipt.model ?? null,
    provider: receipt.provider ?? null,
    tokens_in: normalizeNullableNumber(receipt.tokens_in),
    tokens_out: normalizeNullableNumber(receipt.tokens_out),
    cost_usd: normalizeNullableNumber(receipt.cost_usd),
    human_edited: Boolean(receipt.human_edited),
    approver_member_id: receipt.approver_member_id,
    output_hash: receipt.output_hash,
    created_at: normalizeIsoTimestamp(receipt.created_at),
  };
}

function computeReceiptHash(previousReceiptHash, payload) {
  const normalized = extractReceiptHashPayload(payload);
  return sha256Hex((previousReceiptHash ?? "") + canonicalJson(normalized));
}

function signReceiptHash(receiptHash, privateKey) {
  return crypto
    .sign(null, Buffer.from(receiptHash, "utf8"), privateKey)
    .toString("base64");
}

function verifyReceiptSignature(receiptHash, signatureBase64, publicKey) {
  if (!signatureBase64) return false;
  try {
    return crypto.verify(
      null,
      Buffer.from(receiptHash, "utf8"),
      publicKey,
      Buffer.from(signatureBase64, "base64")
    );
  } catch {
    return false;
  }
}

function verifyReceiptFields({
  receipt,
  actionDetail,
  hasActionDetail,
  previousReceipt,
  publicKey,
}) {
  const outputHashValid =
    hasActionDetail && computeOutputHash(actionDetail) === receipt.output_hash;

  const recomputedReceiptHash = computeReceiptHash(
    receipt.previous_receipt_hash,
    extractReceiptHashPayload(receipt)
  );
  const receiptHashValid = recomputedReceiptHash === receipt.receipt_hash;

  let chainLinkValid = false;
  if (receipt.previous_receipt_hash === null) {
    chainLinkValid = previousReceipt === null;
  } else if (previousReceipt !== null && previousReceipt.id !== receipt.id) {
    const recomputedPrevHash = computeReceiptHash(
      previousReceipt.previous_receipt_hash,
      extractReceiptHashPayload(previousReceipt)
    );
    chainLinkValid =
      previousReceipt.receipt_hash === receipt.previous_receipt_hash &&
      recomputedPrevHash === receipt.previous_receipt_hash;
  }

  const signatureValid =
    publicKey !== null &&
    verifyReceiptSignature(receipt.receipt_hash, receipt.signature, publicKey);

  const checks = {
    output_hash: outputHashValid,
    receipt_hash: receiptHashValid,
    chain_link: chainLinkValid,
    signature: signatureValid,
  };

  return {
    ok:
      checks.output_hash &&
      checks.receipt_hash &&
      checks.chain_link &&
      checks.signature,
    checks,
  };
}

let failures = 0;

function assertCheck(name, condition, detail = "") {
  if (condition) {
    console.log(`PASS: ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL: ${name}${detail ? ` (${detail})` : ""}`);
  }
}

function buildReceipt({
  id,
  workspaceId,
  agentId,
  taskId,
  approvalId,
  actionType,
  actionDetail,
  model,
  provider,
  tokensIn,
  tokensOut,
  costUsd,
  humanEdited,
  humanEditSummary,
  approverMemberId,
  previousReceiptHash,
  createdAt,
  privateKey,
}) {
  const outputHash = computeOutputHash(actionDetail);
  const payload = {
    workspace_id: workspaceId,
    agent_id: agentId,
    task_id: taskId,
    approval_id: approvalId,
    action_type: actionType,
    model,
    provider,
    tokens_in: tokensIn,
    tokens_out: tokensOut,
    cost_usd: costUsd,
    human_edited: humanEdited,
    approver_member_id: approverMemberId,
    output_hash: outputHash,
    created_at: createdAt,
  };
  const receiptHash = computeReceiptHash(previousReceiptHash, payload);
  const signature = signReceiptHash(receiptHash, privateKey);

  return {
    id,
    ...payload,
    human_edit_summary: humanEditSummary,
    previous_receipt_hash: previousReceiptHash,
    receipt_hash: receiptHash,
    signature,
  };
}

// Generate a throwaway Ed25519 keypair and round-trip through base64 PKCS8 DER
// to match the production RECEIPT_SIGNING_KEY format.
const generated = crypto.generateKeyPairSync("ed25519");
const pkcs8Base64 = generated.privateKey
  .export({ type: "pkcs8", format: "der" })
  .toString("base64");
const privateKey = crypto.createPrivateKey({
  key: Buffer.from(pkcs8Base64, "base64"),
  format: "der",
  type: "pkcs8",
});
const publicKey = crypto.createPublicKey(privateKey);

const workspaceId = "11111111-1111-4111-8111-111111111111";
const agentId = "22222222-2222-4222-8222-222222222222";
const approverMemberId = "33333333-3333-4333-8333-333333333333";

const actionDetail1 = {
  subject: "Weekly summary",
  recipients: ["ops@orbely.example", "finance@orbely.example"],
  metadata: { priority: 2, draft: false },
};

const actionDetail2 = {
  amount_usd: 42.5,
  vendor: "Cloud Host",
  tags: ["infra", "monthly"],
};

const receipt1 = buildReceipt({
  id: "44444444-4444-4444-8444-444444444441",
  workspaceId,
  agentId,
  taskId: "55555555-5555-4555-8555-555555555551",
  approvalId: "66666666-6666-4666-8666-666666666661",
  actionType: "send_message",
  actionDetail: actionDetail1,
  model: "claude-sonnet-4-5",
  provider: "anthropic",
  tokensIn: 1200,
  tokensOut: 450,
  costUsd: 0.01035,
  humanEdited: false,
  humanEditSummary: null,
  approverMemberId,
  previousReceiptHash: null,
  createdAt: "2026-01-15T10:00:00.000Z",
  privateKey,
});

const receipt2 = buildReceipt({
  id: "44444444-4444-4444-8444-444444444442",
  workspaceId,
  agentId,
  taskId: "55555555-5555-4555-8555-555555555552",
  approvalId: "66666666-6666-4666-8666-666666666662",
  actionType: "spend",
  actionDetail: actionDetail2,
  model: "claude-sonnet-4-5",
  provider: "anthropic",
  tokensIn: 900,
  tokensOut: 300,
  costUsd: 0.0072,
  humanEdited: true,
  humanEditSummary: { human_edited: true, fields: ["amount_usd"] },
  approverMemberId,
  previousReceiptHash: receipt1.receipt_hash,
  createdAt: "2026-01-15T10:05:00.000Z",
  privateKey,
});

// 1. Both valid chained receipts should pass all checks.
const res1 = verifyReceiptFields({
  receipt: receipt1,
  actionDetail: actionDetail1,
  hasActionDetail: true,
  previousReceipt: null,
  publicKey,
});
assertCheck(
  "Receipt 1 passes all checks",
  res1.ok &&
    res1.checks.output_hash &&
    res1.checks.receipt_hash &&
    res1.checks.chain_link &&
    res1.checks.signature,
  JSON.stringify(res1)
);

const res2 = verifyReceiptFields({
  receipt: receipt2,
  actionDetail: actionDetail2,
  hasActionDetail: true,
  previousReceipt: receipt1,
  publicKey,
});
assertCheck(
  "Receipt 2 passes all checks when linked to Receipt 1",
  res2.ok &&
    res2.checks.output_hash &&
    res2.checks.receipt_hash &&
    res2.checks.chain_link &&
    res2.checks.signature,
  JSON.stringify(res2)
);

// 2. Canonical JSON should treat reordered object keys as identical.
const reorderedDetail1 = {
  metadata: { draft: false, priority: 2 },
  recipients: ["ops@orbely.example", "finance@orbely.example"],
  subject: "Weekly summary",
};
const res1Reordered = verifyReceiptFields({
  receipt: receipt1,
  actionDetail: reorderedDetail1,
  hasActionDetail: true,
  previousReceipt: null,
  publicKey,
});
assertCheck(
  "Receipt 1 still passes when action_detail object keys are reordered",
  res1Reordered.ok,
  JSON.stringify(res1Reordered)
);

// 3. Tampering cost_usd on Receipt 2 should fail receipt_hash and overall ok.
const tamperedReceipt2 = { ...receipt2, cost_usd: 999.99 };
const resTamperedCost = verifyReceiptFields({
  receipt: tamperedReceipt2,
  actionDetail: actionDetail2,
  hasActionDetail: true,
  previousReceipt: receipt1,
  publicKey,
});
assertCheck(
  "Tampering cost_usd on Receipt 2 fails verification",
  !resTamperedCost.ok && !resTamperedCost.checks.receipt_hash,
  JSON.stringify(resTamperedCost)
);

// 4. Tampering output_hash on Receipt 1 should fail Receipt 1 and break Receipt 2's chain link.
const tamperedReceipt1 = {
  ...receipt1,
  output_hash: sha256Hex("tampered-output"),
};
const resTampered1Self = verifyReceiptFields({
  receipt: tamperedReceipt1,
  actionDetail: actionDetail1,
  hasActionDetail: true,
  previousReceipt: null,
  publicKey,
});
assertCheck(
  "Tampering output_hash on Receipt 1 fails Receipt 1 verification",
  !resTampered1Self.ok &&
    !resTampered1Self.checks.output_hash &&
    !resTampered1Self.checks.receipt_hash,
  JSON.stringify(resTampered1Self)
);

const resTamperedChain = verifyReceiptFields({
  receipt: receipt2,
  actionDetail: actionDetail2,
  hasActionDetail: true,
  previousReceipt: tamperedReceipt1,
  publicKey,
});
assertCheck(
  "Tampering output_hash on Receipt 1 fails Receipt 2 chain_link check",
  !resTamperedChain.ok && !resTamperedChain.checks.chain_link,
  JSON.stringify(resTamperedChain)
);

// 5. Tampering signature on Receipt 2 should fail signature check.
const tamperedSigReceipt2 = {
  ...receipt2,
  signature: Buffer.alloc(64, 0).toString("base64"),
};
const resTamperedSig = verifyReceiptFields({
  receipt: tamperedSigReceipt2,
  actionDetail: actionDetail2,
  hasActionDetail: true,
  previousReceipt: receipt1,
  publicKey,
});
assertCheck(
  "Tampering signature on Receipt 2 fails signature check",
  !resTamperedSig.ok && !resTamperedSig.checks.signature,
  JSON.stringify(resTamperedSig)
);

if (failures > 0) {
  console.error(`\n${failures} test(s) failed.`);
  process.exit(1);
}

console.log("\nAll verified work history tamper checks passed.");
