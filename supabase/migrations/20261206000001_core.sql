-- =====================================================================
-- Milad Club — Phase 1 core schema
-- Roles, job titles, members, Telegram accounts, invitations, platforms,
-- feature flags, admin sessions, login attempts, Telegram update log,
-- system settings and an append-only audit log.
--
-- Time-of-day columns (time) are interpreted in Asia/Tehran.
-- Instants are stored as timestamptz (UTC).
-- =====================================================================

create extension if not exists citext;

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create or replace function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------
-- Roles: exactly two, enforced by a check constraint.
-- ---------------------------------------------------------------------
create table roles (
  code       text primary key check (code in ('ADMIN', 'TEAM_MEMBER')),
  title_fa   text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into roles (code, title_fa) values
  ('ADMIN', 'ادمین'),
  ('TEAM_MEMBER', 'عضو تیم');

-- ---------------------------------------------------------------------
-- Job titles: independent of roles, unlimited.
-- ---------------------------------------------------------------------
create table job_titles (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(btrim(title)) between 2 and 80),
  description text check (description is null or char_length(description) <= 500),
  is_active   boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create unique index job_titles_title_uq on job_titles (lower(btrim(title))) where deleted_at is null;
create trigger job_titles_updated before update on job_titles for each row execute function set_updated_at();

-- ---------------------------------------------------------------------
-- Users (members and admins)
-- work_days uses JavaScript numbering: 0 = Sunday … 6 = Saturday.
-- ---------------------------------------------------------------------
create table users (
  id                uuid primary key default gen_random_uuid(),
  full_name         text not null check (char_length(btrim(full_name)) between 2 and 120),
  avatar_url        text check (avatar_url is null or avatar_url ~ '^https://'),
  role              text not null default 'TEAM_MEMBER' references roles(code),
  job_title_id      uuid references job_titles(id),
  responsibilities  text check (responsibilities is null or char_length(responsibilities) <= 2000),
  manager_id        uuid references users(id),
  email             citext,
  password_hash     text,
  work_days         smallint[] not null default '{6,0,1,2,3,4}',
  work_start        time not null default '08:00',
  work_end          time not null default '16:00',
  warmup_time       time not null default '08:00',
  checkout_time     time not null default '16:00',
  status            text not null default 'active' check (status in ('active', 'inactive')),
  can_send_media    boolean not null default false,
  can_broadcast     boolean not null default false,
  joined_at         date not null default ((now() at time zone 'Asia/Tehran')::date),
  last_activity_at  timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  constraint users_manager_not_self check (manager_id is null or manager_id <> id),
  constraint users_work_hours check (work_end > work_start),
  constraint users_work_days_valid check (work_days <@ '{0,1,2,3,4,5,6}'::smallint[]),
  constraint users_password_needs_email check (password_hash is null or email is not null),
  constraint users_email_format check (email is null or email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);
create unique index users_email_uq on users (email) where deleted_at is null and email is not null;
create index users_role_idx on users (role) where deleted_at is null;
create index users_job_title_idx on users (job_title_id) where deleted_at is null;
create index users_status_idx on users (status) where deleted_at is null;
create index users_name_search_idx on users (lower(full_name));
create trigger users_updated before update on users for each row execute function set_updated_at();

-- ---------------------------------------------------------------------
-- Telegram accounts. Telegram user id is the identity; username is
-- informational only. One active link per user and per Telegram id.
-- ---------------------------------------------------------------------
create table telegram_accounts (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references users(id),
  telegram_user_id bigint not null check (telegram_user_id > 0),
  chat_id          bigint not null,
  username         text,
  first_name       text,
  last_name        text,
  language_code    text,
  is_blocked       boolean not null default false,
  blocked_at       timestamptz,
  linked_at        timestamptz not null default now(),
  unlinked_at      timestamptz,
  unlinked_reason  text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create unique index telegram_accounts_user_active_uq on telegram_accounts (user_id) where unlinked_at is null;
create unique index telegram_accounts_tg_active_uq on telegram_accounts (telegram_user_id) where unlinked_at is null;
create trigger telegram_accounts_updated before update on telegram_accounts for each row execute function set_updated_at();

-- ---------------------------------------------------------------------
-- Invitations. Only the SHA-256 hash of the token is stored.
-- ---------------------------------------------------------------------
create table invitations (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references users(id),
  token_hash           text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by           uuid references users(id),
  expires_at           timestamptz not null,
  max_uses             integer not null default 1 check (max_uses between 1 and 10),
  use_count            integer not null default 0,
  used_at              timestamptz,
  used_by_telegram_id  bigint,
  revoked_at           timestamptz,
  revoked_by           uuid references users(id),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint invitations_use_count check (use_count between 0 and max_uses)
);
create index invitations_user_idx on invitations (user_id, created_at desc);
create trigger invitations_updated before update on invitations for each row execute function set_updated_at();

-- ---------------------------------------------------------------------
-- Platforms (Instagram, Bale, Eitaa …) and member responsibility
-- ---------------------------------------------------------------------
create table platforms (
  id          uuid primary key default gen_random_uuid(),
  key         text not null check (key ~ '^[a-z0-9_]{2,32}$'),
  name        text not null check (char_length(btrim(name)) between 2 and 60),
  is_active   boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create unique index platforms_key_uq on platforms (key) where deleted_at is null;
create trigger platforms_updated before update on platforms for each row execute function set_updated_at();

insert into platforms (key, name, sort_order) values
  ('instagram', 'اینستاگرام', 1),
  ('bale', 'بله', 2),
  ('eitaa', 'ایتا', 3);

create table user_platforms (
  user_id     uuid not null references users(id),
  platform_id uuid not null references platforms(id),
  created_at  timestamptz not null default now(),
  primary key (user_id, platform_id)
);
create index user_platforms_platform_idx on user_platforms (platform_id);

-- ---------------------------------------------------------------------
-- Feature flags
--   enabled         organisation-wide default
--   is_core         cannot be disabled (security / foundation)
--   depends_on      other feature keys that must be effective too
--   phase           build phase that implements the module
-- Assignments override the organisation value:
--   user override  >  job-title override  >  organisation value
-- ---------------------------------------------------------------------
create table feature_flags (
  key             text primary key check (key ~ '^[a-z0-9_]{2,48}$'),
  name_fa         text not null,
  description_fa  text not null default '',
  category        text not null default 'operations',
  phase           smallint not null check (phase between 1 and 5),
  is_core         boolean not null default false,
  enabled         boolean not null,
  depends_on      text[] not null default '{}',
  sort_order      integer not null default 0,
  updated_by      uuid references users(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint feature_core_always_on check (not is_core or enabled),
  constraint feature_no_self_dependency check (not (key = any (depends_on)))
);
create trigger feature_flags_updated before update on feature_flags for each row execute function set_updated_at();

create table feature_assignments (
  id            uuid primary key default gen_random_uuid(),
  feature_key   text not null references feature_flags(key) on delete cascade,
  target_type   text not null check (target_type in ('job_title', 'user')),
  job_title_id  uuid references job_titles(id) on delete cascade,
  user_id       uuid references users(id) on delete cascade,
  enabled       boolean not null,
  created_by    uuid references users(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint feature_assignment_target check (
    (target_type = 'job_title' and job_title_id is not null and user_id is null) or
    (target_type = 'user' and user_id is not null and job_title_id is null)
  )
);
create unique index feature_assignments_jt_uq on feature_assignments (feature_key, job_title_id) where job_title_id is not null;
create unique index feature_assignments_user_uq on feature_assignments (feature_key, user_id) where user_id is not null;
create index feature_assignments_user_idx on feature_assignments (user_id) where user_id is not null;
create trigger feature_assignments_updated before update on feature_assignments for each row execute function set_updated_at();

-- Dependencies must reference existing flags and must not form a cycle.
create or replace function feature_flags_check_dependencies() returns trigger
language plpgsql as $$
declare
  missing text;
  cyclic  boolean;
begin
  select d into missing
  from unnest(new.depends_on) d
  where not exists (select 1 from feature_flags f where f.key = d)
  limit 1;
  if missing is not null then
    raise exception 'feature % depends on unknown feature %', new.key, missing;
  end if;

  with recursive walk(key, depth) as (
    select unnest(new.depends_on), 1
    union all
    select unnest(f.depends_on), w.depth + 1
    from walk w join feature_flags f on f.key = w.key
    where w.depth < 32 and f.key <> new.key
  )
  select exists (select 1 from walk where key = new.key) into cyclic;
  if cyclic then
    raise exception 'feature dependency cycle involving %', new.key;
  end if;
  return new;
end $$;
create constraint trigger feature_flags_dependencies
  after insert or update of depends_on on feature_flags
  deferrable initially deferred
  for each row execute function feature_flags_check_dependencies();

-- Raw value for one user, ignoring dependencies.
create or replace function feature_base_enabled(p_key text, p_user uuid) returns boolean
language sql stable as $$
  select coalesce(
    (select a.enabled from feature_assignments a
      where a.feature_key = p_key and a.user_id = p_user),
    (select a.enabled from feature_assignments a
      join users u on u.job_title_id = a.job_title_id
      where a.feature_key = p_key and u.id = p_user),
    (select f.enabled from feature_flags f where f.key = p_key),
    false
  )
$$;

-- Effective value for one user: own value and every dependency.
-- With p_user null, only organisation values are used.
create or replace function feature_enabled_for(p_key text, p_user uuid) returns boolean
language sql stable as $$
  with recursive deps(key, depth) as (
    select p_key, 0
    union
    select unnest(f.depends_on), d.depth + 1
    from deps d join feature_flags f on f.key = d.key
    where d.depth < 32
  )
  select exists (select 1 from feature_flags where key = p_key)
     and bool_and(
       case when p_user is null
            then coalesce((select f.enabled from feature_flags f where f.key = deps.key), false)
            else feature_base_enabled(deps.key, p_user)
       end)
  from deps
$$;

-- Every effective feature key for a user (used to build menus).
create or replace function enabled_features_for(p_user uuid) returns setof text
language sql stable as $$
  select f.key from feature_flags f
  where feature_enabled_for(f.key, p_user)
  order by f.sort_order, f.key
$$;

-- ---------------------------------------------------------------------
-- Admin panel sessions and login rate limiting
-- ---------------------------------------------------------------------
create table admin_sessions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id),
  token_hash    text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  ip            text,
  user_agent    text,
  expires_at    timestamptz not null,
  last_seen_at  timestamptz not null default now(),
  revoked_at    timestamptz,
  created_at    timestamptz not null default now()
);
create index admin_sessions_user_idx on admin_sessions (user_id) where revoked_at is null;

create table login_attempts (
  id          bigint generated always as identity primary key,
  identifier  text not null,
  ip          text,
  succeeded   boolean not null,
  created_at  timestamptz not null default now()
);
create index login_attempts_identifier_idx on login_attempts (identifier, created_at desc);
create index login_attempts_ip_idx on login_attempts (ip, created_at desc);

-- ---------------------------------------------------------------------
-- Telegram webhook idempotency
-- ---------------------------------------------------------------------
create table telegram_updates (
  update_id    bigint primary key,
  kind         text not null,
  telegram_user_id bigint,
  status       text not null default 'processing' check (status in ('processing', 'done', 'failed', 'ignored')),
  error        text,
  received_at  timestamptz not null default now(),
  processed_at timestamptz
);
create index telegram_updates_status_idx on telegram_updates (status, received_at desc);

-- Claim an update for processing. Returns true when this call owns it:
-- a new update, or one stuck in 'processing' for over two minutes.
create or replace function claim_telegram_update(p_update_id bigint, p_kind text, p_tg_user bigint)
returns boolean language plpgsql as $$
declare
  claimed boolean;
begin
  insert into telegram_updates (update_id, kind, telegram_user_id)
  values (p_update_id, p_kind, p_tg_user)
  on conflict (update_id) do update
    set received_at = now(), status = 'processing', error = null
    where telegram_updates.status = 'processing'
      and telegram_updates.received_at < now() - interval '2 minutes'
  returning true into claimed;
  return coalesce(claimed, false);
end $$;

-- ---------------------------------------------------------------------
-- System settings (branding, bot username, invitation lifetime …)
-- ---------------------------------------------------------------------
create table system_settings (
  key         text primary key check (key ~ '^[a-z0-9_]{2,64}$'),
  value       jsonb not null,
  updated_by  uuid references users(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger system_settings_updated before update on system_settings for each row execute function set_updated_at();

insert into system_settings (key, value) values
  ('org_name', '"بازار میلاد"'),
  ('product_name', '"Milad Club"'),
  ('panel_name', '"Milad Marketing Control Center"'),
  ('bot_display_name', '"Milad Marketing Team Warm-up"'),
  ('timezone', '"Asia/Tehran"'),
  ('invitation_ttl_hours', '72'),
  ('brand_colors', '{"primary":"#213368","secondary":"#00AEEF","dark":"#000034","accent":"#D71920"}'),
  ('logo_url', 'null');

-- ---------------------------------------------------------------------
-- Audit log: append-only. Updates, deletes and truncation are refused.
-- ---------------------------------------------------------------------
create table audit_logs (
  id              bigint generated always as identity primary key,
  actor_user_id   uuid references users(id),
  actor_type      text not null check (actor_type in ('admin', 'member', 'system', 'bot')),
  action          text not null check (action ~ '^[a-z0-9_.]{2,64}$'),
  entity_type     text not null,
  entity_id       text,
  previous_value  jsonb,
  new_value       jsonb,
  reason          text,
  ip              text,
  created_at      timestamptz not null default now()
);
create index audit_logs_created_idx on audit_logs (created_at desc);
create index audit_logs_entity_idx on audit_logs (entity_type, entity_id, created_at desc);
create index audit_logs_actor_idx on audit_logs (actor_user_id, created_at desc);

create or replace function audit_logs_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'audit_logs is append-only';
end $$;
create trigger audit_logs_no_update before update or delete on audit_logs
  for each row execute function audit_logs_immutable();
create trigger audit_logs_no_truncate before truncate on audit_logs
  for each statement execute function audit_logs_immutable();

-- ---------------------------------------------------------------------
-- Invitations: issue and redeem atomically.
-- ---------------------------------------------------------------------
create or replace function issue_invitation(
  p_user uuid, p_token_hash text, p_ttl interval, p_actor uuid
) returns uuid language plpgsql as $$
declare
  v_id uuid;
  v_status text;
begin
  select status into v_status from users where id = p_user and deleted_at is null for update;
  if v_status is null then raise exception 'user not found'; end if;
  if v_status <> 'active' then raise exception 'user inactive'; end if;

  update invitations
     set revoked_at = now(), revoked_by = p_actor
   where user_id = p_user and revoked_at is null and use_count < max_uses and expires_at > now();

  insert into invitations (user_id, token_hash, created_by, expires_at)
  values (p_user, p_token_hash, p_actor, now() + p_ttl)
  returning id into v_id;

  insert into audit_logs (actor_user_id, actor_type, action, entity_type, entity_id, new_value)
  values (p_actor, 'admin', 'invitation.issue', 'user', p_user::text,
          jsonb_build_object('invitation_id', v_id, 'expires_at', now() + p_ttl));
  return v_id;
end $$;

-- Result codes:
--   ok, already_linked, invalid, expired, revoked, used,
--   user_inactive, telegram_linked_elsewhere, user_linked_elsewhere
create or replace function redeem_invitation(
  p_token_hash text, p_tg_user bigint, p_chat_id bigint,
  p_username text, p_first_name text, p_last_name text, p_language text
) returns table (result text, user_id uuid)
language plpgsql as $$
#variable_conflict use_column
declare
  inv  invitations%rowtype;
  usr  users%rowtype;
  existing_for_tg   uuid;
  existing_for_user bigint;
begin
  select * into inv from invitations i where i.token_hash = p_token_hash for update;
  if not found then
    return query select 'invalid'::text, null::uuid; return;
  end if;

  select * into usr from users u where u.id = inv.user_id and u.deleted_at is null for update;
  if not found then
    return query select 'invalid'::text, null::uuid; return;
  end if;

  select t.user_id into existing_for_tg from telegram_accounts t
   where t.telegram_user_id = p_tg_user and t.unlinked_at is null;
  select t.telegram_user_id into existing_for_user from telegram_accounts t
   where t.user_id = usr.id and t.unlinked_at is null;

  -- The same person tapping the same link again is not an error.
  if existing_for_tg = usr.id then
    return query select 'already_linked'::text, usr.id; return;
  end if;

  if inv.revoked_at is not null then
    return query select 'revoked'::text, null::uuid; return;
  end if;
  if inv.use_count >= inv.max_uses then
    return query select 'used'::text, null::uuid; return;
  end if;
  if inv.expires_at <= now() then
    return query select 'expired'::text, null::uuid; return;
  end if;
  if usr.status <> 'active' then
    return query select 'user_inactive'::text, null::uuid; return;
  end if;
  if existing_for_tg is not null then
    return query select 'telegram_linked_elsewhere'::text, null::uuid; return;
  end if;
  if existing_for_user is not null then
    return query select 'user_linked_elsewhere'::text, null::uuid; return;
  end if;

  insert into telegram_accounts (user_id, telegram_user_id, chat_id, username, first_name, last_name, language_code)
  values (usr.id, p_tg_user, p_chat_id, p_username, p_first_name, p_last_name, p_language);

  update invitations
     set use_count = use_count + 1, used_at = now(), used_by_telegram_id = p_tg_user
   where id = inv.id;

  update users set last_activity_at = now() where id = usr.id;

  insert into audit_logs (actor_user_id, actor_type, action, entity_type, entity_id, new_value)
  values (usr.id, 'bot', 'telegram.link', 'user', usr.id::text,
          jsonb_build_object('telegram_user_id', p_tg_user, 'username', p_username, 'invitation_id', inv.id));

  return query select 'ok'::text, usr.id;
end $$;

-- ---------------------------------------------------------------------
-- Row level security: the app connects server-side with a privileged
-- role. RLS is enabled with no policies so Supabase's public API roles
-- (anon, authenticated) cannot read or write any table.
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'roles','job_titles','users','telegram_accounts','invitations','platforms',
    'user_platforms','feature_flags','feature_assignments','admin_sessions',
    'login_attempts','telegram_updates','system_settings','audit_logs'
  ] loop
    execute format('alter table %I enable row level security', t);
  end loop;

  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema public from anon';
    execute 'revoke all on all functions in schema public from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on all tables in schema public from authenticated';
    execute 'revoke all on all functions in schema public from authenticated';
  end if;
end $$;
