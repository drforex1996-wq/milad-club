-- =====================================================================
-- Phase 4 — management intelligence
-- Stored weekly / monthly reports, per-member metric snapshots,
-- qualitative assessments, monthly schedule and report settings.
-- =====================================================================

create table weekly_reports (
  id            uuid primary key default gen_random_uuid(),
  period_from   date not null,
  period_to     date not null,
  data          jsonb not null,
  generated_at  timestamptz not null default now(),
  generated_by  uuid references users(id),
  unique (period_from, period_to),
  constraint weekly_reports_period check (period_to >= period_from)
);

create table monthly_reports (
  id            uuid primary key default gen_random_uuid(),
  jalali_year   smallint not null,
  jalali_month  smallint not null check (jalali_month between 1 and 12),
  period_from   date not null,
  period_to     date not null,
  data          jsonb not null,
  generated_at  timestamptz not null default now(),
  unique (jalali_year, jalali_month)
);

-- Per-member KPI snapshot for a period (kept for trends; never edited).
create table performance_metrics (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id),
  period_from   date not null,
  period_to     date not null,
  metrics       jsonb not null,
  created_at    timestamptz not null default now(),
  unique (user_id, period_from, period_to)
);

-- Qualitative assessments written by admins.
create table performance_notes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users(id),
  author_id   uuid not null references users(id),
  note        text not null check (char_length(btrim(note)) between 2 and 4000),
  period_from date,
  period_to   date,
  created_at  timestamptz not null default now()
);
create index performance_notes_user_idx on performance_notes (user_id, created_at desc);

insert into notification_schedules (key, name_fa, feature_key, audience, default_time, days, reminder_count) values
  ('monthly_report', 'گزارش مدیریتی ماهانه', 'monthly_report', 'admins', '09:00', null, 0)
on conflict (key) do nothing;

insert into system_settings (key, value) values
  ('weekly_report_period', '{"length_days":6}'),
  ('weekly_report_admin_ids', '[]'),
  ('performance_composite', '{"enabled":false,"weights":{"on_time":30,"reporting":20,"quality":30,"calendar":20}}')
on conflict (key) do nothing;

do $$
declare t text;
begin
  foreach t in array array['weekly_reports','monthly_reports','performance_metrics','performance_notes'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on all tables in schema public from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on all tables in schema public from authenticated'; end if;
end $$;
