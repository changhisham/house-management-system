-- =====================================================================
-- HomeBase · Phase 6: notifications (in-app + Web Push)
--
-- Triggers write one row per affected housemate into `notifications`
-- (never to whoever made the change, unless it's a scheduled rotation
-- turn). Each person can mute categories. The app reads its own rows over
-- Realtime. Web Push is optional: when the `push_dispatch_url` and
-- `push_dispatch_secret` Vault secrets exist (and pg_net is available), each
-- new notification is handed to the `send-push` Edge Function, which
-- delivers it to that person's subscribed devices.
-- =====================================================================

-- ---------- tables ------------------------------------------------------

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  member_id uuid not null references public.household_members (id) on delete cascade,
  category text not null check (category in ('money', 'chores', 'notices', 'events', 'repairs', 'house')),
  kind text not null check (char_length(kind) <= 40),
  title text not null check (char_length(title) <= 200),
  body text check (body is null or char_length(body) <= 500),
  link text check (link is null or (link like '/%' and char_length(link) <= 200)),
  actor_member_id uuid references public.household_members (id) on delete set null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_member_time on public.notifications (member_id, created_at desc);
create index notifications_member_unread on public.notifications (member_id) where read_at is null;

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  member_id uuid not null references public.household_members (id) on delete cascade,
  endpoint text not null unique check (endpoint like 'https://%' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  user_agent text check (user_agent is null or char_length(user_agent) <= 300),
  created_at timestamptz not null default now(),
  last_success_at timestamptz,
  failure_count int not null default 0
);
create index push_subscriptions_member on public.push_subscriptions (member_id);

-- Per-person preferences: { "muted": ["events"], "push_off": ["money"] }
alter table public.household_members
  add column notification_prefs jsonb not null default '{}'::jsonb;

-- ---------- RLS: you only ever see your own ------------------------------

create or replace function public.is_my_member(p_member uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from household_members where id = p_member and user_id = auth.uid() and status = 'active')
$$;

alter table public.notifications enable row level security;
alter table public.push_subscriptions enable row level security;
revoke all on public.notifications, public.push_subscriptions from anon, authenticated;
grant select on public.notifications to authenticated;
grant select (id, household_id, member_id, endpoint, user_agent, created_at, last_success_at, failure_count) on public.push_subscriptions to authenticated;
create policy notifications_own on public.notifications for select to authenticated using (public.is_my_member(member_id));
create policy push_subscriptions_own on public.push_subscriptions for select to authenticated using (public.is_my_member(member_id));

-- Live updates for the bell (Supabase Realtime honours the policy above).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    execute 'alter publication supabase_realtime add table public.notifications';
  end if;
end $$;

-- ---------- core ----------------------------------------------------------

