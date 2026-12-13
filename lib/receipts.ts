// Server-only module: never import this file from client components.
// It uses Node's built-in crypto module and reads process.env.RECEIPT_SIGNING_KEY.

import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { costForRun } from "./cost";

export interface WorkReceipt {
  id: string;
  workspace_id: string;
  agent_id: string;
  task_id: string | null;
  approval_id: string;
  action_type: string;
  model: string | null;
  provider: string | null;
  tokens_in: number | null;
  tokens_out: number | null;
  cost_usd: number | null;
  human_edited: boolean;
  human_edit_summary: Record<string, unknown> | null;
  approver_member_id: string;
  output_hash: string;
  previous_receipt_hash: string | null;
  receipt_hash: string;
  signature: string;
  created_at: string;
}

export interface ReceiptHashPayload {
  workspace_id: string;
  agent_id: string;
  task_id: string | null;
  approval_id: string;
  action_type: string;
  model: string | null;
  provider: string | null;
  tokens_in: number | null;
  tokens_out: number | null;
  cost_usd: number | null;
  human_edited: boolean;
  approver_member_id: string;
  output_hash: string;
  created_at: string;
}

export interface ReceiptVerificationChecks {
  output_hash: boolean;
  receipt_hash: boolean;
  chain_link: boolean;
  signature: boolean;
}

export interface ReceiptVerificationResult {
  ok: boolean;
  checks: ReceiptVerificationChecks;
}

export interface MintReceiptApprovalInput {
  id: string;
  workspace_id: string;
  agent_id: string;
  task_id: string | null;
  action_type: string;
  action_detail: unknown;
  decided_by_member_id?: string | null;
}

/**
 * Deterministic JSON serialization:
 * - Object keys are recursively sorted lexicographically.
 * - Object properties with undefined values are omitted (matching JSON.stringify).
 * - No whitespace.
 * - Array order is preserved (undefined array entries serialize as null).
 * - Numbers, booleans, and strings use JSON.stringify formatting.
 */
