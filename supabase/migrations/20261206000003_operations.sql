-- =====================================================================
-- Phase 2 — daily operations
-- Content calendar and workflow, tasks, blockers, time-change requests,
-- holidays, report engine, warm-ups, publication tracking, dynamic
-- schedules, notification queue, alert rules, bot conversation state.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Member schedule times: NULL now means "use the job-title or default
-- time of the schedule" so group-level changes apply automatically.
-- ---------------------------------------------------------------------
alter table users alter column warmup_time drop not null, alter column warmup_time drop default;
alter table users alter column checkout_time drop not null, alter column checkout_time drop default;
update users set warmup_time = null where warmup_time = '08:00';
update users set checkout_time = null where checkout_time = '16:00';
alter table users add column midday_time time;

-- ---------------------------------------------------------------------
-- Holidays (no member schedules run on these dates)
-- ---------------------------------------------------------------------
create table holidays (
  id          uuid primary key default gen_random_uuid(),
  holiday_date date not null unique,
  title       text not null check (char_length(btrim(title)) between 2 and 120),
  created_by  uuid references users(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger holidays_updated before update on holidays for each row execute function set_updated_at();

-- ---------------------------------------------------------------------
-- Content types and campaigns (campaign details are used in phase 5)
-- ---------------------------------------------------------------------
create table content_types (
  id          uuid primary key default gen_random_uuid(),
  key         text not null check (key ~ '^[a-z0-9_]{2,32}$'),
  name        text not null,
  is_active   boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create unique index content_types_key_uq on content_types (key) where deleted_at is null;
create trigger content_types_updated before update on content_types for each row execute function set_updated_at();
insert into content_types (key, name, sort_order) values
  ('reel', 'Reel', 1), ('story', 'Story', 2), ('carousel', 'Carousel', 3), ('static_post', 'Static Post', 4),
  ('video', 'Video', 5), ('live', 'Live', 6), ('campaign_content', 'Campaign Content', 7);

create table campaigns (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(btrim(name)) between 2 and 120),
  goal         text,
  start_date   date,
  end_date     date,
  budget       numeric(16, 0) check (budget is null or budget >= 0),
  manager_id   uuid references users(id),
  status       text not null default 'planned' check (status in ('planned', 'active', 'paused', 'completed', 'cancelled')),
  kpi          jsonb not null default '[]',
  notes        text,
  created_by   uuid references users(id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  constraint campaigns_dates check (end_date is null or start_date is null or end_date >= start_date)
);
create trigger campaigns_updated before update on campaigns for each row execute function set_updated_at();

create table campaign_members (
  campaign_id uuid not null references campaigns(id) on delete cascade,
  user_id     uuid not null references users(id),
  primary key (campaign_id, user_id)
);

create table campaign_platforms (
  campaign_id uuid not null references campaigns(id) on delete cascade,
  platform_id uuid not null references platforms(id),
  primary key (campaign_id, platform_id)
);

-- ---------------------------------------------------------------------
-- Workflow stages (editable). 'approval' is skipped automatically when
-- the content_approval feature is off.
-- ---------------------------------------------------------------------
create table workflow_stages (
  key          text primary key check (key ~ '^[a-z0-9_]{2,32}$'),
  name         text not null,
  sort_order   integer not null,
  is_active    boolean not null default true,
  owner_role   text not null check (owner_role in ('producer', 'designer', 'editor', 'approver', 'publisher')),
  is_approval  boolean not null default false,
  is_publication boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create trigger workflow_stages_updated before update on workflow_stages for each row execute function set_updated_at();
insert into workflow_stages (key, name, sort_order, owner_role, is_approval, is_publication) values
  ('idea', 'ایده', 1, 'producer', false, false),
  ('script', 'سناریو', 2, 'producer', false, false),
  ('production', 'تولید', 3, 'designer', false, false),
  ('editing', 'تدوین', 4, 'editor', false, false),
  ('review', 'بازبینی', 5, 'approver', false, false),
  ('approval', 'تأیید', 6, 'approver', true, false),
  ('publication', 'انتشار', 7, 'publisher', false, true);

-- ---------------------------------------------------------------------
-- Content calendar
-- ---------------------------------------------------------------------
create table content_items (
  id               uuid primary key default gen_random_uuid(),
  title            text not null check (char_length(btrim(title)) between 2 and 200),
  topic            text,
  content_type_id  uuid references content_types(id),
  campaign_id      uuid references campaigns(id),
  audience         text,
  publish_date     date not null,
  publish_time     time,
  scenario         text,
  caption          text,
  cta              text,
  producer_id      uuid references users(id),
  designer_id      uuid references users(id),
  editor_id        uuid references users(id),
  publisher_id     uuid references users(id),
  approver_id      uuid references users(id),
  deadline         timestamptz,
  priority         text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  stage            text not null default 'idea' references workflow_stages(key) on update cascade,
  status           text not null default 'active' check (status in ('active', 'done', 'cancelled')),
  approval_status  text not null default 'not_required'
                   check (approval_status in ('not_required', 'pending', 'approved', 'changes_requested', 'rejected')),
  telegram_file_id text,
  notes            text,
  import_key       text,
  created_by       uuid references users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz
);
create index content_items_date_idx on content_items (publish_date) where deleted_at is null;
create index content_items_campaign_idx on content_items (campaign_id) where deleted_at is null;
create index content_items_people_idx on content_items (producer_id, designer_id, editor_id, publisher_id) where deleted_at is null;
create unique index content_items_import_uq on content_items (import_key) where import_key is not null and deleted_at is null;
create trigger content_items_updated before update on content_items for each row execute function set_updated_at();

create table content_platforms (
  content_id  uuid not null references content_items(id) on delete cascade,
  platform_id uuid not null references platforms(id),
  publish_time time,
  primary key (content_id, platform_id)
);
create index content_platforms_platform_idx on content_platforms (platform_id);

-- One row per content and stage once the stage is touched.
create table content_workflow_steps (
  id           uuid primary key default gen_random_uuid(),
  content_id   uuid not null references content_items(id) on delete cascade,
  stage_key    text not null references workflow_stages(key) on update cascade,
  assignee_id  uuid references users(id),
  deadline     timestamptz,
  status       text not null default 'pending' check (status in ('pending', 'in_progress', 'done', 'skipped')),
  notes        text,
  output_url   text,
  approver_id  uuid references users(id),
  started_at   timestamptz,
  completed_at timestamptz,
  completed_by uuid references users(id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (content_id, stage_key)
);
create trigger content_workflow_steps_updated before update on content_workflow_steps for each row execute function set_updated_at();

-- ---------------------------------------------------------------------
-- Publication records. A missing row means "not reported" — never
-- counted as published or unpublished.
-- ---------------------------------------------------------------------
create table publication_records (
  id                 uuid primary key default gen_random_uuid(),
  content_id         uuid references content_items(id) on delete cascade,
  platform_id        uuid not null references platforms(id),
  planned_date       date not null,
  status             text not null check (status in ('published', 'not_published', 'published_late', 'rescheduled', 'not_planned')),
  reason             text check (reason is null or reason in ('not_ready', 'no_approval', 'technical', 'publisher_unavailable', 'plan_changed', 'other')),
  reason_text        text,
  post_url           text check (post_url is null or post_url ~ '^https?://'),
  published_at       timestamptz,
  off_calendar_title text,
  reported_by        uuid references users(id),
  reported_at        timestamptz not null default now(),
  verified           boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint publication_off_calendar check (content_id is not null or off_calendar_title is not null),
  constraint publication_reason check (status <> 'not_published' or reason is not null)
);
create unique index publication_records_uq on publication_records (content_id, platform_id) where content_id is not null;
create index publication_records_date_idx on publication_records (planned_date, platform_id);
create trigger publication_records_updated before update on publication_records for each row execute function set_updated_at();

-- ---------------------------------------------------------------------
-- Tasks
-- ---------------------------------------------------------------------
create table tasks (
  id                   uuid primary key default gen_random_uuid(),
  title                text not null check (char_length(btrim(title)) between 2 and 200),
  description          text,
  assignee_id          uuid references users(id),
  priority             text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  start_date           date,
  deadline             timestamptz,
  status               text not null default 'todo'
                       check (status in ('todo', 'in_progress', 'blocked', 'under_review', 'completed', 'delayed', 'cancelled')),
  progress             smallint not null default 0 check (progress between 0 and 100),
  parent_id            uuid references tasks(id),
  content_id           uuid references content_items(id),
  campaign_id          uuid references campaigns(id),
  approver_id          uuid references users(id),
  file_ref             text,
  notes                text,
  delay_reason         text,
  estimated_hours      numeric(6, 2) check (estimated_hours is null or estimated_hours >= 0),
  completed_at         timestamptz,
  -- Recurrence: a template task has a rule; occurrences point back to it.
  recurrence           jsonb,
  recurrence_parent_id uuid references tasks(id),
  occurrence_date      date,
  created_by           uuid references users(id),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  deleted_at           timestamptz,
  constraint tasks_not_own_parent check (parent_id is null or parent_id <> id),
  constraint tasks_recurrence_shape check (recurrence is null or (recurrence ? 'freq' and recurrence->>'freq' in ('daily', 'weekly', 'monthly')))
);
create index tasks_assignee_idx on tasks (assignee_id, status) where deleted_at is null;
create index tasks_deadline_idx on tasks (deadline) where deleted_at is null and status not in ('completed', 'cancelled');
create unique index tasks_occurrence_uq on tasks (recurrence_parent_id, occurrence_date) where recurrence_parent_id is not null;
create trigger tasks_updated before update on tasks for each row execute function set_updated_at();

create table task_collaborators (
  task_id uuid not null references tasks(id) on delete cascade,
  user_id uuid not null references users(id),
  primary key (task_id, user_id)
);

create table task_dependencies (
  task_id            uuid not null references tasks(id) on delete cascade,
  depends_on_task_id uuid not null references tasks(id) on delete cascade,
  primary key (task_id, depends_on_task_id),
  constraint task_dependency_not_self check (task_id <> depends_on_task_id)
);

-- ---------------------------------------------------------------------
-- Blockers and time-change requests
-- ---------------------------------------------------------------------
create table blockers (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users(id),
  task_id      uuid references tasks(id),
  content_id   uuid references content_items(id),
  category     text not null check (category in ('time', 'dependency', 'approval', 'technical', 'priority', 'resources', 'other')),
  description  text,
  source       text not null default 'bot' check (source in ('bot', 'warmup', 'midday', 'checkout', 'panel')),
  status       text not null default 'open' check (status in ('open', 'resolved')),
  resolution   text,
  resolved_by  uuid references users(id),
  resolved_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index blockers_open_idx on blockers (status, created_at desc);
create trigger blockers_updated before update on blockers for each row execute function set_updated_at();

create table time_change_requests (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references users(id),
  task_id            uuid references tasks(id),
  requested_deadline timestamptz,
  reason             text,
  status             text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by         uuid references users(id),
  decided_at         timestamptz,
  decision_note      text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index time_change_requests_pending_idx on time_change_requests (status, created_at desc);
create trigger time_change_requests_updated before update on time_change_requests for each row execute function set_updated_at();

-- ---------------------------------------------------------------------
-- Report engine
-- ---------------------------------------------------------------------
create table report_templates (
  id                 uuid primary key default gen_random_uuid(),
  key                text unique check (key is null or key ~ '^[a-z0-9_]{2,48}$'),
  title              text not null check (char_length(btrim(title)) between 2 and 120),
  description        text,
  kind               text not null default 'custom' check (kind in ('checkout', 'midday', 'custom')),
  feature_key        text not null references feature_flags(key),
  job_title_ids      uuid[] not null default '{}',
  user_ids           uuid[] not null default '{}',
  days               smallint[] check (days is null or days <@ '{0,1,2,3,4,5,6}'::smallint[]),
  send_time          time,
  reminder_count     smallint not null default 1 check (reminder_count between 0 and 5),
  reminder_interval_minutes integer not null default 60 check (reminder_interval_minutes between 10 and 600),
  destination        text not null default 'admins' check (destination in ('admins', 'manager', 'both')),
  is_active          boolean not null default true,
  created_by         uuid references users(id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  deleted_at         timestamptz
);
create trigger report_templates_updated before update on report_templates for each row execute function set_updated_at();

-- options: [{"value":"yes","label":"بله"}]
-- rules:   [{"when":"no","goto":"reason"}, {"when":"*","goto":"end"}]  (first match wins; default = next question)
create table report_questions (
  id           uuid primary key default gen_random_uuid(),
  template_id  uuid not null references report_templates(id) on delete cascade,
  key          text not null check (key ~ '^[a-z0-9_]{1,48}$'),
  sort_order   integer not null,
  text         text not null check (char_length(btrim(text)) between 2 and 500),
  type         text not null check (type in ('yes_no', 'single', 'multi', 'number', 'rating', 'text', 'url', 'image', 'video', 'voice', 'file', 'task_review')),
  required     boolean not null default true,
  options      jsonb not null default '[]',
  rules        jsonb not null default '[]',
  allow_other  boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (template_id, key)
);
create trigger report_questions_updated before update on report_questions for each row execute function set_updated_at();

create table daily_reports (
  id                  uuid primary key default gen_random_uuid(),
  template_id         uuid not null references report_templates(id),
  user_id             uuid not null references users(id),
  report_date         date not null,
  status              text not null default 'pending' check (status in ('pending', 'in_progress', 'submitted', 'expired')),
  current_question_key text,
  started_at          timestamptz,
  submitted_at        timestamptz,
  reminders_sent      smallint not null default 0,
  corrected_by        uuid references users(id),
  correction_reason   text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (template_id, user_id, report_date)
);
create index daily_reports_date_idx on daily_reports (report_date, status);
create trigger daily_reports_updated before update on daily_reports for each row execute function set_updated_at();

create table report_responses (
  id          uuid primary key default gen_random_uuid(),
  report_id   uuid not null references daily_reports(id) on delete cascade,
  question_id uuid not null references report_questions(id),
  value       jsonb not null,
  answered_at timestamptz not null default now(),
  unique (report_id, question_id)
);

-- ---------------------------------------------------------------------
-- Daily warm-up acknowledgement
-- ---------------------------------------------------------------------
create table warmup_deliveries (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references users(id),
  warmup_date      date not null,
  sent_at          timestamptz not null default now(),
  acknowledged_at  timestamptz,
  started_at       timestamptz,
  reminders_sent   smallint not null default 0,
  telegram_message_id bigint,
  unique (user_id, warmup_date)
);

-- ---------------------------------------------------------------------
-- Schedules: no time is hard-coded. Member schedules take the member's
-- own time, else the job-title override, else default_time.
-- ---------------------------------------------------------------------
create table notification_schedules (
  key            text primary key check (key ~ '^[a-z0-9_]{2,48}$'),
  name_fa        text not null,
  feature_key    text not null references feature_flags(key),
  audience       text not null check (audience in ('members', 'admins')),
  default_time   time not null,
  days           smallint[] check (days is null or days <@ '{0,1,2,3,4,5,6}'::smallint[]),
  reminder_count smallint not null default 1 check (reminder_count between 0 and 5),
  reminder_interval_minutes integer not null default 60 check (reminder_interval_minutes between 10 and 600),
  catch_up_minutes integer not null default 180 check (catch_up_minutes between 5 and 720),
  active_from    date,
  active_until   date,
  is_active      boolean not null default true,
  updated_by     uuid references users(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create trigger notification_schedules_updated before update on notification_schedules for each row execute function set_updated_at();
insert into notification_schedules (key, name_fa, feature_key, audience, default_time, days, reminder_count) values
  ('daily_warmup', 'پیام صبحگاهی', 'daily_warmup', 'members', '08:00', null, 1),
  ('midday_check', 'بررسی میان‌روز', 'midday_check', 'members', '12:00', null, 0),
  ('daily_checkout', 'گزارش پایان روز', 'daily_checkout', 'members', '16:00', null, 2),
  ('daily_admin_report', 'گزارش مدیریتی روزانه', 'delay_alerts', 'admins', '17:00', '{6,0,1,2,3,4}', 0),
  ('weekly_report', 'گزارش مدیریتی هفتگی', 'weekly_report', 'admins', '09:00', '{5}', 0);

create table schedule_overrides (
  id           uuid primary key default gen_random_uuid(),
  schedule_key text not null references notification_schedules(key) on delete cascade,
  job_title_id uuid not null references job_titles(id) on delete cascade,
  send_time    time,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (schedule_key, job_title_id)
);
create trigger schedule_overrides_updated before update on schedule_overrides for each row execute function set_updated_at();

-- Admin-editable message templates; code holds the defaults.
create table notification_templates (
  key        text primary key check (key ~ '^[a-z0-9_.]{2,64}$'),
  body       text not null check (char_length(body) between 1 and 3500),
  updated_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger notification_templates_updated before update on notification_templates for each row execute function set_updated_at();

-- ---------------------------------------------------------------------
-- Notification queue (also the notification log)
-- ---------------------------------------------------------------------
create table notification_jobs (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null check (kind ~ '^[a-z0-9_.]{2,64}$'),
  user_id          uuid references users(id),
  chat_id          bigint,
  feature_key      text references feature_flags(key),
  dedupe_key       text not null unique,
  payload          jsonb not null default '{}',
  run_at           timestamptz not null default now(),
  status           text not null default 'pending'
                   check (status in ('pending', 'processing', 'sent', 'failed', 'cancelled', 'skipped')),
  attempts         smallint not null default 0,
  max_attempts     smallint not null default 5,
  last_error       text,
  skip_reason      text,
  locked_at        timestamptz,
  sent_at          timestamptz,
  telegram_message_id bigint,
  created_by       uuid references users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint notification_jobs_target check (user_id is not null or chat_id is not null)
);
create index notification_jobs_due_idx on notification_jobs (run_at) where status = 'pending';
create index notification_jobs_user_idx on notification_jobs (user_id, created_at desc);
create index notification_jobs_status_idx on notification_jobs (status, created_at desc);
create trigger notification_jobs_updated before update on notification_jobs for each row execute function set_updated_at();

-- Claim due jobs: each job is taken by one worker only.
create or replace function claim_notification_jobs(p_now timestamptz, p_limit integer)
returns setof notification_jobs language sql as $$
  update notification_jobs j
     set status = 'processing', locked_at = p_now, attempts = attempts + 1
   where j.id in (
     select id from notification_jobs
      where (status = 'pending' and run_at <= p_now)
         or (status = 'processing' and locked_at < p_now - interval '5 minutes')
      order by run_at
      limit p_limit
      for update skip locked)
  returning j.*
$$;

-- ---------------------------------------------------------------------
-- Alert rules (editable thresholds, recipients and repeats)
-- ---------------------------------------------------------------------
create table alert_rules (
  key              text primary key check (key ~ '^[a-z0-9_]{2,48}$'),
  name_fa          text not null,
  level            text not null check (level in ('info', 'warning', 'critical')),
  feature_key      text not null references feature_flags(key),
  recipients       text[] not null check (recipients <@ '{assignee,manager,admins,publisher,producer}'::text[]),
  threshold_minutes integer not null default 0 check (threshold_minutes between 0 and 10080),
  repeat_count     smallint not null default 0 check (repeat_count between 0 and 5),
  repeat_interval_minutes integer not null default 240 check (repeat_interval_minutes between 30 and 2880),
  quiet_start      time not null default '20:00',
  quiet_end        time not null default '08:00',
  is_active        boolean not null default true,
  updated_by       uuid references users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create trigger alert_rules_updated before update on alert_rules for each row execute function set_updated_at();
insert into alert_rules (key, name_fa, level, feature_key, recipients, threshold_minutes, repeat_count) values
  ('deadline_soon', 'نزدیک شدن به ددلاین', 'info', 'delay_alerts', '{assignee}', 240, 0),
  ('task_overdue', 'وظیفه عقب‌افتاده', 'warning', 'delay_alerts', '{assignee,manager}', 0, 1),
  ('content_tomorrow_not_ready', 'محتوای فردا آماده نیست', 'warning', 'delay_alerts', '{producer,admins}', 900, 0),
  ('publication_unreported', 'وضعیت انتشار امروز گزارش نشده', 'warning', 'publication_tracking', '{publisher}', 60, 1),
  ('report_missing', 'گزارش روزانه ثبت نشده', 'info', 'daily_checkout', '{admins}', 120, 0),
  ('blocker_reported', 'اعلام مانع اجرایی', 'critical', 'task_management', '{manager,admins}', 0, 0),
  ('schedule_changed', 'تغییر برنامه محتوایی', 'info', 'content_calendar', '{assignee}', 0, 0),
  ('delivery_failure', 'اختلال در ارسال پیام', 'warning', 'delay_alerts', '{admins}', 0, 0),
  ('dependency_pending', 'وابستگی تکمیل نشده', 'info', 'task_management', '{assignee}', 1440, 0);

-- ---------------------------------------------------------------------
-- Bot conversation state (awaiting text, current report question …)
-- ---------------------------------------------------------------------
create table bot_sessions (
  user_id     uuid primary key references users(id),
  state       jsonb not null,
  expires_at  timestamptz not null,
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Effective schedule time for a member
-- ---------------------------------------------------------------------
create or replace function effective_schedule_time(p_schedule text, p_user uuid) returns time
language sql stable as $$
  select coalesce(
    case p_schedule
      when 'daily_warmup' then u.warmup_time
      when 'daily_checkout' then u.checkout_time
      when 'midday_check' then u.midday_time
    end,
    (select o.send_time from schedule_overrides o
      where o.schedule_key = p_schedule and o.job_title_id = u.job_title_id and o.is_active),
    s.default_time)
  from users u, notification_schedules s
  where u.id = p_user and s.key = p_schedule
$$;

-- True when a member should receive a member schedule on a Tehran date.
create or replace function member_schedule_applies(p_schedule text, p_user uuid, p_date date) returns boolean
language sql stable as $$
  select s.is_active
     and (s.active_from is null or p_date >= s.active_from)
     and (s.active_until is null or p_date <= s.active_until)
     and not exists (select 1 from holidays h where h.holiday_date = p_date)
     and extract(dow from p_date)::smallint = any (coalesce(s.days, u.work_days))
     and not exists (select 1 from schedule_overrides o
                      where o.schedule_key = p_schedule and o.job_title_id = u.job_title_id and not o.is_active)
     and u.status = 'active' and u.deleted_at is null
     and feature_enabled_for(s.feature_key, u.id)
  from users u, notification_schedules s
  where u.id = p_user and s.key = p_schedule
$$;

-- ---------------------------------------------------------------------
-- Default report templates: end-of-day check-out and midday check
-- ---------------------------------------------------------------------
insert into report_templates (key, title, kind, feature_key, reminder_count) values
  ('checkout', 'گزارش پایان روز', 'checkout', 'daily_checkout', 2),
  ('midday', 'بررسی میان‌روز', 'midday', 'midday_check', 0);

insert into report_questions (template_id, key, sort_order, text, type, required, options, rules, allow_other)
select t.id, q.key, q.sort_order, q.text, q.type, q.required, q.options::jsonb, q.rules::jsonb, q.allow_other
from report_templates t
join (values
  ('checkout', 'overall', 1, 'امروز وضعیت فعالیت‌های شما چگونه بود؟', 'single', true,
   '[{"value":"all_done","label":"تمام وظایف انجام شد"},{"value":"partial","label":"بخشی از وظایف انجام شد"},{"value":"none_done","label":"وظایف انجام نشد"},{"value":"no_tasks","label":"امروز وظیفه‌ای نداشتم"}]',
   '[{"when":"all_done","goto":"need_help"},{"when":"no_tasks","goto":"need_help"}]', false),
  ('checkout', 'tasks', 2, 'وضعیت وظایف باز خود را مشخص کن.', 'task_review', false, '[]', '[]', false),
  ('checkout', 'reason', 3, 'مهم‌ترین دلیل انجام نشدن فعالیت‌ها چه بود؟', 'single', true,
   '[{"value":"time","label":"کمبود زمان"},{"value":"dependency","label":"وابستگی به سایر اعضا"},{"value":"approval","label":"تأیید نشدن توسط مدیر"},{"value":"technical","label":"مشکل فنی"},{"value":"priority","label":"تغییر اولویت"},{"value":"resources","label":"کمبود منابع"},{"value":"other","label":"سایر"}]',
   '[]', true),
  ('checkout', 'need_help', 4, 'آیا برای ادامه فعالیت به تصمیم یا کمک مدیر نیاز داری؟', 'yes_no', true, '[]',
   '[{"when":"no","goto":"end"}]', false),
  ('checkout', 'help_text', 5, 'به‌طور خلاصه بنویس به چه کمکی نیاز داری.', 'text', true, '[]', '[]', false),
  ('midday', 'status', 1, 'کارهای امروز چطور پیش می‌رود؟', 'single', true,
   '[{"value":"on_track","label":"طبق برنامه پیش می‌روم"},{"value":"done","label":"فعالیت تکمیل شده است"},{"value":"delayed","label":"با تأخیر مواجه شده‌ام"},{"value":"need_approval","label":"نیازمند تأیید مدیر هستم"},{"value":"blocked","label":"مانع اجرایی دارم"}]',
   '[{"when":"on_track","goto":"end"},{"when":"done","goto":"end"}]', false),
  ('midday', 'detail', 2, 'توضیح کوتاه بده تا مدیر در جریان باشد.', 'text', false, '[]', '[]', false)
) as q(tkey, key, sort_order, text, type, required, options, rules, allow_other) on q.tkey = t.key;

-- ---------------------------------------------------------------------
-- RLS for the new tables
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'holidays','content_types','campaigns','campaign_members','campaign_platforms','workflow_stages',
    'content_items','content_platforms','content_workflow_steps','publication_records','tasks',
    'task_collaborators','task_dependencies','blockers','time_change_requests','report_templates',
    'report_questions','daily_reports','report_responses','warmup_deliveries','notification_schedules',
    'schedule_overrides','notification_templates','notification_jobs','alert_rules','bot_sessions'
  ] loop
    execute format('alter table %I enable row level security', t);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema public from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on all tables in schema public from authenticated';
  end if;
end $$;
