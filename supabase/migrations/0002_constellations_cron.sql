-- Constellation curation every 2 minutes via pg_cron + pg_net (re-runnable).
-- Replace __CRON_SECRET__ with the value of the CRON_SECRET edge function secret before running.
-- Edge function `constellations` is deployed with --no-verify-jwt (auth = x-cron-secret header).
create extension if not exists pg_net;
create extension if not exists pg_cron;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'curate-constellations') then
    perform cron.unschedule('curate-constellations');
  end if;
end $$;

select cron.schedule(
  'curate-constellations',
  '*/2 * * * *',
  $cron$
  select net.http_post(
    url := 'https://refeyqaiwhezcwztusse.supabase.co/functions/v1/constellations',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', '__CRON_SECRET__'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
  $cron$
);
