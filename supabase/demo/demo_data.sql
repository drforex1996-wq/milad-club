-- OPTIONAL DEMO DATA — only for a separate test/staging project, never production.
-- Everything is marked with the prefix [دمو] and can be removed with demo_cleanup.sql.
-- Demo members have no Telegram link and no password, so they cannot log in or receive messages.
begin;

do $$ begin
  if exists (select 1 from users where full_name like '[دمو]%') then raise exception 'Demo data already loaded.'; end if;
end $$;

insert into job_titles (title) values ('[دمو] Content Creator'), ('[دمو] Graphic Designer'), ('[دمو] Social Media Manager');

insert into users (full_name, role, job_title_id)
select v.name, 'TEAM_MEMBER', (select id from job_titles where title = v.title and deleted_at is null)
  from (values ('[دمو] سارا محتوانویس', '[دمو] Content Creator'), ('[دمو] علی طراح', '[دمو] Graphic Designer'), ('[دمو] مریم ادمین شبکه‌ها', '[دمو] Social Media Manager')) v(name, title);

insert into content_items (title, publish_date, scenario, caption, stage, producer_id, designer_id, publisher_id)
select '[دمو] ' || t.title, (now() at time zone 'Asia/Tehran')::date + t.d, 'سناریوی نمونه', 'کپشن نمونه برای ' || t.title, 'production',
       (select id from users where full_name = '[دمو] سارا محتوانویس'),
       (select id from users where full_name = '[دمو] علی طراح'),
       (select id from users where full_name = '[دمو] مریم ادمین شبکه‌ها')
  from (values ('معرفی محصول هفته', 0), ('پشت صحنه انبار', 1), ('نکات خرید', 2)) t(title, d);

insert into content_platforms (content_id, platform_id)
select c.id, p.id from content_items c cross join platforms p
 where c.title like '[دمو]%' and p.key in ('instagram', 'bale');

insert into tasks (title, assignee_id, deadline, priority, estimated_hours)
select '[دمو] ' || t.title, (select id from users where full_name = t.who), now() + make_interval(days => t.d), t.pr, t.h
  from (values ('طراحی بنر', '[دمو] علی طراح', 1, 'high', 3), ('نوشتن کپشن‌ها', '[دمو] سارا محتوانویس', 2, 'normal', 2)) t(title, who, d, pr, h);

commit;
