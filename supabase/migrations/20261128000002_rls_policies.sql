-- Row Level Security for Supabase.
-- The app server talks to Postgres with a server-only connection (bypasses RLS) and enforces
-- manager access in code. RLS is the second line of defence: anon/authenticated API keys can
-- only read rows that belong to the signed-in manager, and can never write.
-- Guarded so the same migration set also runs on the local PGlite test database (no auth schema).

do $$
declare
  t text;
begin
  if not exists (select 1 from pg_namespace where nspname = 'auth') then
    raise notice 'auth schema not present: skipping Supabase RLS policies (local test database)';
    return;
  end if;

  foreach t in array array['profiles','app_settings','uploads','campaigns','creators','suppression_list','invitations',
    'email_messages','negotiations','escalations','deliverables','deliverable_evidence','scheduled_jobs','email_outbox',
    'webhook_events','campaign_summaries','audit_logs','schema_migrations']
  loop
    execute format('alter table %I enable row level security', t);
  end loop;

  execute $p$
    create or replace function public.current_manager_email() returns text
    language sql stable as 'select lower(coalesce(auth.jwt() ->> ''email'', ''''))'
  $p$;
  execute $p$
    create or replace function public.current_is_admin() returns boolean
    language sql stable security definer set search_path = public as
    'select exists (select 1 from profiles where auth_user_id = auth.uid() and role = ''admin'')'
  $p$;

  execute 'drop policy if exists profiles_self on profiles';
  execute 'create policy profiles_self on profiles for select to authenticated using (auth_user_id = auth.uid() or current_is_admin())';

  execute 'drop policy if exists campaigns_manager on campaigns';
  execute 'create policy campaigns_manager on campaigns for select to authenticated using (lower(manager_email) = current_manager_email() or current_is_admin())';

  execute 'drop policy if exists invitations_manager on invitations';
  execute 'create policy invitations_manager on invitations for select to authenticated using (lower(manager_email) = current_manager_email() or current_is_admin())';

  execute 'drop policy if exists uploads_owner on uploads';
  execute 'create policy uploads_owner on uploads for select to authenticated using (lower(uploaded_by) = current_manager_email() or current_is_admin())';

  foreach t in array array['email_messages','negotiations','escalations','deliverables','deliverable_evidence','audit_logs']
  loop
    execute format('drop policy if exists %I on %I', t || '_manager', t);
    execute format(
      'create policy %I on %I for select to authenticated using (current_is_admin() or exists (select 1 from invitations i where i.id = %I.invitation_id and lower(i.manager_email) = current_manager_email()))',
      t || '_manager', t, t);
  end loop;

  execute 'drop policy if exists creators_read on creators';
  execute 'create policy creators_read on creators for select to authenticated using (current_is_admin() or exists (select 1 from invitations i where i.creator_id = creators.id and lower(i.manager_email) = current_manager_email()))';

  execute 'drop policy if exists app_settings_read on app_settings';
  execute 'create policy app_settings_read on app_settings for select to authenticated using (true)';
  -- No insert/update/delete policies: all writes go through the server-side rule engine.
end $$;

-- Private storage bucket for uploaded workbooks (never public).
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public) values ('workbooks', 'workbooks', false)
      on conflict (id) do update set public = false;
  end if;
end $$;
