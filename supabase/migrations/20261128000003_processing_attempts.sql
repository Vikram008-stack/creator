-- Count AI interpretation attempts per inbound message so transient Gemini outages
-- (rate limits / overload) are retried by the job runner before escalating.
alter table email_messages add column if not exists processing_attempts int not null default 0;
