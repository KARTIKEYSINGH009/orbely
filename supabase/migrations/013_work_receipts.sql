-- Migration 013: Add work_receipts table for verified work history.
-- Additive only and safe to re-run. Creates an append-only receipt log
-- with per-workspace hash chaining, concurrency guards, and RLS policies.

create table if not exists public.work_receipts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  agent_id uuid not null references public.agents(id),
  task_id uuid references public.tasks(id),
  approval_id uuid not null references public.approvals(id),
  action_type text not null,
  model text,
  provider text,
  tokens_in integer,
  tokens_out integer,
  cost_usd numeric,
  human_edited boolean not null default false,
  human_edit_summary jsonb,
  approver_member_id uuid not null references public.workspace_members(id),
  output_hash text not null,
  previous_receipt_hash text,
  receipt_hash text not null,
  signature text not null,
  created_at timestamptz not null default now()
);

-- Guard against concurrent forks in a workspace's hash chain.
create unique index if not exists work_receipts_workspace_prev_hash_idx
  on public.work_receipts (workspace_id, previous_receipt_hash)
  where previous_receipt_hash is not null;

-- Guard against concurrent first receipts in the same workspace.
create unique index if not exists work_receipts_workspace_first_idx
  on public.work_receipts (workspace_id)
  where previous_receipt_hash is null;

-- At most one receipt per approval.
create unique index if not exists work_receipts_approval_id_idx
  on public.work_receipts (approval_id);

-- Support chain head lookup and workspace history queries.
create index if not exists work_receipts_workspace_created_idx
  on public.work_receipts (workspace_id, created_at desc, id desc);

-- Support previous receipt lookup during verification.
create index if not exists work_receipts_workspace_receipt_hash_idx
  on public.work_receipts (workspace_id, receipt_hash);

alter table public.work_receipts enable row level security;

-- Workspace members can read verified work history for their workspace.
drop policy if exists "work_receipts_select_member" on public.work_receipts;
create policy "work_receipts_select_member"
  on public.work_receipts
  for select
  using (public.is_workspace_member(workspace_id));

-- Only workspace leaders can record new receipts.
-- No UPDATE or DELETE policies: receipts are append-only.
drop policy if exists "work_receipts_insert_leader" on public.work_receipts;
create policy "work_receipts_insert_leader"
  on public.work_receipts
  for insert
  with check (public.is_workspace_leader(workspace_id));
