create index if not exists care_facts_source_id_idx on public.care_facts (source_id);
create index if not exists care_facts_supersedes_id_idx on public.care_facts (supersedes_id) where supersedes_id is not null;
create index if not exists guardrail_events_source_id_idx on public.guardrail_events (source_id) where source_id is not null;