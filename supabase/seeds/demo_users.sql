-- =====================================================================
-- HomeBase · DEMO USERS (local / throwaway dev projects ONLY)
-- Creates three confirmed email+password users. Password for all three:
--     HomeBase-demo-2026
-- Never run this against a project real people use.
-- Then run supabase/seeds/demo_data.sql.
-- =====================================================================
do $$
declare
  r record;
  v_id uuid;
begin
  for r in select * from (values ('aiman@demo.homebase.test', 'Aiman Hakim'), ('ben@demo.homebase.test', 'Benjamin Tan'), ('chloe@demo.homebase.test', 'Chloe Lim')) as t(email, name) loop
    if exists (select 1 from auth.users where email = r.email) then continue; end if;
    v_id := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, email_change, email_change_token_new, recovery_token)
    values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', r.email,
            extensions.crypt('HomeBase-demo-2026', extensions.gen_salt('bf')), now(),
            '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', r.name), now(), now(), '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), v_id, v_id::text, jsonb_build_object('sub', v_id::text, 'email', r.email, 'email_verified', true), 'email', now(), now(), now());
  end loop;
end $$;
