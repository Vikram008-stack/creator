-- Glowleaf Creator Deal Dashboard: core schema.
-- Portable Postgres (runs on Supabase and on the local PGlite test database).
-- Money is numeric(14,2) INR. Application code converts to integer paise; never floats.

create table if not exists schema_migrations (
  version text primary key,
  applied_at timestamptz not null default now()
);

create table if not exists profiles (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique,
  name text not null default '',
  email text not null,
  role text not null default 'manager' check (role in ('manager', 'admin')),
  created_at timestamptz not null default now()
);
create unique index if not exists profiles_email_key on profiles (lower(email));

create table if not exists app_settings (
  id int primary key default 1 check (id = 1),
  reminder_interval_minutes int not null default 60 check (reminder_interval_minutes > 0),
  resolution_timeout_minutes int not null default 120 check (resolution_timeout_minutes > 0),
  test_mode boolean not null default true,
  clock_offset_minutes int not null default 0,
  updated_at timestamptz not null default now(),
  check (reminder_interval_minutes < resolution_timeout_minutes)
);
insert into app_settings (id) values (1) on conflict (id) do nothing;

create table if not exists uploads (
  id uuid primary key default gen_random_uuid(),
  uploaded_by text not null,
  notify_email text not null,
  file_name text not null,
  file_hash text not null,
  file_size int not null default 0,
  storage_path text,
  mode text not null default 'test' check (mode in ('test', 'live')),
  status text not null check (status in ('RECEIVED', 'VALIDATING', 'INVALID', 'DUPLICATE', 'VALID', 'PROCESSING', 'LAUNCHED', 'COMPLETED')),
  validation_errors jsonb not null default '[]'::jsonb,
  validation_warnings jsonb not null default '[]'::jsonb,
  preview jsonb,
  creator_count int not null default 0,
  invitation_count int not null default 0,
  uploaded_at timestamptz not null default now(),
  validated_at timestamptz,
  launched_at timestamptz,
  outreach_deadline_at timestamptz,
  summary_completed_at timestamptz
);
create index if not exists uploads_hash_idx on uploads (file_hash);
create index if not exists uploads_uploaded_at_idx on uploads (uploaded_at desc);

create table if not exists campaigns (
  id uuid primary key default gen_random_uuid(),
  upload_id uuid not null references uploads(id) on delete cascade,
  campaign_name text not null,
  product_name_optional text,
  manager_email text not null,
  campaign_budget_optional numeric(14,2) check (campaign_budget_optional is null or campaign_budget_optional >= 0),
  mode text not null default 'test' check (mode in ('test', 'live')),
  status text not null default 'OUTREACH' check (status in ('OUTREACH', 'OUTREACH_COMPLETE', 'CLOSED')),
  started_at timestamptz not null default now(),
  outreach_deadline_at timestamptz not null,
  summary_sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (upload_id, campaign_name)
);
create index if not exists campaigns_manager_idx on campaigns (lower(manager_email));

create table if not exists creators (
  id uuid primary key default gen_random_uuid(),
  external_creator_id text not null unique,
  name text not null,
  email text not null,
  niche text not null,
  standard_fee numeric(14,2) not null check (standard_fee >= 0),
  max_fee numeric(14,2) not null check (max_fee >= 0),
  do_not_contact boolean not null default false,
  opted_out_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (standard_fee <= max_fee)
);
create unique index if not exists creators_email_key on creators (lower(email));

-- Permanent suppression list (opt-outs). An address here is never emailed by creator outreach.
create table if not exists suppression_list (
  email text primary key,
  reason text not null,
  source_invitation_id uuid,
  created_at timestamptz not null default now()
);

