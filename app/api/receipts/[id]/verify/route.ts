import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  loadPublicKeyFromEnv,
  normalizeReceiptRow,
  verifyReceiptFields,
  type WorkReceipt,
} from "@/lib/receipts";

export const runtime = "nodejs";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const RECEIPT_COLUMNS =
  "id, workspace_id, agent_id, task_id, approval_id, action_type, model, provider, tokens_in, tokens_out, cost_usd, human_edited, human_edit_summary, approver_member_id, output_hash, previous_receipt_hash, receipt_hash, signature, created_at";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // RLS on work_receipts restricts visibility to workspace members only.
  const { data: receiptRow, error: receiptError } = await supabase
    .from("work_receipts")
    .select(RECEIPT_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  if (receiptError || !receiptRow) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const receipt = normalizeReceiptRow(receiptRow as Record<string, unknown>);

  // Load the original approved action_detail to recompute output_hash.
  const { data: approvalRow } = await supabase
    .from("approvals")
    .select("id, action_detail")
    .eq("id", receipt.approval_id)
    .eq("workspace_id", receipt.workspace_id)
    .maybeSingle();

  // Load the linked previous receipt in the same workspace.
  let previousReceipt: WorkReceipt | null = null;
  if (receipt.previous_receipt_hash !== null) {
    const { data: prevRow } = await supabase
      .from("work_receipts")
      .select(RECEIPT_COLUMNS)
      .eq("workspace_id", receipt.workspace_id)
      .eq("receipt_hash", receipt.previous_receipt_hash)
      .maybeSingle();

    if (prevRow) {
      previousReceipt = normalizeReceiptRow(prevRow as Record<string, unknown>);
    }
  } else {
    // If this receipt claims to be the first in the workspace, check whether
    // an earlier receipt exists; finding one will fail the chain_link check.
    const { data: earlierRow } = await supabase
      .from("work_receipts")
      .select(RECEIPT_COLUMNS)
      .eq("workspace_id", receipt.workspace_id)
      .neq("id", receipt.id)
      .lte("created_at", receipt.created_at)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (earlierRow) {
      previousReceipt = normalizeReceiptRow(
        earlierRow as Record<string, unknown>
      );
    }
  }

  const publicKey = loadPublicKeyFromEnv();

  const result = verifyReceiptFields({
    receipt,
    actionDetail: approvalRow ? approvalRow.action_detail : null,
    hasActionDetail: Boolean(approvalRow),
    previousReceipt,
    publicKey,
  });

  return NextResponse.json(result, { status: 200 });
}
