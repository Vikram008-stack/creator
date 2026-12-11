-- Optional: let several creators share one email address (e.g. testing with your own inbox).
-- Off by default, so the case rule "duplicate creator email addresses" (condition #20) still rejects
-- the file; when on, duplicates are a warning and the upload goes through.
alter table app_settings add column if not exists allow_shared_creator_emails boolean not null default false;
drop index if exists creators_email_key;
create index if not exists creators_email_idx on creators (lower(email));