create table if not exists invitations (
  id uuid primary key default gen_random_uuid(),
  external_invite_id text not null unique,
  upload_id uuid not null references uploads(id) on delete cascade,
  campaign_id uuid not null references campaigns(id) on delete cascade,
  creator_id uuid not null references creators(id),
  manager_email text not null,
  deliverables text not null,
  post_deadline date not null,
  standard_fee_snapshot numeric(14,2) not null check (standard_fee_snapshot >= 0),
  max_fee_snapshot numeric(14,2) not null check (max_fee_snapshot >= 0),
  current_offer numeric(14,2),
  requested_fee numeric(14,2),
  proposed_fee numeric(14,2),
  confirmed_fee numeric(14,2),
  status text not null default 'PENDING' check (status in (
    'PENDING', 'OUTREACH_QUEUED', 'OUTREACH_SENT', 'AWAITING_REPLY', 'NEGOTIATING',
    'AWAITING_CLARIFICATION', 'REMINDER_SENT', 'CONFIRMED', 'DECLINED', 'NO_RESPONSE', 'ESCALATED')),
  status_reason text,
  delivery_state text not null default 'NONE' check (delivery_state in ('NONE', 'QUEUED', 'ACCEPTED', 'DELIVERED', 'BOUNCED', 'FAILED', 'SUPPRESSED', 'BLOCKED')),
  technical_error text,
  reply_token text not null unique,
  reminder_count int not null default 0 check (reminder_count between 0 and 1),
  clarification_count int not null default 0 check (clarification_count between 0 and 1),
  counteroffer_count int not null default 0 check (counteroffer_count between 0 and 1),
  escalation_count int not null default 0 check (escalation_count >= 0),
  substantive_reply_count int not null default 0,
  approved_terms text,
  deliverables_plan jsonb,
  last_outbound_at timestamptz,
  last_inbound_at timestamptz,
  reminder_due_at timestamptz,
  resolution_due_at timestamptz,
  confirmed_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version int not null default 1,
  -- Hard budget ceilings: nothing can store an offer or a deal above the approved maximum.
  check (standard_fee_snapshot <= max_fee_snapshot),
  check (current_offer is null or current_offer <= max_fee_snapshot),
  check (proposed_fee is null or proposed_fee <= max_fee_snapshot),
  check (confirmed_fee is null or confirmed_fee <= max_fee_snapshot),
  check ((status = 'CONFIRMED') = (confirmed_fee is not null))
);
create index if not exists invitations_campaign_idx on invitations (campaign_id);
create index if not exists invitations_upload_idx on invitations (upload_id);
create index if not exists invitations_creator_idx on invitations (creator_id);
create index if not exists invitations_status_idx on invitations (status);
create index if not exists invitations_manager_idx on invitations (lower(manager_email));

