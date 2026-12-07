-- Pin search_path on every app function (Supabase security advisor:
-- "function_search_path_mutable"), so a function always resolves tables in
-- public regardless of the caller's settings.
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('alter function %s set search_path = public, pg_temp', f);
  end loop;
end $$;
