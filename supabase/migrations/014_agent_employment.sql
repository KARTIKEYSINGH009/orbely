-- Migration 014: Agent employment cycles and earned autonomy (Phase 3).
-- Additive and safe to re-run. Existing RLS policies on agents and
-- approvals already scope row access by workspace membership, so no
-- RLS changes are needed for the new columns.
--
-- Policy (enforced in lib/employment.ts, not here): autonomy level 0
-- gates everything, level 1 auto-approves low-risk actions, level 2
-- also external_call and publish; spend is never auto-approved. Only
-- employment_status 'active' agents can auto-approve.

alter table agents
  add column if not exists autonomy_level int not null default 0,
  add column if not exists autonomy_daily_cap_inr numeric not null default 100,
  add column if not exists autonomy_granted_by_member_id uuid references workspace_members(id) on delete set null,
  add column if not exists employment_status text not null default 'active',
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by_member_id uuid references workspace_members(id) on delete set null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'agents_autonomy_level_check'
      and conrelid = 'agents'::regclass
  ) then
    alter table agents
      add constraint agents_autonomy_level_check
      check (autonomy_level in (0, 1, 2));
  end if;
end $$;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'agents_employment_status_check'
      and conrelid = 'agents'::regclass
  ) then
    alter table agents
      add constraint agents_employment_status_check
      check (employment_status in ('active', 'coaching', 'pip', 'fired'));
  end if;
end $$;

alter table approvals
  add column if not exists auto_approved boolean not null default false;

-- Supports summing today's auto-approved receipt costs per agent for
-- the daily rupee cap check before an auto-approval.
create index if not exists approvals_agent_auto_approved_decided_idx
  on approvals (workspace_id, agent_id, auto_approved, decided_at);
