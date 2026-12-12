-- Telegram Mini App: members allowed to edit the social media calendar
-- (admins always can). Off by default; set per member in the panel.
alter table users add column can_edit_calendar boolean not null default false;
