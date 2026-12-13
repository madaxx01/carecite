-- create carecite ledger
-- CareCite: Quote-Backed Family Caregiver Handoff & Safety Ledger
-- Implements CiteMem provenance invariants directly in AWS Amplify Gen 3 Postgres:
--   1. Verbatim substring quote enforcement (fail-closed BEFORE INSERT trigger)
--   2. Append-only revisioned care facts with caregiver Verify locks
--   3. Atomic STALE invalidation on Shift Handoff / ER cards (AFTER INSERT/UPDATE trigger)
--   4. Strict Row-Level Security (RLS) scoped per authenticated caregiver account

create table public.care_circles (
  id                uuid primary key default gen_random_uuid(),
  owner_id          text not null default auth.uid() references auth."user"(id) on delete cascade,
  patient_name      text not null,
  patient_dob       text not null default '',
  primary_physician text not null default '',
  pharmacy_info     text not null default '',
  emergency_contact text not null default '',
  care_summary      text not null default '',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index care_circles_owner_idx on public.care_circles (owner_id);

alter table public.care_circles enable row level security;

create policy "care_circles_select_own" on public.care_circles for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "care_circles_insert_own" on public.care_circles for insert
  to authenticated with check ((select auth.uid()) = owner_id);
create policy "care_circles_update_own" on public.care_circles for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "care_circles_delete_own" on public.care_circles for delete
  to authenticated using ((select auth.uid()) = owner_id);

grant select, insert, update, delete on public.care_circles to authenticated;

-- Immutable logged source messages (doctor visit notes, portal printouts, caregiver texts, pharmacy labels)
create table public.care_sources (
  id          uuid primary key default gen_random_uuid(),
  circle_id   uuid not null references public.care_circles(id) on delete cascade,
  owner_id    text not null default auth.uid() references auth."user"(id) on delete cascade,
  origin      text not null check (origin in ('doctor_note', 'pharmacy', 'caregiver_text', 'portal_summary', 'discharge')),
  author_name text not null,
  title       text not null default '',
  body        text not null check (char_length(trim(body)) > 0),
  observed_at timestamptz not null default now(),
  created_at  timestamptz not null default now()
);

create index care_sources_owner_idx on public.care_sources (owner_id);
create index care_sources_circle_idx on public.care_sources (circle_id, observed_at desc);

alter table public.care_sources enable row level security;

create policy "care_sources_select_own" on public.care_sources for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "care_sources_insert_own" on public.care_sources for insert
  to authenticated with check ((select auth.uid()) = owner_id);
create policy "care_sources_update_own" on public.care_sources for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "care_sources_delete_own" on public.care_sources for delete
  to authenticated using ((select auth.uid()) = owner_id);

grant select, insert, update, delete on public.care_sources to authenticated;

-- Append-only revisioned care claims backed by mandatory verbatim quotes
create table public.care_facts (
  id             uuid primary key default gen_random_uuid(),
  circle_id      uuid not null references public.care_circles(id) on delete cascade,
  owner_id       text not null default auth.uid() references auth."user"(id) on delete cascade,
  source_id      uuid not null references public.care_sources(id) on delete cascade,
  fact_key       text not null,
  category       text not null check (category in ('medication', 'allergy', 'doctor_order', 'routine', 'symptom')),
  revision       integer not null default 1 check (revision >= 1),
  title          text not null,
  value_text     text not null,
  status         text not null check (status in ('tentative', 'active', 'verified', 'refuted')),
  evidence_quote text not null check (char_length(trim(evidence_quote)) >= 4),
  quote_start    integer not null default 0,
  quote_end      integer not null default 0,
  supersedes_id  uuid references public.care_facts(id),
  is_current     boolean not null default true,
  verified_by    text,
  verified_at    timestamptz,
  created_at     timestamptz not null default now(),
  unique (circle_id, fact_key, revision)
);

create index care_facts_owner_idx on public.care_facts (owner_id);
create index care_facts_circle_current_idx on public.care_facts (circle_id, is_current, category);
create index care_facts_key_idx on public.care_facts (circle_id, fact_key, revision desc);

alter table public.care_facts enable row level security;

create policy "care_facts_select_own" on public.care_facts for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "care_facts_insert_own" on public.care_facts for insert
  to authenticated with check ((select auth.uid()) = owner_id);
create policy "care_facts_update_own" on public.care_facts for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "care_facts_delete_own" on public.care_facts for delete
  to authenticated using ((select auth.uid()) = owner_id);

grant select, insert, update, delete on public.care_facts to authenticated;

-- Printable 1-page Shift Handoff & Emergency Card with atomic staleness tracking
create table public.handoff_cards (
  id                uuid primary key default gen_random_uuid(),
  circle_id         uuid not null unique references public.care_circles(id) on delete cascade,
  owner_id          text not null default auth.uid() references auth."user"(id) on delete cascade,
  summary_text      text not null,
  critical_alerts   jsonb not null default '[]'::jsonb,
  based_on_fact_ids jsonb not null default '[]'::jsonb,
  is_stale          boolean not null default false,
  stale_reason      text,
  model_id          text not null default 'us.amazon.nova-2-lite-v1:0',
  generated_at      timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index handoff_cards_owner_idx on public.handoff_cards (owner_id);

alter table public.handoff_cards enable row level security;

create policy "handoff_cards_select_own" on public.handoff_cards for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "handoff_cards_insert_own" on public.handoff_cards for insert
  to authenticated with check ((select auth.uid()) = owner_id);
create policy "handoff_cards_update_own" on public.handoff_cards for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "handoff_cards_delete_own" on public.handoff_cards for delete
  to authenticated using ((select auth.uid()) = owner_id);

grant select, insert, update, delete on public.handoff_cards to authenticated;

-- Safety & Guardrail Audit Log (blocked hallucinations, verified-lock interceptions, self-repairs)
create table public.guardrail_events (
  id                uuid primary key default gen_random_uuid(),
  circle_id         uuid not null references public.care_circles(id) on delete cascade,
  owner_id          text not null default auth.uid() references auth."user"(id) on delete cascade,
  event_type        text not null check (event_type in ('quote_gate_blocked', 'verified_lock_blocked', 'self_repaired')),
  proposed_fact_key text not null,
  proposed_claim    text not null,
  proposed_quote    text not null default '',
  reason            text not null,
  source_id         uuid references public.care_sources(id) on delete set null,
  created_at        timestamptz not null default now()
);

create index guardrail_events_owner_idx on public.guardrail_events (owner_id);
create index guardrail_events_circle_idx on public.guardrail_events (circle_id, created_at desc);

alter table public.guardrail_events enable row level security;

create policy "guardrail_events_select_own" on public.guardrail_events for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "guardrail_events_insert_own" on public.guardrail_events for insert
  to authenticated with check ((select auth.uid()) = owner_id);
create policy "guardrail_events_update_own" on public.guardrail_events for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "guardrail_events_delete_own" on public.guardrail_events for delete
  to authenticated using ((select auth.uid()) = owner_id);

grant select, insert, update, delete on public.guardrail_events to authenticated;

-- CiteMem Invariant #1 (Database-enforced): Fail-closed verbatim substring quote gate
create function public.enforce_verbatim_quote()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  src_body text;
  src_circle uuid;
  pos integer;
begin
  select s.body, s.circle_id
    into src_body, src_circle
    from public.care_sources s
   where s.id = new.source_id;

  if src_body is null then
    raise exception 'CITEMEM_MISSING_SOURCE: Source % not found', new.source_id;
  end if;

  if src_circle <> new.circle_id then
    raise exception 'CITEMEM_CROSS_CIRCLE_CITATION: Source does not belong to care circle %', new.circle_id;
  end if;

  pos := strpos(src_body, new.evidence_quote);
  if pos = 0 then
    raise exception 'CITEMEM_QUOTE_MISMATCH: Evidence quote must appear verbatim inside source %', new.source_id;
  end if;

  new.quote_start := pos - 1;
  new.quote_end := pos - 1 + char_length(new.evidence_quote);
  return new;
end;
$$;

create trigger trg_care_facts_enforce_quote
  before insert or update of evidence_quote, source_id on public.care_facts
  for each row execute function public.enforce_verbatim_quote();

-- CiteMem Invariant #2 (Database-enforced): Atomic STALE invalidation on Handoff Cards
create function public.mark_handoff_cards_stale()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.handoff_cards
     set is_stale = true,
         stale_reason = new.title || ' (rev ' || new.revision || ', ' || new.status || ') changed',
         updated_at = now()
   where circle_id = new.circle_id;
  return new;
end;
$$;

create trigger trg_care_facts_mark_handoff_stale
  after insert or update of value_text, status, is_current on public.care_facts
  for each row execute function public.mark_handoff_cards_stale();