create or replace function public.actor_member(p_household uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from household_members where household_id = p_household and user_id = auth.uid() and status = 'active'
$$;

-- Hand a notification to the push Edge Function, if push is configured.
create or replace function public.dispatch_push(p_notification uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_url text; v_secret text;
begin
  if to_regnamespace('net') is null or to_regnamespace('vault') is null then return; end if;
  execute $q$select decrypted_secret from vault.decrypted_secrets where name = 'push_dispatch_url'$q$ into v_url;
  execute $q$select decrypted_secret from vault.decrypted_secrets where name = 'push_dispatch_secret'$q$ into v_secret;
  if v_url is null or v_secret is null then return; end if;
  execute $q$select net.http_post(url := $1, headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || $2), body := jsonb_build_object('notification_id', $3))$q$
    using v_url, v_secret, p_notification;
exception when others then
  -- Push is best-effort: never let delivery problems break the change that caused it.
  raise warning 'push dispatch skipped: %', sqlerrm;
end $$;

-- Write a notification for each recipient who wants it.
create or replace function public.notify(
  p_household uuid, p_recipients uuid[], p_category text, p_kind text, p_title text,
  p_body text default null, p_link text default null, p_include_actor boolean default false
) returns int language plpgsql security definer set search_path = public as $$
declare v_actor uuid := actor_member(p_household); v_id uuid; v_n int := 0; r record;
begin
  if coalesce(current_setting('homebase.purge', true), '') = 'on' then return 0; end if;
  for r in
    select m.id, m.notification_prefs from household_members m
    where m.household_id = p_household and m.status = 'active'
      and m.id = any (p_recipients)
      and (p_include_actor or v_actor is null or m.id <> v_actor)
      and not coalesce(m.notification_prefs -> 'muted', '[]'::jsonb) ? p_category
  loop
    insert into notifications (household_id, member_id, category, kind, title, body, link, actor_member_id)
    values (p_household, r.id, p_category, p_kind, left(p_title, 200), left(p_body, 500), p_link, v_actor)
    returning id into v_id;
    v_n := v_n + 1;
    if exists (select 1 from push_subscriptions where member_id = r.id)
       and not coalesce(r.notification_prefs -> 'push_off', '[]'::jsonb) ? p_category then
      perform dispatch_push(v_id);
    end if;
  end loop;
  return v_n;
end $$;

create or replace function public.everyone(p_household uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(id), '{}') from household_members where household_id = p_household and status = 'active'
$$;

-- ---------- triggers ------------------------------------------------------

-- Money: each new debt tells the person who owes it.
create or replace function public.notify_obligation() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_link text;
begin
  if new.source_type in ('simplified', 'rent_fronted') then return new; end if;
  v_link := case new.source_type when 'bill' then '/bills/' || new.source_id when 'expense' then '/expenses/' || new.source_id
                                 when 'rent' then '/rent/' || new.source_id else '/balances' end;
  perform notify(new.household_id, array[new.debtor_member_id], 'money', 'owe:' || new.source_type,
    'You owe ' || member_name(new.creditor_member_id) || ' ' || rm(new.amount),
    new.description, v_link);
  return new;
end $$;
create trigger obligations_notify after insert on public.obligations for each row execute function public.notify_obligation();

create or replace function public.notify_transfer() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_actor uuid;
begin
  if new.method = 'offset' then return new; end if;
  v_actor := actor_member(new.household_id);
  if tg_op = 'INSERT' then
    perform notify(new.household_id, array[new.to_member_id], 'money', 'repaid',
      member_name(new.from_member_id) || ' paid you ' || rm(new.amount), coalesce(new.note, new.reference), '/balances');
    if v_actor is distinct from new.from_member_id then
      perform notify(new.household_id, array[new.from_member_id], 'money', 'repayment-recorded',
        case when v_actor = new.to_member_id
             then member_name(new.to_member_id) || ' confirmed receiving your ' || rm(new.amount)
             else member_name(coalesce(v_actor, new.to_member_id)) || ' recorded your ' || rm(new.amount) || ' payment to ' || member_name(new.to_member_id) end,
        null, '/balances');
    end if;
  elsif new.reversed_at is not null and old.reversed_at is null then
    perform notify(new.household_id, array[new.from_member_id, new.to_member_id], 'money', 'repayment-reversed',
      'A ' || rm(new.amount) || ' repayment from ' || member_name(new.from_member_id) || ' was reversed', new.reversal_reason, '/balances');
  end if;
  return new;
end $$;
create trigger money_transfers_notify after insert or update on public.money_transfers for each row execute function public.notify_transfer();

create or replace function public.notify_bill() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.status = 'unpaid' then
    perform notify(new.household_id, everyone(new.household_id), 'money', 'bill-added',
      'New bill: ' || new.title || ' (' || rm(new.amount) || ')',
      case when new.due_date is not null then 'Due ' || to_char(new.due_date, 'FMDD Mon') end, '/bills/' || new.id);
  elsif tg_op = 'UPDATE' and new.status = 'void' and old.status <> 'void' then
    perform notify(new.household_id, everyone(new.household_id), 'money', 'bill-voided',
      'Bill voided: ' || new.title, new.void_reason, '/bills/' || new.id);
  end if;
  return new;
end $$;
create trigger bills_notify after insert or update on public.bills for each row execute function public.notify_bill();

create or replace function public.notify_rent_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare p rent_periods%rowtype;
begin
  select * into p from rent_periods where id = new.rent_period_id;
  perform notify(p.household_id, everyone(p.household_id), 'money', 'landlord-paid',
    member_name(new.paid_by_member_id) || ' paid the landlord ' || rm(new.amount),
    'Rent for ' || to_char(p.period_month, 'FMMonth YYYY'), '/rent/' || p.id);
  return new;
end $$;
create trigger rent_payments_notify after insert on public.rent_payments for each row execute function public.notify_rent_payment();

-- Chores: your turn, given to you, or done for you.
create or replace function public.notify_chore() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_due text := case when new.due_date is not null then 'Due ' || to_char(new.due_date, 'FMDy DD Mon') end;
begin
  if tg_op = 'INSERT' and new.assigned_member_id is not null then
    if new.rotation_id is not null then
      perform notify(new.household_id, array[new.assigned_member_id], 'chores', 'turn',
        'Your turn: ' || new.title, v_due, '/chores/' || new.id, true);
    else
      perform notify(new.household_id, array[new.assigned_member_id], 'chores', 'assigned',
        'New chore for you: ' || new.title, v_due, '/chores/' || new.id);
    end if;
  elsif tg_op = 'UPDATE' then
    if new.assigned_member_id is distinct from old.assigned_member_id and new.assigned_member_id is not null then
      perform notify(new.household_id, array[new.assigned_member_id], 'chores', 'assigned',
        'You’re now doing: ' || new.title, v_due, '/chores/' || new.id);
    end if;
    if new.status = 'done' and old.status <> 'done' then
      perform notify(new.household_id, array[coalesce(new.rotation_member_id, new.assigned_member_id)], 'chores', 'done-for-you',
        member_name(new.completed_by_member_id) || ' did ' || new.title,
        case when new.completed_by_member_id is distinct from coalesce(new.rotation_member_id, new.assigned_member_id) then 'They covered it for you' end,
        '/chores/' || new.id);
    end if;
  end if;
  return new;
end $$;
create trigger chores_notify after insert or update on public.chores for each row execute function public.notify_chore();

create or replace function public.notify_announcement() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform notify(new.household_id, everyone(new.household_id), 'notices', case when new.is_important then 'notice-important' else 'notice' end,
    case when new.is_important then 'Important: ' else '' end || new.title, left(new.body, 160), '/notices/' || new.id);
  return new;
end $$;
create trigger announcements_notify after insert on public.announcements for each row execute function public.notify_announcement();

create or replace function public.notify_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform notify(new.household_id, everyone(new.household_id), 'events', 'event',
    'New on the calendar: ' || new.title,
    to_char(new.start_at at time zone 'Asia/Kuala_Lumpur', case when new.all_day then 'FMDy DD Mon' else 'FMDy DD Mon, FMHH12:MI AM' end), '/calendar/events/' || new.id);
  return new;
end $$;
create trigger house_events_notify after insert on public.house_events for each row execute function public.notify_event();

create or replace function public.notify_remark() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform notify(new.household_id, everyone(new.household_id), 'house', 'remark',
      member_name(new.author_member_id) || ' raised a ' || new.kind || ': ' || new.title, left(new.body, 160), '/remarks/' || new.id);
  elsif new.status in ('resolved', 'dismissed') and old.status not in ('resolved', 'dismissed') then
    perform notify(new.household_id, array[new.author_member_id], 'house', 'remark-' || new.status,
      'Your remark was ' || new.status || ': ' || new.title, new.resolution, '/remarks/' || new.id);
  end if;
  return new;
end $$;
create trigger remarks_notify after insert or update on public.remarks for each row execute function public.notify_remark();

create or replace function public.notify_issue() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_people uuid[];
begin
  if tg_op = 'INSERT' then
    perform notify(new.household_id, everyone(new.household_id), 'repairs', 'repair',
      'Repair reported: ' || new.title, new.location, '/maintenance/' || new.id);
  elsif new.status is distinct from old.status then
    perform notify(new.household_id, everyone(new.household_id), 'repairs', 'repair-' || new.status,
      new.title || ': ' || case new.status when 'resolved' then 'fixed' when 'scheduled' then 'visit booked' when 'in_progress' then 'being fixed'
                                              when 'waiting' then 'waiting' when 'cancelled' then 'cancelled' else 'reopened' end,
      coalesce(case when new.status = 'scheduled' and new.scheduled_for is not null
                    then to_char(new.scheduled_for at time zone 'Asia/Kuala_Lumpur', 'FMDy DD Mon, FMHH12:MI AM') end, new.status_note),
      '/maintenance/' || new.id);
  elsif new.assigned_member_id is distinct from old.assigned_member_id and new.assigned_member_id is not null then
    v_people := array[new.assigned_member_id];
    perform notify(new.household_id, v_people, 'repairs', 'repair-assigned',
      'You’re following up: ' || new.title, null, '/maintenance/' || new.id);
  end if;
  return new;
end $$;
create trigger maintenance_issues_notify after insert or update on public.maintenance_issues for each row execute function public.notify_issue();

-- Comments: tell whoever owns the item and everyone already in the thread.
create or replace function public.notify_comment() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_people uuid[]; v_title text; v_link text;
begin
  case new.target_type
    when 'chore' then
      select array[assigned_member_id, rotation_member_id, (select id from household_members where user_id = c.created_by and household_id = c.household_id)], title, '/chores/' || id
        into v_people, v_title, v_link from chores c where id = new.target_id;
    when 'house_event' then
      select array[created_by_member_id], title, '/calendar/events/' || id into v_people, v_title, v_link from house_events where id = new.target_id;
    when 'announcement' then
      select array[author_member_id], title, '/notices/' || id into v_people, v_title, v_link from announcements where id = new.target_id;
    when 'remark' then
      select array[author_member_id], title, '/remarks/' || id into v_people, v_title, v_link from remarks where id = new.target_id;
    when 'maintenance' then
      select array[reported_by_member_id, assigned_member_id], title, '/maintenance/' || id into v_people, v_title, v_link from maintenance_issues where id = new.target_id;
  end case;
  v_people := coalesce(v_people, '{}') || coalesce((select array_agg(distinct author_member_id) from comments
                                                   where target_type = new.target_type and target_id = new.target_id and id <> new.id and author_member_id is not null), '{}');
  perform notify(new.household_id, v_people, case new.target_type when 'chore' then 'chores' when 'house_event' then 'events' when 'announcement' then 'notices'
                                                                  when 'remark' then 'house' else 'repairs' end,
    'comment', member_name(new.author_member_id) || ' commented on ' || coalesce(v_title, 'something'), left(new.body, 160), v_link);
  return new;
end $$;
create trigger comments_notify after insert on public.comments for each row execute function public.notify_comment();

create or replace function public.notify_member() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.status = 'active' then
    perform notify(new.household_id, everyone(new.household_id), 'house', 'joined', member_name(new.id) || ' joined the house', null, '/members');
  elsif tg_op = 'UPDATE' and new.status = 'left' and old.status = 'active' then
    perform notify(new.household_id, everyone(new.household_id), 'house', 'left', member_name(new.id) || ' left the house', null, '/members');
  end if;
  return new;
end $$;
create trigger household_members_notify after insert or update of status on public.household_members for each row execute function public.notify_member();

-- ---------- RPCs ----------------------------------------------------------

create or replace function public.mark_notifications_read(p_household uuid, p_ids uuid[] default null)
returns int language plpgsql security definer set search_path = public as $$
declare v_me uuid; v_n int;
begin
  v_me := require_member(p_household);
  update notifications set read_at = now()
   where member_id = v_me and read_at is null and (p_ids is null or id = any (p_ids));
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create or replace function public.set_notification_prefs(p_household uuid, p_muted text[], p_push_off text[])
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid; v_bad text;
begin
  v_me := require_member(p_household);
  select x into v_bad from unnest(coalesce(p_muted, '{}') || coalesce(p_push_off, '{}')) x
   where x not in ('money', 'chores', 'notices', 'events', 'repairs', 'house') limit 1;
  if v_bad is not null then perform fail('Unknown notification category: ' || v_bad); end if;
  update household_members set notification_prefs = jsonb_build_object('muted', to_jsonb(coalesce(p_muted, '{}')), 'push_off', to_jsonb(coalesce(p_push_off, '{}')))
   where id = v_me;
end $$;

create or replace function public.save_push_subscription(p_household uuid, p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid; v_id uuid;
begin
  v_me := require_member(p_household);
  if p_endpoint is null or p_endpoint not like 'https://%' or char_length(p_endpoint) > 1000 then perform fail('Invalid push endpoint.'); end if;
  if p_p256dh is null or p_auth is null or char_length(p_p256dh) > 200 or char_length(p_auth) > 100 then perform fail('Invalid push keys.'); end if;
  -- A device endpoint belongs to whoever subscribed it last (e.g. a shared tablet).
  insert into push_subscriptions (household_id, member_id, endpoint, p256dh, auth, user_agent)
  values (p_household, v_me, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update set household_id = excluded.household_id, member_id = excluded.member_id, p256dh = excluded.p256dh,
    auth = excluded.auth, user_agent = excluded.user_agent, failure_count = 0
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.delete_push_subscription(p_endpoint text)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from push_subscriptions s using household_members m
   where s.endpoint = p_endpoint and m.id = s.member_id and m.user_id = auth.uid();
end $$;

create or replace function public.send_test_notification(p_household uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid;
begin
  v_me := require_member(p_household);
  -- Bypasses mutes so a test always shows up.
  insert into notifications (household_id, member_id, category, kind, title, body, link, actor_member_id)
  values (p_household, v_me, 'house', 'test', 'Test notification', 'Notifications are working on this device.', '/settings?tab=notifications', v_me);
  if exists (select 1 from push_subscriptions where member_id = v_me) then
    perform dispatch_push((select id from notifications where member_id = v_me order by created_at desc limit 1));
  end if;
end $$;

-- Old read notifications are trimmed after 90 days by a scheduled job if pg_cron is
-- available; otherwise the app only ever loads the latest 100.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('homebase-trim-notifications', '17 3 * * *',
      $c$delete from public.notifications where read_at is not null and created_at < now() - interval '90 days'$c$);
  end if;
exception when others then
  raise warning 'notification trim job not scheduled: %', sqlerrm;
end $$;

-- ---------- hardening: views and default privileges ----------------------
-- Supabase's default privileges hand anon/authenticated TRUNCATE, TRIGGER and
-- REFERENCES (or more) on every new relation. Views only ever need SELECT for
-- signed-in members; take everything else away, now and for the future.
do $$
declare v text;
begin
  for v in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'v' loop
    execute format('revoke all on public.%I from anon, public', v);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', v);
  end loop;
end $$;
alter default privileges in schema public revoke all on tables from anon, public;
alter default privileges in schema public revoke truncate, references, trigger on tables from authenticated;

-- ---------- grants (this migration's functions only) ---------------------

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'is_my_member', 'actor_member', 'dispatch_push', 'notify', 'everyone', 'notify_obligation', 'notify_transfer', 'notify_bill',
      'notify_rent_payment', 'notify_chore', 'notify_announcement', 'notify_event', 'notify_remark', 'notify_issue', 'notify_comment',
      'notify_member', 'mark_notifications_read', 'set_notification_prefs', 'save_push_subscription', 'delete_push_subscription',
      'send_test_notification')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

grant execute on function
  public.is_my_member(uuid),
  public.mark_notifications_read(uuid, uuid[]),
  public.set_notification_prefs(uuid, text[], text[]),
  public.save_push_subscription(uuid, text, text, text, text),
  public.delete_push_subscription(text),
  public.send_test_notification(uuid)
to authenticated;
