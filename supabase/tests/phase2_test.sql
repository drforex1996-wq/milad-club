-- Phase 2 database tests (run after phase1_test.sql on a migrated database). Rolled back.
begin;

create or replace function pg_temp.assert(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'ASSERTION FAILED: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;
create or replace function pg_temp.assert_fails(stmt text, msg text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (refused: %)', msg, sqlerrm; return; end;
  raise exception 'ASSERTION FAILED: % (statement succeeded)', msg;
end $$;

insert into job_titles (id, title) values ('00000000-0000-0000-0000-0000000000b1', 'Designer');
insert into users (id, full_name, job_title_id, work_days) values
  ('00000000-0000-0000-0000-000000000011', 'عضو یک', '00000000-0000-0000-0000-0000000000b1', '{6,0,1,2,3,4}'),
  ('00000000-0000-0000-0000-000000000012', 'عضو دو', null, '{6,0,1,2,3,4}');

-- Schedule time precedence: member > job title > default.
select pg_temp.assert(effective_schedule_time('daily_warmup', '00000000-0000-0000-0000-000000000012') = '08:00', 'default warm-up time');
insert into schedule_overrides (schedule_key, job_title_id, send_time) values ('daily_warmup', '00000000-0000-0000-0000-0000000000b1', '09:00');
select pg_temp.assert(effective_schedule_time('daily_warmup', '00000000-0000-0000-0000-000000000011') = '09:00', 'job-title override');
update users set warmup_time = '07:30' where id = '00000000-0000-0000-0000-000000000011';
select pg_temp.assert(effective_schedule_time('daily_warmup', '00000000-0000-0000-0000-000000000011') = '07:30', 'member time wins');

-- Applicability: working day, holiday, disabled feature, inactive member.
select pg_temp.assert(member_schedule_applies('daily_warmup', '00000000-0000-0000-0000-000000000012', '2026-12-06'), 'Sunday is a working day');
select pg_temp.assert(not member_schedule_applies('daily_warmup', '00000000-0000-0000-0000-000000000012', '2026-12-11'), 'Friday is not');
insert into holidays (holiday_date, title) values ('2026-12-07', 'تعطیل');
select pg_temp.assert(not member_schedule_applies('daily_warmup', '00000000-0000-0000-0000-000000000012', '2026-12-07'), 'holidays are skipped');
select pg_temp.assert(not member_schedule_applies('midday_check', '00000000-0000-0000-0000-000000000012', '2026-12-06'), 'midday check is off by default');
update users set status = 'inactive' where id = '00000000-0000-0000-0000-000000000012';
select pg_temp.assert(not member_schedule_applies('daily_warmup', '00000000-0000-0000-0000-000000000012', '2026-12-06'), 'inactive members get nothing');

-- Publication records: reason required for not_published; one record per content and platform.
insert into content_items (id, title, publish_date) values ('00000000-0000-0000-0000-0000000000c1', 'محتوا', '2026-12-06');
select pg_temp.assert_fails($$insert into publication_records (content_id, platform_id, planned_date, status)
  select '00000000-0000-0000-0000-0000000000c1', id, '2026-12-06', 'not_published' from platforms where key = 'instagram'$$, 'not_published needs a reason');
insert into publication_records (content_id, platform_id, planned_date, status) select '00000000-0000-0000-0000-0000000000c1', id, '2026-12-06', 'published' from platforms where key = 'instagram';
select pg_temp.assert_fails($$insert into publication_records (content_id, platform_id, planned_date, status)
  select '00000000-0000-0000-0000-0000000000c1', id, '2026-12-06', 'published' from platforms where key = 'instagram'$$, 'one record per content and platform');
select pg_temp.assert_fails($$insert into publication_records (platform_id, planned_date, status) select id, '2026-12-06', 'published' from platforms where key = 'bale'$$,
  'off-calendar records need a title');

-- Queue: dedupe and single claim.
insert into notification_jobs (kind, user_id, dedupe_key, run_at) values ('text', '00000000-0000-0000-0000-000000000011', 'k1', now() - interval '1 minute');
select pg_temp.assert_fails($$insert into notification_jobs (kind, user_id, dedupe_key) values ('text', '00000000-0000-0000-0000-000000000011', 'k1')$$, 'dedupe key is unique');
select pg_temp.assert((select count(*) from claim_notification_jobs(now(), 10)) = 1, 'due job is claimed');
select pg_temp.assert((select count(*) from claim_notification_jobs(now(), 10)) = 0, 'a claimed job is not claimed twice');
select pg_temp.assert((select count(*) from claim_notification_jobs(now() + interval '6 minutes', 10)) = 1, 'a stuck job is reclaimed after 5 minutes');

-- Tasks: recurrence shape, one occurrence per day, no self-dependency.
select pg_temp.assert_fails($$insert into tasks (title, recurrence) values ('بد', '{"freq":"yearly"}')$$, 'unknown recurrence is refused');
insert into tasks (id, title, recurrence) values ('00000000-0000-0000-0000-0000000000d1', 'الگو', '{"freq":"daily"}');
insert into tasks (title, recurrence_parent_id, occurrence_date) values ('نسخه', '00000000-0000-0000-0000-0000000000d1', '2026-12-06');
select pg_temp.assert_fails($$insert into tasks (title, recurrence_parent_id, occurrence_date) values ('نسخه', '00000000-0000-0000-0000-0000000000d1', '2026-12-06')$$, 'one occurrence per day');
select pg_temp.assert_fails($$insert into task_dependencies values ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d1')$$, 'a task cannot depend on itself');

-- Reports: one per form, member and day.
insert into daily_reports (template_id, user_id, report_date) select id, '00000000-0000-0000-0000-000000000011', '2026-12-06' from report_templates where key = 'checkout';
select pg_temp.assert_fails($$insert into daily_reports (template_id, user_id, report_date) select id, '00000000-0000-0000-0000-000000000011', '2026-12-06' from report_templates where key = 'checkout'$$,
  'no duplicate daily report');

select pg_temp.assert(
  (select bool_and(c.relrowsecurity) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'),
  'row level security is on for every table');

rollback;
