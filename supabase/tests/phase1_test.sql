-- Phase 1 database tests. Run against a freshly migrated database:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase1_test.sql
-- Every check raises an exception on failure. The whole file runs in a
-- transaction that is rolled back, so it leaves no data behind.
begin;

create or replace function pg_temp.assert(cond boolean, msg text) returns void
language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'ASSERTION FAILED: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

-- Expect a statement to fail.
create or replace function pg_temp.assert_fails(stmt text, msg text) returns void
language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    raise notice 'ok - % (refused: %)', msg, sqlerrm;
    return;
  end;
  raise exception 'ASSERTION FAILED: % (statement succeeded)', msg;
end $$;

-- ---------------------------------------------------------------- roles
select pg_temp.assert((select count(*) from roles) = 2, 'exactly two roles exist');
select pg_temp.assert_fails($$insert into roles (code, title_fa) values ('MANAGER', 'x')$$, 'a third role is refused');

-- ------------------------------------------------------ fixtures
insert into job_titles (id, title) values
  ('00000000-0000-0000-0000-0000000000a1', 'Social Media Manager'),
  ('00000000-0000-0000-0000-0000000000a2', 'Graphic Designer');

insert into users (id, full_name, role, email, password_hash) values
  ('00000000-0000-0000-0000-000000000001', 'مدیر اول', 'ADMIN', 'admin@example.com', 'scrypt$x');