export function canonicalJson(value: unknown): string {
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
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    const entries = keys.map(
      (key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`
    );
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function sha256Hex(input: string): string {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex");
}

export function computeOutputHash(actionDetail: unknown): string {
  return sha256Hex(canonicalJson(actionDetail));
}

function normalizeNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

// Postgres returns timestamptz strings with "+00:00" and trimmed trailing
// fractional zeros. Normalizing via Date.toISOString() guarantees the exact
// same UTC ISO string used at creation time when recomputing hashes.
function normalizeIsoTimestamp(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString();
}

export function normalizeReceiptRow(raw: Record<string, unknown>): WorkReceipt {
  return {
    id: String(raw.id),
    workspace_id: String(raw.workspace_id),
    agent_id: String(raw.agent_id),
    task_id: raw.task_id == null ? null : String(raw.task_id),
    approval_id: String(raw.approval_id),
    action_type: String(raw.action_type),
    model: raw.model == null ? null : String(raw.model),
    provider: raw.provider == null ? null : String(raw.provider),
    tokens_in: normalizeNullableNumber(raw.tokens_in),
    tokens_out: normalizeNullableNumber(raw.tokens_out),
    cost_usd: normalizeNullableNumber(raw.cost_usd),
    human_edited: Boolean(raw.human_edited),
    human_edit_summary:
      raw.human_edit_summary && typeof raw.human_edit_summary === "object"
        ? (raw.human_edit_summary as Record<string, unknown>)
        : null,
    approver_member_id: String(raw.approver_member_id),
    output_hash: String(raw.output_hash),
    previous_receipt_hash:
      raw.previous_receipt_hash == null
        ? null
        : String(raw.previous_receipt_hash),
    receipt_hash: String(raw.receipt_hash),
    signature: String(raw.signature),
    created_at: normalizeIsoTimestamp(String(raw.created_at)),
  };
}

export function extractReceiptHashPayload(
  receipt: Pick<
    WorkReceipt,
    | "workspace_id"
    | "agent_id"
    | "task_id"
    | "approval_id"
    | "action_type"
    | "model"
    | "provider"
    | "tokens_in"
    | "tokens_out"
    | "cost_usd"
    | "human_edited"
    | "approver_member_id"
    | "output_hash"
    | "created_at"
  >
): ReceiptHashPayload {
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

export function computeReceiptHash(
  previousReceiptHash: string | null,
  payload: ReceiptHashPayload
): string {
  const normalized = extractReceiptHashPayload(payload);
  return sha256Hex((previousReceiptHash ?? "") + canonicalJson(normalized));
}

export function loadSigningKeyPairFromEnv(): {
  privateKey: crypto.KeyObject;
  publicKey: crypto.KeyObject;
} | null {
  const encoded = process.env.RECEIPT_SIGNING_KEY?.trim();
  if (!encoded) {
    console.error(
      "[receipts] RECEIPT_SIGNING_KEY is not set; skipping work receipt signing."
    );
    return null;
  }

  try {
    const der = Buffer.from(encoded, "base64");
    const privateKey = crypto.createPrivateKey({
      key: der,
      format: "der",
      type: "pkcs8",
    });
    const publicKey = crypto.createPublicKey(privateKey);
    return { privateKey, publicKey };
  } catch (err) {
    console.error("[receipts] Invalid RECEIPT_SIGNING_KEY:", err);
    return null;
  }
}

export function loadPublicKeyFromEnv(): crypto.KeyObject | null {
  const pair = loadSigningKeyPairFromEnv();
  return pair ? pair.publicKey : null;
}

export function signReceiptHash(
  receiptHash: string,
  privateKey: crypto.KeyObject
): string {
  const sig = crypto.sign(null, Buffer.from(receiptHash, "utf8"), privateKey);
  return sig.toString("base64");
}

export function verifyReceiptSignature(
  receiptHash: string,
  signatureBase64: string,
  publicKey: crypto.KeyObject
): boolean {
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

/**
 * Pure verification helper shared by the verify endpoint and tamper tests.
 */
export function verifyReceiptFields(args: {
  receipt: WorkReceipt;
  actionDetail: unknown;
  hasActionDetail: boolean;
  previousReceipt: WorkReceipt | null;
  publicKey: crypto.KeyObject | null;
}): ReceiptVerificationResult {
  const { receipt, actionDetail, hasActionDetail, previousReceipt, publicKey } =
    args;

  const outputHashValid =
    hasActionDetail && computeOutputHash(actionDetail) === receipt.output_hash;

  const recomputedReceiptHash = computeReceiptHash(
    receipt.previous_receipt_hash,
    extractReceiptHashPayload(receipt)
  );
  const receiptHashValid = recomputedReceiptHash === receipt.receipt_hash;

  // Verify the hash chain link against the previous receipt in the workspace.
  // Also recompute the previous receipt's hash so tampering an earlier receipt
  // breaks the link check on the next receipt.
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

  const checks: ReceiptVerificationChecks = {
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

/**
 * Best-effort receipt creation for an approved action.
 * Logs errors and returns null on failure; never throws or blocks approval.
 */
export async function mintReceiptForApproval(
  supabase: SupabaseClient,
  args: {
    approval: MintReceiptApprovalInput;
    approverMemberId?: string;
  }
): Promise<WorkReceipt | null> {
  try {
    const keyPair = loadSigningKeyPairFromEnv();
    if (!keyPair) {
      return null;
    }

    const { approval } = args;
    const approverMemberId =
      approval.decided_by_member_id ?? args.approverMemberId ?? null;
    if (!approverMemberId) {
      console.error(
        "[receipts] Missing approver_member_id for approval:",
        approval.id
      );
      return null;
    }

    // 1. Read agent provider and model.
    const { data: agentRow, error: agentError } = await supabase
      .from("agents")
      .select("provider, model")
      .eq("id", approval.agent_id)
      .eq("workspace_id", approval.workspace_id)
      .maybeSingle();

    if (agentError) {
      console.error("[receipts] Failed to load agent:", agentError);
    }

    const provider = agentRow?.provider ?? null;
    const model = agentRow?.model ?? null;

    // 2. Read usage and cost from the latest succeeded execution for the task.
    let tokensIn: number | null = null;
    let tokensOut: number | null = null;
    let costUsd: number | null = null;

    if (approval.task_id) {
      const { data: execRow, error: execError } = await supabase
        .from("task_executions")
        .select(
          "prompt_tokens, completion_tokens, cached_tokens, estimated_cost_usd, model"
        )
        .eq("workspace_id", approval.workspace_id)
        .eq("task_id", approval.task_id)
        .eq("status", "succeeded")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (execError) {
        console.error("[receipts] Failed to load task execution:", execError);
      } else if (execRow) {
        tokensIn = normalizeNullableNumber(execRow.prompt_tokens);
        tokensOut = normalizeNullableNumber(execRow.completion_tokens);
        const storedCost = normalizeNullableNumber(execRow.estimated_cost_usd);

        if (storedCost !== null) {
          costUsd = storedCost;
        } else if (tokensIn !== null || tokensOut !== null) {
          const computed = costForRun({
            provider: provider ?? "",
            model: model ?? (execRow.model as string | null) ?? "",
            promptTokens: tokensIn ?? 0,
            completionTokens: tokensOut ?? 0,
            cachedTokens: normalizeNullableNumber(execRow.cached_tokens) ?? 0,
          });
          costUsd = normalizeNullableNumber(computed);
        }
      }
    }

    // 3. Check audit_logs for human edits to the approval payload.
    const { data: editRow, error: editError } = await supabase
      .from("audit_logs")
      .select("summary")
      .eq("workspace_id", approval.workspace_id)
      .eq("action", "approval_payload_edited")
      .eq("target_id", approval.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (editError) {
      console.error("[receipts] Failed to load human edit audit log:", editError);
    }

    const humanEdited = Boolean(editRow);
    const humanEditSummary =
      editRow && editRow.summary && typeof editRow.summary === "object"
        ? (editRow.summary as Record<string, unknown>)
        : null;

    // 4. Hash the approved action_detail once.
    const outputHash = computeOutputHash(approval.action_detail);

    // 5. Append to the workspace hash chain; retry once on unique chain-head conflict.
    for (let attempt = 0; attempt < 2; attempt++) {
      const { data: headRow, error: headError } = await supabase
        .from("work_receipts")
        .select("receipt_hash")
        .eq("workspace_id", approval.workspace_id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (headError) {
        console.error("[receipts] Failed to read chain head:", headError);
        return null;
      }

      const previousReceiptHash =
        headRow?.receipt_hash != null ? String(headRow.receipt_hash) : null;
      const createdAt = new Date().toISOString();

      const payload: ReceiptHashPayload = {
        workspace_id: approval.workspace_id,
        agent_id: approval.agent_id,
        task_id: approval.task_id ?? null,
        approval_id: approval.id,
        action_type: approval.action_type,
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
      const signature = signReceiptHash(receiptHash, keyPair.privateKey);

      const { data: inserted, error: insertError } = await supabase
        .from("work_receipts")
        .insert({
          workspace_id: payload.workspace_id,
          agent_id: payload.agent_id,
          task_id: payload.task_id,
          approval_id: payload.approval_id,
          action_type: payload.action_type,
          model: payload.model,
          provider: payload.provider,
          tokens_in: payload.tokens_in,
          tokens_out: payload.tokens_out,
          cost_usd: payload.cost_usd,
          human_edited: payload.human_edited,
          human_edit_summary: humanEditSummary,
          approver_member_id: payload.approver_member_id,
          output_hash: payload.output_hash,
          previous_receipt_hash: previousReceiptHash,
          receipt_hash: receiptHash,
          signature,
          created_at: payload.created_at,
        })
        .select(
          "id, workspace_id, agent_id, task_id, approval_id, action_type, model, provider, tokens_in, tokens_out, cost_usd, human_edited, human_edit_summary, approver_member_id, output_hash, previous_receipt_hash, receipt_hash, signature, created_at"
        )
        .single();

      if (!insertError && inserted) {
        return normalizeReceiptRow(inserted as Record<string, unknown>);
      }

      const isConflict = insertError?.code === "23505";
      const isDuplicateApproval =
        insertError?.message?.includes("work_receipts_approval_id") ?? false;

      if (isConflict && !isDuplicateApproval && attempt === 0) {
        continue;
      }

      console.error("[receipts] Failed to insert work receipt:", insertError);
      return null;
    }

    return null;
  } catch (err) {
    console.error("[receipts] Unexpected error recording work receipt:", err);
    return null;
  }
}
