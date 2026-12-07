-- Hardening for hosted Supabase: the app connects only from the server as
-- the database owner, so Supabase's public API roles get no access to any
-- table, sequence or function in public — now or in future migrations.
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on all tables in schema public from %I', r);
      execute format('revoke all on all sequences in schema public from %I', r);
      execute format('revoke all on all functions in schema public from %I', r);
      execute format('alter default privileges in schema public revoke all on tables from %I', r);
      execute format('alter default privileges in schema public revoke all on sequences from %I', r);
      execute format('alter default privileges in schema public revoke all on functions from %I', r);
    end if;
  end loop;
end $$;

-- Functions are executable by PUBLIC by default; the API roles inherit that.
revoke execute on all functions in schema public from public;
alter default privileges in schema public revoke execute on functions from public;

-- Every table keeps RLS on, with no policies.
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;
