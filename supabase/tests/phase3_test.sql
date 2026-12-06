-- Phase 3 database tests. Rolled back.
begin;
create or replace function pg_temp.assert(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'ASSERTION FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;
create or replace function pg_temp.assert_fails(stmt text, msg text) returns void language plpgsql as $$
begin begin execute stmt; exception when others then raise notice 'ok - % (refused: %)', msg, sqlerrm; return; end;
raise exception 'ASSERTION FAILED: % (statement succeeded)', msg; end $$;

insert into users (id, full_name) values ('00000000-0000-0000-0000-0000000000e1', 'تولیدکننده');
insert into users (id, full_name, role, email) values ('00000000-0000-0000-0000-0000000000e2', 'مدیر', 'ADMIN', 'm@x.y');
insert into content_items (id, title, publish_date) values ('00000000-0000-0000-0000-0000000000f1', 'محتوا', '2026-12-07');
insert into content_versions (id, content_id, version_no, submitted_by) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000f1', 1, '00000000-0000-0000-0000-0000000000e1');

select pg_temp.assert_fails($$insert into content_versions (content_id, version_no, submitted_by) values ('00000000-0000-0000-0000-0000000000f1', 1, '00000000-0000-0000-0000-0000000000e1')$$, 'version numbers are unique per content');
insert into approval_requests (content_id, version_id, requested_by) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e1');
select pg_temp.assert_fails($$insert into approval_requests (content_id, version_id, requested_by) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e1')$$, 'one request per version');
select pg_temp.assert_fails($$insert into approvals (request_id, version_id, decided_by, decision) select id, version_id, '00000000-0000-0000-0000-0000000000e2', 'maybe' from approval_requests$$, 'unknown decisions are refused');

insert into media_references (id, sender_id, file_id, file_unique_id, chat_id, message_id, media_type) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000e1', 'F', 'U', 10, 1, 'photo');
select pg_temp.assert_fails($$insert into media_references (sender_id, file_id, file_unique_id, chat_id, message_id, media_type) values ('00000000-0000-0000-0000-0000000000e1', 'F2', 'U2', 10, 1, 'photo')$$, 'a Telegram message is stored once');
select pg_temp.assert(not exists (select 1 from information_schema.columns where table_name = 'media_references' and data_type = 'bytea'), 'no binary file storage');

insert into media_distributions (id, sender_id) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1');
select pg_temp.assert_fails($$insert into media_distributions (sender_id) values ('00000000-0000-0000-0000-0000000000e1')$$, 'one open draft per sender');
select pg_temp.assert_fails($$insert into media_recipients (distribution_id) values ('00000000-0000-0000-0000-0000000000c1')$$, 'recipient needs a user or a group');
insert into media_recipients (distribution_id, user_id) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e2');
select pg_temp.assert_fails($$insert into media_recipients (distribution_id, user_id) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e2')$$, 'no duplicate recipient');

select pg_temp.assert_fails($$insert into quality_scores (content_id, evaluator_id, mode, score) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000e2', 'overall', 11)$$, 'scores are 1 to 10');
insert into quality_scores (content_id, version_id, evaluator_id, mode, score) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e2', 'overall', 7);
select pg_temp.assert_fails($$insert into quality_scores (content_id, version_id, evaluator_id, mode, score) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e2', 'overall', 8)$$, 'one score per evaluator and version');
select pg_temp.assert_fails($$insert into scoring_criteria (key, name, weight) values ('zero', 'x', 0)$$, 'criteria weights must be positive');

select pg_temp.assert((select bool_and(c.relrowsecurity) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'), 'row level security is on for every table');
rollback;
