-- =====================================================================
-- HomeBase · 0001 · Foundation
-- Profiles, households, members, invitations, settings, activity log,
-- membership helpers, RLS and the household-management RPCs.
-- =====================================================================

-- ---------- generic helpers -------------------------------------------

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Cast text to uuid, returning null instead of raising (used by storage policies).
create or replace function public.safe_uuid(p text) returns uuid
language sql immutable as $$
  select case when p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p::uuid end
$$;

-- Raise a user-safe validation error (SQLSTATE 22023 is shown verbatim by the UI).
create or replace function public.fail(p_message text, p_code text default '22023') returns void
language plpgsql as $$
begin
  raise exception using message = p_message, errcode = p_code;
end $$;

-- ---------- profiles ---------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text,
  display_name text,
  phone text,
  avatar_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_full_name_len check (full_name is null or char_length(full_name) <= 120),
  constraint profiles_display_name_len check (display_name is null or char_length(display_name) <= 40),
  constraint profiles_phone_fmt check (phone is null or phone ~ '^[+0-9][0-9 -]{6,19}$')
);
create trigger profiles_updated before update on public.profiles for each row execute function public.set_updated_at();

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, display_name)
  values (
    new.id,
    lower(new.email),
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), '')
  )
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill profiles for accounts that existed before this migration.
insert into public.profiles (id, email, full_name, display_name)
select u.id, lower(u.email), nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''), nullif(trim(u.raw_user_meta_data ->> 'display_name'), '')
from auth.users u
where u.email is not null
on conflict (id) do nothing;

-- ---------- households & membership -----------------------------------

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 80),
  address text check (address is null or char_length(address) <= 300),
  currency text not null default 'MYR' check (currency ~ '^[A-Z]{3}$'),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger households_updated before update on public.households for each row execute function public.set_updated_at();

create table public.household_members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete restrict,
  role text not null default 'member' check (role in ('owner', 'member')),
  status text not null default 'active' check (status in ('active', 'left')),
  default_rent_contribution numeric(12,2) not null default 0 check (default_rent_contribution >= 0),
  sort_order int not null default 0,
  color text not null default '#2dd4bf' check (color ~ '^#[0-9a-fA-F]{6}$'),
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (household_id, user_id),
  constraint members_left_consistent check ((status = 'left') = (left_at is not null)),
  constraint members_owner_active check (role <> 'owner' or status = 'active')
);
create unique index household_one_owner on public.household_members (household_id) where role = 'owner';
create index household_members_user on public.household_members (user_id) where status = 'active';
create trigger household_members_updated before update on public.household_members for each row execute function public.set_updated_at();

create table public.household_invitations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  email text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role text not null default 'member' check (role = 'member'),
  token_hash text not null unique,
  expires_at timestamptz not null,
  invited_by uuid references public.profiles (id) on delete set null,
  accepted_at timestamptz,
  accepted_by uuid references public.profiles (id) on delete set null,
  revoked_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index invitations_one_pending on public.household_invitations (household_id, lower(email))
  where accepted_at is null and revoked_at is null;
create trigger invitations_updated before update on public.household_invitations for each row execute function public.set_updated_at();

create table public.household_settings (
  household_id uuid primary key references public.households (id) on delete cascade,
  rent_due_day int not null default 1 check (rent_due_day between 1 and 28),
  default_split_method text not null default 'equal' check (default_split_method in ('equal', 'percentage', 'custom')),
  reminder_days_before int not null default 3 check (reminder_days_before between 0 and 30),
  week_starts_on int not null default 1 check (week_starts_on in (0, 1)),
  notification_prefs jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger household_settings_updated before update on public.household_settings for each row execute function public.set_updated_at();

create table public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  actor_id uuid references public.profiles (id) on delete set null,
  entity_type text not null,
  entity_id uuid,
  action text not null,
  summary text,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);
create index activity_logs_household_time on public.activity_logs (household_id, created_at desc);
create index activity_logs_entity on public.activity_logs (entity_type, entity_id);

-- ---------- membership helpers (SECURITY DEFINER: avoid RLS recursion) ----

create or replace function public.is_household_member(p_household uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from household_members
    where household_id = p_household and user_id = auth.uid() and status = 'active'
  )
$$;

create or replace function public.is_household_owner(p_household uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from household_members
    where household_id = p_household and user_id = auth.uid() and status = 'active' and role = 'owner'
  )
$$;

