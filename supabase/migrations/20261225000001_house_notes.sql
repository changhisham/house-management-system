-- =====================================================================
-- HomeBase · house notes
--
-- Things the house needs to look up: the TNB account number, the Wi-Fi
-- password, the guardhouse phone. Everyone in the house can read and edit.
-- Deliberately no activity-log trigger: the log keeps full copies of old
-- rows, so a changed or deleted password would stay readable there.
-- =====================================================================

create table public.house_notes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  body text not null check (char_length(body) between 1 and 5000),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index house_notes_household on public.house_notes (household_id, title);
create trigger house_notes_updated before update on public.house_notes for each row execute function public.set_updated_at();

alter table public.house_notes enable row level security;
revoke all on public.house_notes from anon, authenticated;
grant select on public.house_notes to authenticated;
create policy house_notes_select on public.house_notes for select to authenticated using (public.is_household_member(household_id));

-- Adds a note, or edits p_note when given.
create or replace function public.save_house_note(p_household uuid, p_title text, p_body text, p_note uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_title text := trim(coalesce(p_title, ''));
  v_body text := trim(coalesce(p_body, ''));
begin
  perform require_member(p_household);
  if char_length(v_title) not between 1 and 120 then perform fail('Give the note a title of up to 120 characters.'); end if;
  if char_length(v_body) not between 1 and 5000 then perform fail('Write a note of up to 5000 characters.'); end if;
  if p_note is null then
    insert into house_notes (household_id, title, body, created_by) values (p_household, v_title, v_body, auth.uid()) returning id into v_id;
  else
    update house_notes set title = v_title, body = v_body where id = p_note and household_id = p_household returning id into v_id;
    if v_id is null then perform fail('Note not found.', 'P0002'); end if;
  end if;
  return v_id;
end $$;

create or replace function public.delete_house_note(p_note uuid)
returns void language plpgsql security definer set search_path = public as $$
declare n house_notes%rowtype;
begin
  select * into n from house_notes where id = p_note for update;
  if not found then perform fail('Note not found.', 'P0002'); end if;
  perform require_member(n.household_id);
  if n.created_by is distinct from auth.uid() and not is_household_owner(n.household_id) then
    perform fail('Only whoever added it, or the owner, can delete it.', '42501');
  end if;
  delete from house_notes where id = p_note;
end $$;

revoke execute on function public.save_house_note(uuid, text, text, uuid), public.delete_house_note(uuid) from public, anon, authenticated;
grant execute on function public.save_house_note(uuid, text, text, uuid), public.delete_house_note(uuid) to authenticated;
