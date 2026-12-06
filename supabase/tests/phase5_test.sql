-- Phase 5 database tests. Rolled back.
begin;
create or replace function pg_temp.assert(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'ASSERTION FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;
create or replace function pg_temp.assert_fails(stmt text, msg text) returns void language plpgsql as $$
begin begin execute stmt; exception when others then raise notice 'ok - % (refused: %)', msg, sqlerrm; return; end;
raise exception 'ASSERTION FAILED: % (statement succeeded)', msg; end $$;

insert into users (id, full_name) values ('00000000-0000-0000-0000-0000000005e1', 'عضو');

select pg_temp.assert_fails($$update users set weekly_capacity_hours = 200 where id = '00000000-0000-0000-0000-0000000005e1'$$, 'capacity is at most 168 hours a week');
update users set weekly_capacity_hours = 40 where id = '00000000-0000-0000-0000-0000000005e1';
select pg_temp.assert((select weekly_capacity_hours from users where id = '00000000-0000-0000-0000-0000000005e1') = 40, 'capacity stored');

insert into ideas (id, title, submitted_by) values ('00000000-0000-0000-0000-0000000005a1', 'ایده', '00000000-0000-0000-0000-0000000005e1');
select pg_temp.assert((select status from ideas where id = '00000000-0000-0000-0000-0000000005a1') = 'draft', 'new ideas start as drafts');
select pg_temp.assert_fails($$insert into ideas (title, submitted_by) values ('ی', '00000000-0000-0000-0000-0000000005e1')$$, 'idea title needs 2 characters');
select pg_temp.assert_fails($$update ideas set link = 'javascript:alert(1)' where id = '00000000-0000-0000-0000-0000000005a1'$$, 'idea links must be http(s)');
select pg_temp.assert_fails($$update ideas set status = 'maybe' where id = '00000000-0000-0000-0000-0000000005a1'$$, 'unknown idea status refused');
select pg_temp.assert(not exists (select 1 from information_schema.columns where table_name = 'ideas' and data_type = 'bytea'), 'idea files are not stored in the database');

select pg_temp.assert_fails($$insert into ai_usage_logs (purpose, status) values ('chat', 'ok')$$, 'unknown AI purpose refused');
select pg_temp.assert_fails($$insert into ai_usage_logs (purpose, status) values ('assistant', 'maybe')$$, 'unknown AI status refused');
select pg_temp.assert((select value->>'model' from system_settings where key = 'ai_config') is not null, 'AI limits are seeded');
select pg_temp.assert((select bool_and(relrowsecurity) from pg_class where relname in ('ideas', 'ai_usage_logs')), 'RLS enabled on phase 5 tables');
select pg_temp.assert((select count(*) from feature_flags where phase = 5 and enabled) = 0, 'phase 5 modules are off by default');

rollback;
