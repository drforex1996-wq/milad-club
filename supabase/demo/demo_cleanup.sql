-- Removes the optional demo data loaded by demo_data.sql.
begin;
delete from content_platforms where content_id in (select id from content_items where title like '[دمو]%');
delete from tasks where title like '[دمو]%';
delete from content_items where title like '[دمو]%';
delete from users where full_name like '[دمو]%';
delete from job_titles where title like '[دمو]%';
commit;