create table if not exists email_messages (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid references invitations(id) on delete cascade,
  campaign_id uuid references campaigns(id) on delete cascade,
  upload_id uuid references uploads(id) on delete cascade,
  outbox_id uuid,
  direction text not null check (direction in ('INBOUND', 'OUTBOUND')),
  message_type text not null,
  sender text not null,
  recipient text not null,
  subject text not null,
  body_text text not null default '',
  body_html_sanitized text,
  latest_reply_text text,
  resend_email_id text,
  internet_message_id text,
  in_reply_to text,
  references_header text,
  delivery_status text,
  processing_status text not null default 'NONE' check (processing_status in ('NONE', 'PENDING', 'PROCESSED', 'IGNORED', 'QUARANTINED', 'LATE', 'FAILED')),
  quarantine_reason text,
  is_auto_reply boolean not null default false,
  sent_at timestamptz,
  received_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists email_messages_invitation_idx on email_messages (invitation_id, created_at);
create index if not exists email_messages_msgid_idx on email_messages (internet_message_id);
create unique index if not exists email_messages_resend_inbound_key on email_messages (resend_email_id) where direction = 'INBOUND';

create table if not exists negotiations (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references invitations(id) on delete cascade,
  incoming_message_id uuid references email_messages(id) on delete set null,
  creator_requested_fee numeric(14,2),
  system_offered_fee numeric(14,2),
  extracted_intent text,
  extraction jsonb,
  decision text not null,
  rule_triggered text not null,
  reason text,
  previous_status text,
  new_status text,
  created_at timestamptz not null default now()
);
create index if not exists negotiations_invitation_idx on negotiations (invitation_id, created_at);
-- One business decision per inbound message (duplicate webhooks cannot create a second one).
create unique index if not exists negotiations_message_key on negotiations (incoming_message_id) where incoming_message_id is not null;

create table if not exists escalations (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references invitations(id) on delete cascade,
  escalation_type text not null,
  requested_terms jsonb not null default '[]'::jsonb,
  requested_fee numeric(14,2),
  fee_exceeds_max boolean not null default false,
  evidence text,
  reason text not null,
  decision_required text not null,
  status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED', 'CLARIFICATION_REQUESTED', 'RESOLVED', 'SUPERSEDED')),
  manager_token text not null unique,
  manager_decision text,
  manager_response text,
  approved_terms text,
  resolved_by text,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists escalations_status_idx on escalations (status);
create index if not exists escalations_invitation_idx on escalations (invitation_id);

create table if not exists deliverables (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references invitations(id) on delete cascade,
  deliverable_type text not null,
  description text not null,
  quantity int not null check (quantity > 0),
  submitted_quantity int not null default 0 check (submitted_quantity >= 0),
  due_date date not null,
  status text not null default 'PENDING' check (status in ('PENDING', 'PARTIALLY_SUBMITTED', 'SUBMITTED', 'VERIFIED', 'OVERDUE')),
  evidence_url text,
  evidence_message_id uuid references email_messages(id) on delete set null,
  submitted_at timestamptz,
  verified_at timestamptz,
  verified_by text,
  created_at timestamptz not null default now(),
  unique (invitation_id, deliverable_type)
);

create table if not exists deliverable_evidence (
  id uuid primary key default gen_random_uuid(),
  deliverable_id uuid not null references deliverables(id) on delete cascade,
  invitation_id uuid not null references invitations(id) on delete cascade,
  url text not null,
  message_id uuid references email_messages(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (invitation_id, url)
);

create table if not exists scheduled_jobs (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid references invitations(id) on delete cascade,
  campaign_id uuid references campaigns(id) on delete cascade,
  upload_id uuid references uploads(id) on delete cascade,
  job_type text not null check (job_type in ('SEND_OUTREACH', 'OUTREACH_REMINDER', 'OUTREACH_TIMEOUT', 'DELIVERABLE_DEADLINE', 'PROCESS_INBOUND', 'SUMMARY_CHECK')),
  payload jsonb not null default '{}'::jsonb,
  scheduled_at timestamptz not null,
  status text not null default 'PENDING' check (status in ('PENDING', 'RUNNING', 'DONE', 'CANCELLED', 'FAILED')),
  attempts int not null default 0,
  max_attempts int not null default 5,
  locked_until timestamptz,
  idempotency_key text not null unique,
  last_error text,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists scheduled_jobs_due_idx on scheduled_jobs (status, scheduled_at);

-- Transactional outbox: the intent to send is persisted before Resend is called.
create table if not exists email_outbox (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique,
  invitation_id uuid references invitations(id) on delete cascade,
  campaign_id uuid references campaigns(id) on delete cascade,
  upload_id uuid references uploads(id) on delete cascade,
  escalation_id uuid references escalations(id) on delete cascade,
  message_type text not null,
  audience text not null check (audience in ('CREATOR', 'MANAGER')),
  recipient text not null,
  subject text not null,
  body_text text not null,
  body_html text,
  reply_to text,
  headers jsonb not null default '{}'::jsonb,
  generated_by text not null default 'TEMPLATE',
  facts jsonb not null default '{}'::jsonb,
  ai_compose boolean not null default false,
  expected_version int,
  next_attempt_at timestamptz,
  status text not null default 'PENDING' check (status in ('PENDING', 'SENDING', 'ACCEPTED', 'FAILED', 'CANCELLED', 'BLOCKED')),
  attempts int not null default 0,
  locked_until timestamptz,
  resend_email_id text,
  internet_message_id text,
  delivery_status text,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists email_outbox_status_idx on email_outbox (status, created_at);
create index if not exists email_outbox_resend_idx on email_outbox (resend_email_id);

create table if not exists webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider_event_id text not null unique,
  event_type text not null,
  payload jsonb not null,
  processing_status text not null default 'PENDING' check (processing_status in ('PENDING', 'PROCESSED', 'IGNORED', 'FAILED')),
  error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

create table if not exists campaign_summaries (
  id uuid primary key default gen_random_uuid(),
  upload_id uuid not null references uploads(id) on delete cascade,
  manager_email text not null,
  idempotency_key text not null unique,
  snapshot jsonb not null,
  body_text text not null,
  created_at timestamptz not null default now()
);

create table if not exists audit_logs (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid references invitations(id) on delete cascade,
  campaign_id uuid references campaigns(id) on delete cascade,
  upload_id uuid references uploads(id) on delete cascade,
  actor_type text not null check (actor_type in ('SYSTEM', 'MANAGER', 'CREATOR', 'AI', 'SCHEDULER', 'WEBHOOK')),
  actor text,
  action text not null,
  previous_value jsonb,
  new_value jsonb,
  reason text,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_created_idx on audit_logs (created_at desc);
create index if not exists audit_logs_invitation_idx on audit_logs (invitation_id, created_at);

-- Campaign-level budget cap (only when a campaign budget is explicitly supplied).
-- Confirmed spend for a campaign can never exceed it, even under concurrent confirmations.
create or replace function enforce_campaign_budget() returns trigger language plpgsql as $$
declare
  cap numeric(14,2);
  spent numeric(14,2);
begin
  if new.status = 'CONFIRMED' and new.confirmed_fee is not null then
    select campaign_budget_optional into cap from campaigns where id = new.campaign_id for update;
    if cap is not null then
      select coalesce(sum(confirmed_fee), 0) into spent from invitations
        where campaign_id = new.campaign_id and status = 'CONFIRMED' and id <> new.id;
      if spent + new.confirmed_fee > cap then
        raise exception 'CAMPAIGN_BUDGET_EXCEEDED: % + % > %', spent, new.confirmed_fee, cap using errcode = 'check_violation';
      end if;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists invitations_campaign_budget on invitations;
create trigger invitations_campaign_budget before insert or update of status, confirmed_fee on invitations
  for each row execute function enforce_campaign_budget();
