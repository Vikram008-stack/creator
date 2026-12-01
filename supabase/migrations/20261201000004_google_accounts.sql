-- Gmail (OAuth) email channel: the connected Google account and the inbox poller's memory.
create table if not exists google_accounts (
  email text primary key,
  refresh_token_enc text not null,
  access_token_enc text,
  access_expires_at timestamptz,
  scopes text not null default '',
  connected_by text,
  connected_at timestamptz not null default now(),
  last_polled_at timestamptz,
  last_poll_error text
);

-- Inbox messages already looked at (processed or deliberately skipped), so they are fetched once.
create table if not exists gmail_seen (
  gmail_id text primary key,
  relevant boolean not null,
  seen_at timestamptz not null default now()
);

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'auth') then
    execute 'alter table google_accounts enable row level security';
    execute 'alter table gmail_seen enable row level security';
  end if;
end $$;
