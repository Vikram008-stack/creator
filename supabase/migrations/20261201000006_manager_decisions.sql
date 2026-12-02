-- Every manager answer on an escalation, recorded separately: by email from the manager address in
-- the roster, or on the dashboard. Unreadable answers and replies from the wrong address are kept too.
create table if not exists manager_decisions (
  id uuid primary key default gen_random_uuid(),
  escalation_id uuid references escalations(id) on delete cascade,
  invitation_id uuid references invitations(id) on delete cascade,
  message_id uuid references email_messages(id) on delete set null,
  manager_email text,
  from_email text not null,
  via text not null check (via in ('EMAIL', 'DASHBOARD')),
  reply_text text,
  parsed text not null,
  accepted boolean not null,
  outcome text not null,
  detail text,
  escalation_raised_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists manager_decisions_inv on manager_decisions (invitation_id, created_at desc);
create index if not exists manager_decisions_created on manager_decisions (created_at desc);

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'auth') then
    execute 'alter table manager_decisions enable row level security';
  end if;
end $$;
