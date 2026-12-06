-- =====================================================================
-- HomeBase · optional two-step login, enforced by the database
--
-- Two-step login (authenticator app, TOTP) is optional per person. Once
-- someone has a verified factor, a password-only session (aal1) is not
-- enough to see or change any household data: every membership check
-- (and so every RLS policy, storage policy and RPC) requires a session
-- that completed the second step (aal2). People without two-step login
-- are unaffected. Hiding screens in the app alone would not protect
-- against someone calling the API directly with a stolen password.
-- =====================================================================

-- True unless the caller has two-step login on and hasn't completed it in this session.
create or replace function public.mfa_satisfied() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
$$;

create or replace function public.is_household_member(p_household uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from household_members
    where household_id = p_household and user_id = auth.uid() and status = 'active'
  ) and mfa_satisfied()
$$;

create or replace function public.is_household_owner(p_household uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from household_members
    where household_id = p_household and user_id = auth.uid() and status = 'active' and role = 'owner'
  ) and mfa_satisfied()
$$;

create or replace function public.require_member(p_household uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then
    perform fail('You must be signed in.', '28000');
  end if;
  if not mfa_satisfied() then
    perform fail('Enter your two-step login code first.', '28000');
  end if;
  select id into v_id from household_members
   where household_id = p_household and user_id = auth.uid() and status = 'active';
  if v_id is null then
    perform fail('You are not a member of this household.', '42501');
  end if;
  return v_id;
end $$;

create or replace function public.shares_household_with(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from household_members a
    join household_members b on b.household_id = a.household_id
    where a.user_id = auth.uid() and a.status = 'active'
      and b.user_id = p_user
  ) and mfa_satisfied()
$$;

create or replace function public.is_my_member(p_member uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from household_members where id = p_member and user_id = auth.uid() and status = 'active')
     and mfa_satisfied()
$$;

-- Creating or joining a house also needs the second step if it's turned on.
create or replace function public.require_mfa() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not mfa_satisfied() then perform fail('Enter your two-step login code first.', '28000'); end if;
end $$;

create or replace function public.create_household(p_name text, p_address text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_household uuid;
begin
  if auth.uid() is null then perform fail('You must be signed in.', '28000'); end if;
  perform require_mfa();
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

create or replace function public.accept_invitation(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_inv household_invitations%rowtype;
  v_email text;
  v_next int;
  v_colors text[] := array['#2dd4bf', '#a78bfa', '#fbbf24', '#f472b6', '#60a5fa', '#34d399', '#fb923c', '#f87171'];
begin
  if auth.uid() is null then perform fail('Sign in to accept this invitation.', '28000'); end if;
  perform require_mfa();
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

revoke execute on function public.mfa_satisfied(), public.require_mfa() from public, anon, authenticated;
