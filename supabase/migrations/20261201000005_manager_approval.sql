-- Manager approval gate: when on, every creator-reply decision is held (nothing is sent to the
-- creator) until the manager approves it by email or on the dashboard.
alter table app_settings add column if not exists approval_required boolean not null default false;

create table if not exists approval_batches (
  id uuid primary key default gen_random_uuid(),
  manager_email text not null,
  token text not null unique,
  item_count int not null default 0,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists pending_decisions (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references invitations(id) on delete cascade,
  message_id uuid not null references email_messages(id) on delete cascade,
  manager_email text not null,
  received_at timestamptz not null,
  reply_text text not null,
  extraction jsonb not null,
  provider text not null,
  injection jsonb not null default '{}'::jsonb,
  decision text not null,
  rule text not null,
  reason text not null,
  previous_status text not null,
  proposed_status text not null,
  proposed_fee numeric(14,2),
  previews jsonb not null default '[]'::jsonb,
  status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED', 'STALE', 'FAILED')),
  batch_id uuid references approval_batches(id) on delete set null,
  decided_at timestamptz,
  decided_by text,
  decided_via text,
  decision_note text,
  result text,
  created_at timestamptz not null default now()
);
create unique index if not exists pending_decisions_open_message on pending_decisions (message_id) where status = 'PENDING';
create index if not exists pending_decisions_manager_status on pending_decisions (manager_email, status, created_at);

alter table scheduled_jobs drop constraint if exists scheduled_jobs_job_type_check;
alter table scheduled_jobs add constraint scheduled_jobs_job_type_check
  check (job_type in ('SEND_OUTREACH', 'OUTREACH_REMINDER', 'OUTREACH_TIMEOUT', 'DELIVERABLE_DEADLINE', 'PROCESS_INBOUND', 'SUMMARY_CHECK', 'APPROVAL_DIGEST'));

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'auth') then
    execute 'alter table approval_batches enable row level security';
    execute 'alter table pending_decisions enable row level security';
  end if;
end $$;
