-- Supabase Cron: call the protected job processor every minute.
-- Run in Supabase → SQL Editor AFTER enabling the pg_cron and pg_net extensions
-- (Database → Extensions). Replace the two placeholders first. Do not commit the real secret.

select cron.schedule(
  'glowleaf-process-jobs',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://YOUR-APP.vercel.app/api/jobs/process',
    headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET', 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
  $$
);

-- Check runs:   select * from cron.job_run_details order by start_time desc limit 20;
-- Remove:       select cron.unschedule('glowleaf-process-jobs');
