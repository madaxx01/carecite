-- add waiver_consents table for auditable HIPAA non-covered-entity notice,
-- caregiver authority attestation, and medical disclaimer acknowledgments.

create table public.waiver_consents (
  id                              uuid primary key default gen_random_uuid(),
  owner_id                        text not null default auth.uid() references auth."user"(id) on delete cascade,
  circle_id                       uuid references public.care_circles(id) on delete cascade,
  scope                           text not null check (scope in ('account_signup', 'care_circle_create')),
  waiver_version                  text not null check (char_length(trim(waiver_version)) > 0),
  hipaa_non_covered_acknowledged  boolean not null check (hipaa_non_covered_acknowledged = true),
  caregiver_authority_attested    boolean not null default false,
  medical_disclaimer_acknowledged boolean not null check (medical_disclaimer_acknowledged = true),
  accepted_at                     timestamptz not null default now(),
  constraint waiver_consents_circle_authority_check
    check (scope <> 'care_circle_create' or (circle_id is not null and caregiver_authority_attested = true))
);

create index waiver_consents_owner_idx on public.waiver_consents (owner_id, accepted_at desc);
create index waiver_consents_circle_id_idx on public.waiver_consents (circle_id) where circle_id is not null;

alter table public.waiver_consents enable row level security;

create policy "waiver_consents_select_own" on public.waiver_consents for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "waiver_consents_insert_own" on public.waiver_consents for insert
  to authenticated with check ((select auth.uid()) = owner_id);

-- Append-only audit trail: users can view and insert their own acknowledgments,
-- while account/circle cascade deletes remain handled by FK constraints.
grant select, insert on public.waiver_consents to authenticated;
