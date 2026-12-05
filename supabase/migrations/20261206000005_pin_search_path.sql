-- Pin search_path on helper/trigger functions that did not set one
-- (Supabase linter 0011). SECURITY DEFINER functions already set it.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('set_updated_at','fail','guard_financial_row','guard_bill','guard_bill_split',
                        'lock_pair','safe_uuid','compute_splits','assert_money','rm')
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
  loop
    execute format('alter function %s set search_path = public, pg_temp', f.sig);
  end loop;
end $$;
