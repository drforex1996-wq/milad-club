-- =====================================================================
-- Phase 3 — content quality
-- Versions, approval requests and decisions, media references and
-- distribution (Telegram file_id only, no file storage), allowed
-- Telegram groups, quality scoring with weighted criteria, contributors.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Telegram groups the bot was added to; usable only after admin approval.
-- ---------------------------------------------------------------------
create table telegram_groups (
  id          uuid primary key default gen_random_uuid(),
  chat_id     bigint not null unique,
  title       text,
  bot_status  text not null default 'member',
  is_active   boolean not null default false,
  added_by_telegram_id bigint,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger telegram_groups_updated before update on telegram_groups for each row execute function set_updated_at();

-- ---------------------------------------------------------------------
-- Media references: what Telegram returned, never the file itself.
-- ---------------------------------------------------------------------
create table media_references (
  id               uuid primary key default gen_random_uuid(),
  sender_id        uuid not null references users(id),
  file_id          text not null,
  file_unique_id   text not null,
  chat_id          bigint not null,
  message_id       bigint not null,
  media_group_id   text,
  media_type       text not null check (media_type in ('photo', 'video', 'document', 'audio', 'voice', 'animation')),
  file_name        text,
  file_size        bigint,
  mime_type        text,
  caption          text,
  content_id       uuid references content_items(id),
  created_at       timestamptz not null default now(),
  unique (chat_id, message_id)
);
create index media_references_content_idx on media_references (content_id);

-- ---------------------------------------------------------------------
-- Content versions (each submission for review is a version)
-- ---------------------------------------------------------------------
create table content_versions (
  id              uuid primary key default gen_random_uuid(),
  content_id      uuid not null references content_items(id) on delete cascade,
  version_no      integer not null check (version_no >= 1),
  submitted_by    uuid not null references users(id),
  note            text,
  status          text not null default 'submitted'
                  check (status in ('submitted', 'approved', 'changes_requested', 'rejected', 'superseded')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (content_id, version_no)
);
create trigger content_versions_updated before update on content_versions for each row execute function set_updated_at();

create table content_version_media (
  version_id  uuid not null references content_versions(id) on delete cascade,
  media_id    uuid not null references media_references(id),
  sort_order  integer not null default 0,
  primary key (version_id, media_id)
);

-- One open request per version; closed by the first valid decision.
create table approval_requests (
  id                uuid primary key default gen_random_uuid(),
  content_id        uuid not null references content_items(id) on delete cascade,
  version_id        uuid not null unique references content_versions(id) on delete cascade,
  requested_by      uuid not null references users(id),
  requested_at      timestamptz not null default now(),
  status            text not null default 'open' check (status in ('open', 'closed', 'cancelled')),
  decided_at        timestamptz,
  decided_by        uuid references users(id),
  reminders_sent    smallint not null default 0,
  last_reminded_at  timestamptz,
  snoozed_until     timestamptz,
  escalated_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index approval_requests_open_idx on approval_requests (status, requested_at) where status = 'open';
create trigger approval_requests_updated before update on approval_requests for each row execute function set_updated_at();

-- Decisions and comments on a version.
create table approvals (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references approval_requests(id) on delete cascade,
  version_id  uuid not null references content_versions(id) on delete cascade,
  decided_by  uuid not null references users(id),
  decision    text not null check (decision in ('approved', 'changes_requested', 'rejected', 'comment')),
  comment     text,
  created_at  timestamptz not null default now()
);
create index approvals_version_idx on approvals (version_id, created_at);

-- ---------------------------------------------------------------------
-- Media distribution: one draft per sender at a time.
-- ---------------------------------------------------------------------
create table media_distributions (
  id            uuid primary key default gen_random_uuid(),
  sender_id     uuid not null references users(id),
  content_id    uuid references content_items(id),
  version_id    uuid references content_versions(id),
  purpose       text check (purpose in ('distribution', 'approval')),
  audience      jsonb,
  status        text not null default 'draft' check (status in ('draft', 'confirmed', 'done', 'cancelled')),
  prompt_message_id bigint,
  created_at    timestamptz not null default now(),
  confirmed_at  timestamptz,
  updated_at    timestamptz not null default now()
);
create unique index media_distributions_one_draft on media_distributions (sender_id) where status = 'draft';
create trigger media_distributions_updated before update on media_distributions for each row execute function set_updated_at();

create table media_distribution_items (
  distribution_id uuid not null references media_distributions(id) on delete cascade,
  media_id        uuid not null references media_references(id),
  sort_order      integer not null default 0,
  primary key (distribution_id, media_id)
);

create table media_recipients (
  id                uuid primary key default gen_random_uuid(),
  distribution_id   uuid not null references media_distributions(id) on delete cascade,
  user_id           uuid references users(id),
  group_id          uuid references telegram_groups(id),
  status            text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'retrying', 'acknowledged')),
  error             text,
  sent_message_ids  bigint[],
  sent_at           timestamptz,
  acknowledged_at   timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint media_recipient_target check ((user_id is not null) <> (group_id is not null))
);
create unique index media_recipients_user_uq on media_recipients (distribution_id, user_id) where user_id is not null;
create unique index media_recipients_group_uq on media_recipients (distribution_id, group_id) where group_id is not null;
create trigger media_recipients_updated before update on media_recipients for each row execute function set_updated_at();

-- ---------------------------------------------------------------------
-- Quality scoring
-- ---------------------------------------------------------------------
create table scoring_criteria (
  id          uuid primary key default gen_random_uuid(),
  key         text not null unique check (key ~ '^[a-z0-9_]{2,32}$'),
  name        text not null,
  weight      numeric(5, 2) not null default 1 check (weight > 0 and weight <= 100),
  is_active   boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger scoring_criteria_updated before update on scoring_criteria for each row execute function set_updated_at();
insert into scoring_criteria (key, name, sort_order) values
  ('visual', 'کیفیت بصری', 1), ('creativity', 'خلاقیت', 2), ('brand', 'رعایت هویت برند', 3), ('scenario', 'کیفیت سناریو', 4),
  ('editing', 'کیفیت تدوین', 5), ('execution', 'دقت اجرایی', 6), ('brief', 'رعایت Brief', 7), ('on_time', 'تحویل به‌موقع', 8);

-- score: the overall 1–10 score; with criteria it is their weighted average.
create table quality_scores (
  id           uuid primary key default gen_random_uuid(),
  content_id   uuid not null references content_items(id) on delete cascade,
  version_id   uuid references content_versions(id) on delete set null,
  evaluator_id uuid not null references users(id),
  mode         text not null check (mode in ('overall', 'criteria')),
  score        numeric(4, 2) not null check (score >= 1 and score <= 10),
  criteria     jsonb not null default '{}',
  comment      text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index quality_scores_one_per_evaluator on quality_scores (content_id, coalesce(version_id, '00000000-0000-0000-0000-000000000000'::uuid), evaluator_id);
create trigger quality_scores_updated before update on quality_scores for each row execute function set_updated_at();

-- Who made a content item, and their share (for attributing scores and output).
create table content_contributors (
  content_id     uuid not null references content_items(id) on delete cascade,
  user_id        uuid not null references users(id),
  role           text not null check (role in ('producer', 'designer', 'editor', 'publisher', 'other')),
  share_percent  numeric(5, 2) not null check (share_percent > 0 and share_percent <= 100),
  primary key (content_id, user_id, role)
);

-- ---------------------------------------------------------------------
-- Settings and alert rule for approval reminders
-- ---------------------------------------------------------------------
insert into system_settings (key, value) values
  ('approval_reminders', '{"first_after_minutes":60,"interval_minutes":120,"max_count":3,"window_start":"09:00","window_end":"18:00","escalate_after_minutes":480,"stop_after_hours":72}'),
  ('approval_admin_ids', '[]'),
  ('quality_scale_max', '10')
on conflict (key) do nothing;

-- Jobs queued by events use the database clock; a worker may run with a
-- caller-supplied clock (tests, catch-up runs). Due = due by either clock.
create or replace function claim_notification_jobs(p_now timestamptz, p_limit integer)
returns setof notification_jobs language sql as $$
  update notification_jobs j
     set status = 'processing', locked_at = p_now, attempts = attempts + 1
   where j.id in (
     select id from notification_jobs
      where (status = 'pending' and run_at <= greatest(p_now, now()))
         or (status = 'processing' and locked_at < p_now - interval '5 minutes')
      order by run_at
      limit p_limit
      for update skip locked)
  returning j.*
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'telegram_groups','media_references','content_versions','content_version_media','approval_requests','approvals',
    'media_distributions','media_distribution_items','media_recipients','scoring_criteria','quality_scores','content_contributors'
  ] loop
    execute format('alter table %I enable row level security', t);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on all tables in schema public from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on all tables in schema public from authenticated'; end if;
end $$;