insert into users (id, full_name, job_title_id) values
  ('00000000-0000-0000-0000-000000000002', 'عضو سوشال', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-000000000003', 'عضو گرافیک', '00000000-0000-0000-0000-0000000000a2'),
  ('00000000-0000-0000-0000-000000000004', 'عضو غیرفعال', null);
update users set status = 'inactive' where id = '00000000-0000-0000-0000-000000000004';

select pg_temp.assert_fails($$insert into job_titles (title) values ('social media manager')$$,
  'job titles are unique case-insensitively');
select pg_temp.assert_fails($$update users set manager_id = id where id = '00000000-0000-0000-0000-000000000002'$$,
  'a member cannot manage themselves');
select pg_temp.assert_fails($$update users set work_end = '07:00' where id = '00000000-0000-0000-0000-000000000002'$$,
  'work end must be after work start');
select pg_temp.assert_fails($$update users set work_days = '{7}' where id = '00000000-0000-0000-0000-000000000002'$$,
  'work days must be 0-6');
select pg_temp.assert_fails($$insert into users (full_name, role) values ('نام معتبر', 'MANAGER')$$,
  'users cannot take an unknown role');
select pg_temp.assert_fails($$insert into users (full_name, email) values ('دوم', 'ADMIN@example.com')$$,
  'emails are unique case-insensitively');

-- -------------------------------------------------------- feature flags
select pg_temp.assert(feature_enabled_for('content_calendar', null), 'content calendar on by default');
select pg_temp.assert(not feature_enabled_for('content_approval', null), 'content approval off by default');
select pg_temp.assert(not feature_enabled_for('does_not_exist', null), 'unknown feature is off');
select pg_temp.assert_fails($$update feature_flags set enabled = false where key = 'authentication'$$,
  'core features cannot be disabled');
select pg_temp.assert_fails($$update feature_flags set depends_on = '{publication_tracking}' where key = 'content_calendar'; set constraints all immediate$$,
  'dependency cycles are refused');
set constraints all deferred;
select pg_temp.assert_fails($$update feature_flags set depends_on = '{nope}' where key = 'idea_bank'; set constraints all immediate$$,
  'unknown dependencies are refused');
set constraints all deferred;

-- Job-title scope: enable idea bank for designers only.
insert into feature_assignments (feature_key, target_type, job_title_id, enabled)
values ('idea_bank', 'job_title', '00000000-0000-0000-0000-0000000000a2', true);
select pg_temp.assert(feature_enabled_for('idea_bank', '00000000-0000-0000-0000-000000000003'), 'job-title override enables idea bank for designer');
select pg_temp.assert(not feature_enabled_for('idea_bank', '00000000-0000-0000-0000-000000000002'), 'idea bank stays off for other titles');

-- User override beats job-title override.
insert into feature_assignments (feature_key, target_type, user_id, enabled)
values ('idea_bank', 'user', '00000000-0000-0000-0000-000000000003', false);
select pg_temp.assert(not feature_enabled_for('idea_bank', '00000000-0000-0000-0000-000000000003'), 'user override beats job-title override');

-- Dependencies: approval enabled for a user still needs the calendar.
insert into feature_assignments (feature_key, target_type, user_id, enabled)
values ('content_approval', 'user', '00000000-0000-0000-0000-000000000002', true);
select pg_temp.assert(feature_enabled_for('content_approval', '00000000-0000-0000-0000-000000000002'), 'approval on for selected member');
update feature_flags set enabled = false where key = 'content_calendar';
select pg_temp.assert(not feature_enabled_for('content_approval', '00000000-0000-0000-0000-000000000002'), 'approval off when its dependency is off');
select pg_temp.assert(not feature_enabled_for('publication_tracking', null), 'publication tracking off when calendar is off');
-- Assignments (history) survive a disable and work again on re-enable.
update feature_flags set enabled = true where key = 'content_calendar';
select pg_temp.assert(feature_enabled_for('content_approval', '00000000-0000-0000-0000-000000000002'), 'approval returns when calendar is re-enabled');

select pg_temp.assert_fails($$insert into feature_assignments (feature_key, target_type, user_id, enabled) values ('idea_bank', 'job_title', '00000000-0000-0000-0000-000000000002', true)$$,
  'assignment target must match its type');
select pg_temp.assert_fails($$insert into feature_assignments (feature_key, target_type, user_id, enabled) values ('idea_bank', 'user', '00000000-0000-0000-0000-000000000003', true)$$,
  'one assignment per feature and user');

-- ------------------------------------------------------------ invitations
select issue_invitation('00000000-0000-0000-0000-000000000002', repeat('a', 64), interval '72 hours', '00000000-0000-0000-0000-000000000001');
select pg_temp.assert((select count(*) from invitations where user_id = '00000000-0000-0000-0000-000000000002' and revoked_at is null) = 1, 'one open invitation');

-- Issuing again revokes the earlier one.
select issue_invitation('00000000-0000-0000-0000-000000000002', repeat('b', 64), interval '72 hours', '00000000-0000-0000-0000-000000000001');
select pg_temp.assert((select revoked_at is not null from invitations where token_hash = repeat('a', 64)), 'reissue revokes the old invitation');
select pg_temp.assert((select result from redeem_invitation(repeat('a', 64), 1001, 1001, 'u', 'f', null, 'fa')) = 'revoked', 'revoked token is refused');
select pg_temp.assert((select result from redeem_invitation(repeat('c', 64), 1001, 1001, 'u', 'f', null, 'fa')) = 'invalid', 'unknown token is refused');

select pg_temp.assert_fails($$select issue_invitation('00000000-0000-0000-0000-000000000004', repeat('d', 64), interval '1 hour', null)$$,
  'inactive members cannot be invited');

-- Successful redemption.
select pg_temp.assert((select result from redeem_invitation(repeat('b', 64), 1001, 1001, 'social', 'Ali', null, 'fa')) = 'ok', 'valid token links the account');
select pg_temp.assert((select telegram_user_id from telegram_accounts where user_id = '00000000-0000-0000-0000-000000000002' and unlinked_at is null) = 1001, 'telegram id stored');
select pg_temp.assert((select result from redeem_invitation(repeat('b', 64), 1001, 1001, 'social', 'Ali', null, 'fa')) = 'already_linked', 'same person tapping again is harmless');
select pg_temp.assert((select result from redeem_invitation(repeat('b', 64), 2002, 2002, 'other', 'X', null, 'fa')) = 'used', 'a used token cannot link a second account');

-- Expired token.
insert into invitations (user_id, token_hash, expires_at) values ('00000000-0000-0000-0000-000000000003', repeat('e', 64), now() - interval '1 minute');
select pg_temp.assert((select result from redeem_invitation(repeat('e', 64), 3003, 3003, null, 'G', null, 'fa')) = 'expired', 'expired token is refused');

-- A Telegram account already linked to someone else cannot take a second profile.
insert into invitations (user_id, token_hash, expires_at) values ('00000000-0000-0000-0000-000000000003', repeat('f', 64), now() + interval '1 hour');
select pg_temp.assert((select result from redeem_invitation(repeat('f', 64), 1001, 1001, 'social', 'Ali', null, 'fa')) = 'telegram_linked_elsewhere', 'one telegram account per profile');

-- Invitation issued, then member deactivated.
insert into invitations (user_id, token_hash, expires_at) values ('00000000-0000-0000-0000-000000000004', repeat('9', 64), now() + interval '1 hour');
select pg_temp.assert((select result from redeem_invitation(repeat('9', 64), 4004, 4004, null, 'Z', null, 'fa')) = 'user_inactive', 'inactive member cannot link');

select pg_temp.assert_fails($$insert into telegram_accounts (user_id, telegram_user_id, chat_id) values ('00000000-0000-0000-0000-000000000003', 1001, 1001)$$,
  'database refuses a duplicate active telegram link');

-- ------------------------------------------------------ telegram updates
select pg_temp.assert(claim_telegram_update(555, 'message', 1001), 'first delivery is claimed');
select pg_temp.assert(not claim_telegram_update(555, 'message', 1001), 'duplicate delivery is skipped');
update telegram_updates set status = 'done' where update_id = 555;
select pg_temp.assert(not claim_telegram_update(555, 'message', 1001), 'finished update is not reprocessed');
insert into telegram_updates (update_id, kind, received_at) values (556, 'message', now() - interval '5 minutes');
select pg_temp.assert(claim_telegram_update(556, 'message', null), 'stuck update can be reclaimed');

-- --------------------------------------------------------------- audit log
select pg_temp.assert((select count(*) from audit_logs where action in ('invitation.issue', 'telegram.link')) = 3, 'invitations and links are audited');
select pg_temp.assert_fails($$update audit_logs set reason = 'x'$$, 'audit log cannot be edited');
select pg_temp.assert_fails($$delete from audit_logs$$, 'audit log rows cannot be deleted');
select pg_temp.assert_fails($$truncate audit_logs$$, 'audit log cannot be truncated');

-- ----------------------------------------------------------------- RLS
select pg_temp.assert(
  (select bool_and(c.relrowsecurity) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'),
  'row level security is on for every table');

rollback;