-- Returns the caller's member id in the household, or raises 42501.
create or replace function public.require_member(p_household uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then
    perform fail('You must be signed in.', '28000');
  end if;
  select id into v_id from household_members
   where household_id = p_household and user_id = auth.uid() and status = 'active';
  if v_id is null then
    perform fail('You are not a member of this household.', '42501');
  end if;
  return v_id;
end $$;

create or replace function public.require_owner(p_household uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v_id uuid;
begin
  v_id := require_member(p_household);
  if not exists (select 1 from household_members where id = v_id and role = 'owner') then
    perform fail('Only the household owner can do that.', '42501');
  end if;
  return v_id;
end $$;

-- Validate that a member id belongs to the household and is active.
create or replace function public.assert_active_member(p_household uuid, p_member uuid, p_label text default 'Member')
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if p_member is null or not exists (
    select 1 from household_members where id = p_member and household_id = p_household and status = 'active'
  ) then
    perform fail(p_label || ' must be an active member of this household.');
  end if;
end $$;

-- Do two users share an active household? (profile visibility)
create or replace function public.shares_household_with(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from household_members a
    join household_members b on b.household_id = a.household_id
    where a.user_id = auth.uid() and a.status = 'active'
      and b.user_id = p_user
  )
$$;

-- ---------- activity log trigger --------------------------------------

create or replace function public.log_activity() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_row jsonb;
  v_old jsonb;
  v_household uuid;
  v_action text;
begin
  if tg_op = 'DELETE' then
    v_row := to_jsonb(old);
  else
    v_row := to_jsonb(new);
  end if;
  v_old := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_household := coalesce((v_row ->> 'household_id')::uuid, case when tg_table_name = 'households' then (v_row ->> 'id')::uuid end);
  if v_household is null then
    return coalesce(new, old);
  end if;
  -- During household deletion the parent row is going away: skip logging.
  if coalesce(current_setting('homebase.purge', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  v_action := lower(tg_op);
  if tg_op = 'UPDATE' then
    if (v_row ? 'voided_at' and v_old ->> 'voided_at' is null and v_row ->> 'voided_at' is not null)
       or (v_row ? 'reversed_at' and v_old ->> 'reversed_at' is null and v_row ->> 'reversed_at' is not null) then
      v_action := 'void';
    elsif v_row ? 'status' and v_old ->> 'status' is distinct from v_row ->> 'status' then
      v_action := 'status:' || (v_row ->> 'status');
    end if;
  end if;
  insert into activity_logs (household_id, actor_id, entity_type, entity_id, action, before, after)
  values (v_household, auth.uid(), tg_table_name, (v_row ->> 'id')::uuid, v_action, v_old,
          case when tg_op = 'DELETE' then null else v_row end);
  return coalesce(new, old);
end $$;

create trigger households_audit after insert or update on public.households for each row execute function public.log_activity();
create trigger household_members_audit after insert or update on public.household_members for each row execute function public.log_activity();
create trigger household_settings_audit after update on public.household_settings for each row execute function public.log_activity();
create trigger invitations_audit after insert or update on public.household_invitations for each row execute function public.log_activity();

-- ---------- RLS -------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_invitations enable row level security;
alter table public.household_settings enable row level security;
alter table public.activity_logs enable row level security;

revoke all on public.profiles, public.households, public.household_members, public.household_invitations,
  public.household_settings, public.activity_logs from anon, authenticated;

grant select on public.profiles, public.households, public.household_members, public.household_settings,
  public.activity_logs to authenticated;
grant select (id, household_id, email, role, expires_at, invited_by, accepted_at, accepted_by, revoked_at, created_at, updated_at)
  on public.household_invitations to authenticated;
grant update (full_name, display_name, phone, avatar_path) on public.profiles to authenticated;
grant update (name, address) on public.households to authenticated;
grant update (rent_due_day, default_split_method, reminder_days_before, week_starts_on, notification_prefs)
  on public.household_settings to authenticated;

create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.shares_household_with(id));
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy households_select on public.households for select to authenticated
  using (public.is_household_member(id));
create policy households_update_owner on public.households for update to authenticated
  using (public.is_household_owner(id)) with check (public.is_household_owner(id));

create policy members_select on public.household_members for select to authenticated
  using (public.is_household_member(household_id) or user_id = auth.uid());

create policy invitations_select on public.household_invitations for select to authenticated
  using (public.is_household_member(household_id));

create policy settings_select on public.household_settings for select to authenticated
  using (public.is_household_member(household_id));
create policy settings_update_owner on public.household_settings for update to authenticated
  using (public.is_household_owner(household_id)) with check (public.is_household_owner(household_id));

create policy activity_select on public.activity_logs for select to authenticated
  using (public.is_household_member(household_id));

-- ---------- household RPCs --------------------------------------------

-- Seeds categories etc. Later migrations replace this to add their defaults.
create or replace function public.seed_household_defaults(p_household uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into household_settings (household_id) values (p_household) on conflict do nothing;
end $$;

create or replace function public.create_household(p_name text, p_address text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_household uuid;
begin
  if auth.uid() is null then perform fail('You must be signed in.', '28000'); end if;
  if coalesce(trim(p_name), '') = '' then perform fail('Household name is required.'); end if;
  if exists (select 1 from household_members where user_id = auth.uid() and status = 'active') then
    perform fail('You already belong to a household. Leave it before creating another.');
  end if;
  insert into households (name, address, created_by) values (trim(p_name), nullif(trim(p_address), ''), auth.uid())
  returning id into v_household;
  insert into household_members (household_id, user_id, role, sort_order, color, created_by)
  values (v_household, auth.uid(), 'owner', 0, '#2dd4bf', auth.uid());
  perform seed_household_defaults(v_household);
  return v_household;
end $$;

-- Returns the plain token ONCE; only its SHA-256 is stored.
create or replace function public.create_invitation(p_household uuid, p_email text, p_days int default 7)
returns table (invitation_id uuid, token text, expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(trim(p_email));
  v_token text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_id uuid;
  v_exp timestamptz := now() + make_interval(days => greatest(1, least(coalesce(p_days, 7), 30)));
begin
  perform require_owner(p_household);
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then perform fail('Enter a valid email address.'); end if;
  if exists (
    select 1 from household_members m join profiles p on p.id = m.user_id
    where m.household_id = p_household and m.status = 'active' and p.email = v_email
  ) then
    perform fail('That person is already a member of this household.');
  end if;
  -- Replace any pending invitation for the same email.
  update household_invitations set revoked_at = now()
   where household_id = p_household and lower(email) = v_email and accepted_at is null and revoked_at is null;
  insert into household_invitations (household_id, email, token_hash, expires_at, invited_by, created_by)
  values (p_household, v_email, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_exp, auth.uid(), auth.uid())
  returning id into v_id;
  return query select v_id, v_token, v_exp;
end $$;

create or replace function public.revoke_invitation(p_invitation uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_household uuid;
begin
  select household_id into v_household from household_invitations where id = p_invitation;
  if v_household is null then perform fail('Invitation not found.', 'P0002'); end if;
  perform require_owner(v_household);
  update household_invitations set revoked_at = now()
   where id = p_invitation and accepted_at is null and revoked_at is null;
end $$;

-- Safe, minimal preview for the invite landing page (callable before sign-in).
create or replace function public.invitation_preview(p_token text)
returns table (household_name text, invited_by_name text, email text, expires_at timestamptz, status text)
language sql stable security definer set search_path = public as $$
  select h.name,
         coalesce(p.display_name, p.full_name, 'A housemate'),
         i.email,
         i.expires_at,
         case when i.revoked_at is not null then 'revoked'
              when i.accepted_at is not null then 'accepted'
              when i.expires_at < now() then 'expired'
              else 'pending' end
  from household_invitations i
  join households h on h.id = i.household_id
  left join profiles p on p.id = i.invited_by
  where i.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
$$;

create or replace function public.accept_invitation(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_inv household_invitations%rowtype;
  v_email text;
  v_next int;
  v_colors text[] := array['#2dd4bf', '#a78bfa', '#fbbf24', '#f472b6', '#60a5fa', '#34d399', '#fb923c', '#f87171'];
begin
  if auth.uid() is null then perform fail('Sign in to accept this invitation.', '28000'); end if;
  select * into v_inv from household_invitations
   where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
   for update;
  if not found then perform fail('This invitation link is not valid.', 'P0002'); end if;
  if v_inv.revoked_at is not null then perform fail('This invitation was cancelled. Ask for a new link.'); end if;
  if v_inv.accepted_at is not null then perform fail('This invitation has already been used.'); end if;
  if v_inv.expires_at < now() then perform fail('This invitation has expired. Ask for a new link.'); end if;
  select email into v_email from profiles where id = auth.uid();
  if v_email is distinct from lower(v_inv.email) then
    perform fail('This invitation was sent to ' || v_inv.email || '. Sign in with that email to accept it.', '42501');
  end if;
  if exists (select 1 from household_members where user_id = auth.uid() and status = 'active' and household_id <> v_inv.household_id) then
    perform fail('You already belong to another household. Leave it first.');
  end if;
  select coalesce(max(sort_order), -1) + 1 into v_next from household_members where household_id = v_inv.household_id;
  insert into household_members (household_id, user_id, role, sort_order, color, created_by)
  values (v_inv.household_id, auth.uid(), 'member', v_next, v_colors[1 + (v_next % array_length(v_colors, 1))], v_inv.invited_by)
  on conflict (household_id, user_id) do update
    set status = 'active', left_at = null, role = 'member';
  update household_invitations set accepted_at = now(), accepted_by = auth.uid() where id = v_inv.id;
  return v_inv.household_id;
end $$;

-- Owner-editable member settings; members may edit their own colour.
create or replace function public.update_member(
  p_member uuid, p_default_rent numeric default null, p_sort_order int default null, p_color text default null
) returns void language plpgsql security definer set search_path = public as $$
declare v_m household_members%rowtype; v_me uuid;
begin
  select * into v_m from household_members where id = p_member;
  if not found then perform fail('Member not found.', 'P0002'); end if;
  v_me := require_member(v_m.household_id);
  if (p_default_rent is not null or p_sort_order is not null) then
    perform require_owner(v_m.household_id);
  elsif v_me <> p_member and not is_household_owner(v_m.household_id) then
    perform fail('You can only change your own colour.', '42501');
  end if;
  if p_default_rent is not null and p_default_rent < 0 then perform fail('Rent contribution cannot be negative.'); end if;
  update household_members set
    default_rent_contribution = coalesce(round(p_default_rent, 2), default_rent_contribution),
    sort_order = coalesce(p_sort_order, sort_order),
    color = coalesce(p_color, color)
  where id = p_member;
end $$;

create or replace function public.remove_member(p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_m household_members%rowtype;
begin
  select * into v_m from household_members where id = p_member for update;
  if not found then perform fail('Member not found.', 'P0002'); end if;
  perform require_owner(v_m.household_id);
  if v_m.role = 'owner' then perform fail('The owner cannot be removed. Transfer ownership first.'); end if;
  if v_m.status = 'left' then return; end if;
  -- History is preserved: the member row stays (status = left) so past splits remain attributable.
  update household_members set status = 'left', left_at = now() where id = p_member;
end $$;

create or replace function public.leave_household(p_household uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_me uuid;
begin
  v_me := require_member(p_household);
  if exists (select 1 from household_members where id = v_me and role = 'owner') then
    perform fail('Transfer ownership to another member before leaving.');
  end if;
  update household_members set status = 'left', left_at = now() where id = v_me;
end $$;

create or replace function public.transfer_ownership(p_household uuid, p_new_owner uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_me uuid;
begin
  v_me := require_owner(p_household);
  perform assert_active_member(p_household, p_new_owner, 'New owner');
  if p_new_owner = v_me then return; end if;
  update household_members set role = 'member' where id = v_me;
  update household_members set role = 'owner' where id = p_new_owner;
end $$;

create or replace function public.delete_household(p_household uuid, p_confirm_name text) returns void
language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  perform require_owner(p_household);
  select name into v_name from households where id = p_household;
  if p_confirm_name is distinct from v_name then
    perform fail('Type the household name exactly to confirm deletion.');
  end if;
  perform set_config('homebase.purge', 'on', true);
  delete from households where id = p_household;
  perform set_config('homebase.purge', '', true);
end $$;

-- Lock down: Supabase grants EXECUTE on new functions to anon/authenticated by
-- default. Revoke everything, then grant only the public RPC surface.
-- Every later migration repeats this pattern for its own functions.
revoke execute on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
grant execute on function
  public.is_household_member(uuid), public.is_household_owner(uuid), public.shares_household_with(uuid),
  public.create_household(text, text), public.create_invitation(uuid, text, int), public.revoke_invitation(uuid),
  public.invitation_preview(text), public.accept_invitation(text), public.update_member(uuid, numeric, int, text),
  public.remove_member(uuid), public.leave_household(uuid), public.transfer_ownership(uuid, uuid),
  public.delete_household(uuid, text), public.safe_uuid(text)
  to authenticated;
grant execute on function public.invitation_preview(text) to anon;
