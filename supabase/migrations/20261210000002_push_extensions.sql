-- =====================================================================
-- HomeBase · Phase 6: extensions for push delivery and housekeeping.
-- pg_net lets the database hand notifications to the send-push Edge
-- Function; pg_cron trims old read notifications. Both are optional: the
-- app works without them (test databases don't have them).
-- =====================================================================
do $$
begin
  begin
    create extension if not exists pg_net with schema extensions;
  exception when others then
    raise warning 'pg_net not available: %', sqlerrm;
  end;
  begin
    create extension if not exists pg_cron;
    perform cron.schedule('homebase-trim-notifications', '17 19 * * *',
      $c$delete from public.notifications where read_at is not null and created_at < now() - interval '90 days'$c$);
  exception when others then
    raise warning 'pg_cron not available: %', sqlerrm;
  end;
end $$;
