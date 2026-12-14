-- Migration 015: Governed organisational memory (Phase 4).
-- Every fact records provenance (who added it, source type, optional
-- agent/receipt/task, timestamp). Facts are never silently edited: a
-- correction inserts a new row pointing at the prior row via
-- supersedes_id and marks the prior row status = 'corrected'. Only
-- active facts with visibility = 'workspace' are eligible for agent
-- prompt injection; leaders-only facts never reach agents.
-- Additive and safe to re-run.

create table if not exists public.memory_facts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  fact text not null check (char_length(fact) between 1 and 2000),
  source_type text not null default 'human'
    check (source_type in ('human', 'agent', 'receipt', 'task')),
  source_agent_id uuid references public.agents(id) on delete set null,
  source_receipt_id uuid references public.work_receipts(id) on delete set null,
  source_task_id uuid references public.tasks(id) on delete set null,
  created_by_member_id uuid references public.workspace_members(id) on delete set null,
  visibility text not null default 'workspace'
    check (visibility in ('workspace', 'leaders')),
  status text not null default 'active'
    check (status in ('active', 'corrected', 'retired')),
  supersedes_id uuid references public.memory_facts(id) on delete set null,
  correction_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_memory_facts_workspace_status_created
  on public.memory_facts (workspace_id, status, created_at desc);
create index if not exists idx_memory_facts_supersedes_id
  on public.memory_facts (supersedes_id);

alter table public.memory_facts enable row level security;

drop policy if exists memory_facts_select on public.memory_facts;
create policy memory_facts_select
  on public.memory_facts
  for select
  to authenticated
  using (
    public.is_workspace_member(workspace_id)
    and (
      visibility = 'workspace'
      or public.is_workspace_leader(workspace_id)
    )
  );

drop policy if exists memory_facts_insert on public.memory_facts;
create policy memory_facts_insert
  on public.memory_facts
  for insert
  to authenticated
  with check (public.is_workspace_member(workspace_id));

drop policy if exists memory_facts_update on public.memory_facts;
create policy memory_facts_update
  on public.memory_facts
  for update
  to authenticated
  using (public.is_workspace_leader(workspace_id))
  with check (public.is_workspace_leader(workspace_id));

drop policy if exists memory_facts_delete on public.memory_facts;
create policy memory_facts_delete
  on public.memory_facts
  for delete
  to authenticated
  using (public.is_workspace_leader(workspace_id));
