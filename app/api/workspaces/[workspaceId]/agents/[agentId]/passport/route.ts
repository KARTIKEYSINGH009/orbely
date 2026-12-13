import { NextResponse } from "next/server";
import { buildPassportExport, computePassportScores } from "@/lib/passport";
import { normalizeReceiptRow } from "@/lib/receipts";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

interface AgentRow {
  id: string;
  name: string;
  role: string | null;
  provider: string | null;
  model: string | null;
  member_id: string;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ workspaceId: string; agentId: string }> },
) {
  const { workspaceId, agentId } = await context.params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { data: agentData } = await supabase
    .from("agents")
    .select("id, name, role, provider, model, member_id")
    .eq("id", agentId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();

  const agent = agentData as AgentRow | null;
  if (!agent) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const [
    receiptsRes,
    approvedRes,
    rejectedRes,
    totalApprovalsRes,
    tasksRes,
  ] = await Promise.all([
    supabase
      .from("work_receipts")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("agent_id", agentId)
      .order("created_at", { ascending: true }),
    supabase
      .from("approvals")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .eq("agent_id", agentId)
      .eq("status", "approved"),
    supabase
      .from("approvals")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .eq("agent_id", agentId)
      .eq("status", "rejected"),
    supabase
      .from("approvals")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .eq("agent_id", agentId),
    supabase
      .from("tasks")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .eq("assigned_agent_id", agentId),
  ]);

  const receipts = ((receiptsRes.data ?? []) as Record<string, unknown>[]).map(
    normalizeReceiptRow,
  );
  const approvedApprovals = approvedRes.count ?? 0;
  const rejectedApprovals = rejectedRes.count ?? 0;
  const approvalRequests = totalApprovalsRes.count ?? 0;
  const assignedTasks = tasksRes.count ?? 0;

  const scores = computePassportScores({
    receipts,
    approvedApprovals,
    rejectedApprovals,
    approvalRequests,
    assignedTasks,
    agentMemberId: agent.member_id,
  });

  const passportExport = buildPassportExport({
    workspaceId,
    agent: {
      id: agent.id,
      name: agent.name,
      role: agent.role,
      provider: agent.provider,
      model: agent.model,
    },
    scores,
    receipts,
  });

  return new NextResponse(JSON.stringify(passportExport, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="passport-${agent.id}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
