-- =====================================================================
-- HomeBase · reissue an invitation (new link, optionally a new email)
--
-- Invite links are never stored, only their SHA-256 hash, so a sent link
-- can't be shown again. Instead the owner reissues it: in one transaction
-- the old invitation is cancelled (its link stops working) and a fresh one
-- is created for the same or a corrected email. If anything fails (for
-- example an invalid email), nothing changes and the old link still works.
-- =====================================================================

create or replace function public.reissue_invitation(p_invitation uuid, p_email text default null, p_days int default 7)
returns table (invitation_id uuid, token text, expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare v_inv household_invitations%rowtype;
begin
  select * into v_inv from household_invitations where id = p_invitation for update;
  if not found then perform fail('Invitation not found.', 'P0002'); end if;
  perform require_owner(v_inv.household_id);
  if v_inv.accepted_at is not null then perform fail('This invitation has already been used.'); end if;
  if v_inv.revoked_at is not null then perform fail('This invitation was cancelled. Send a new invite instead.'); end if;

  update household_invitations set revoked_at = now() where id = p_invitation;
  return query select * from create_invitation(v_inv.household_id, coalesce(nullif(trim(p_email), ''), v_inv.email), p_days);
end $$;

revoke execute on function public.reissue_invitation(uuid, text, int) from public, anon, authenticated;
grant execute on function public.reissue_invitation(uuid, text, int) to authenticated;
