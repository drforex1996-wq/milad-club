-- Phase 5: advanced modules — workload, campaigns, idea bank, smart archive, AI assistant.

-- ---------------------------------------------------------------------
-- Workload: an estimated weekly capacity per member. It is a planning
-- figure, never a performance measure.
-- ---------------------------------------------------------------------
alter table users add column weekly_capacity_hours numeric(5, 1)
  check (weekly_capacity_hours is null or weekly_capacity_hours between 0 and 168);

-- ---------------------------------------------------------------------
-- Idea bank
-- ---------------------------------------------------------------------
create table ideas (
  id               uuid primary key default gen_random_uuid(),
  title            text not null check (char_length(btrim(title)) between 2 and 200),
  description      text,
  platform_id      uuid references platforms(id),
  content_type_id  uuid references content_types(id),
  link             text check (link is null or link ~ '^https?://'),
  media_file_id    text,          -- Telegram file id only; the file is not stored on the server
  media_type       text,
  submitted_by     uuid not null references users(id),
  -- draft: still being entered in the bot; new → reviewed by an admin.
  status           text not null default 'draft'
                   check (status in ('draft', 'new', 'needs_info', 'approved', 'rejected', 'archived', 'converted')),
  admin_note       text,
  clarification    text,
  campaign_id      uuid references campaigns(id),
  task_id          uuid references tasks(id),
  content_id       uuid references content_items(id),
  decided_by       uuid references users(id),
  decided_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index ideas_status_idx on ideas (status, created_at desc);
create index ideas_submitter_idx on ideas (submitted_by, created_at desc);
create trigger ideas_updated before update on ideas for each row execute function set_updated_at();

-- ---------------------------------------------------------------------
-- AI usage log: every call (or refused call) is recorded, so cost and
-- usage stay visible and limits can be enforced before calling.
-- ---------------------------------------------------------------------
create table ai_usage_logs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid references users(id),
  purpose        text not null check (purpose in ('assistant', 'weekly_analysis', 'monthly_analysis')),
  model          text,
  period_from    date,
  period_to      date,
  question       text,
  input_tokens   integer not null default 0,
  output_tokens  integer not null default 0,
  status         text not null check (status in ('ok', 'error', 'refused_limit', 'refused_off', 'not_configured')),
  error          text,
  duration_ms    integer,
  created_at     timestamptz not null default now()
);
create index ai_usage_logs_created_idx on ai_usage_logs (created_at desc);
create index ai_usage_logs_user_idx on ai_usage_logs (user_id, created_at desc);

insert into system_settings (key, value) values
  -- Limits are checked before every call. Tokens are counted from the provider's usage report.
  ('ai_config', '{"model":"claude-haiku-5-5","max_output_tokens":900,"daily_questions_per_admin":20,"monthly_token_budget":2000000}')
on conflict (key) do nothing;

-- Archive search filters by content type as well as date and campaign.
create index if not exists content_items_type_idx on content_items (content_type_id) where deleted_at is null;

do $$
declare t text;
begin
  foreach t in array array['ideas','ai_usage_logs'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on all tables in schema public from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on all tables in schema public from authenticated'; end if;
end $$;
