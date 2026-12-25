-- Harden CiteMem safety invariants directly at the Postgres layer:
--   1. Lower evidence_quote floor from 4 to 2 chars so exact dosage quotes ("5mg") pass.
--   2. Enforce true care_sources immutability (revoke UPDATE + BEFORE UPDATE guard trigger).
--   3. Enforce Verified Lock + atomic is_current supersede in a SECURITY DEFINER BEFORE INSERT
--      trigger plus a partial unique index guaranteeing at most one current row per (circle_id, fact_key).
--   4. Upgrade mark_handoff_cards_stale() to SECURITY DEFINER and fail loudly if a handoff card
--      exists but zero rows update.
--   5. Require and record caregiver_authority_attested = true in accept_circle_invite().

-- 1. Allow short verbatim dosage quotes (e.g. "5mg", "2g") while still forbidding 1-char noise
alter table public.care_facts
  drop constraint if exists care_facts_evidence_quote_check;

alter table public.care_facts
  add constraint care_facts_evidence_quote_check
  check (char_length(trim(evidence_quote)) >= 2);

-- 2. Make care_sources genuinely immutable (only service-role owner_id reassignment on account
--    deletion is permitted; source body and metadata can never be altered)
drop policy if exists "care_sources_update_verifying" on public.care_sources;
revoke update on public.care_sources from authenticated, anon;

create function public.prevent_care_source_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.body is distinct from old.body
     or new.circle_id is distinct from old.circle_id
     or new.origin is distinct from old.origin
     or new.author_name is distinct from old.author_name
     or new.title is distinct from old.title
     or new.observed_at is distinct from old.observed_at
  then
    raise exception 'CITEMEM_IMMUTABLE_SOURCE: Logged care sources are immutable and cannot be edited after creation.';
  end if;
  return new;
end;
$$;

create trigger trg_care_sources_immutable
  before update on public.care_sources
  for each row execute function public.prevent_care_source_mutation();

-- 3. Deduplicate any legacy duplicate is_current rows (keep highest revision per key) and
--    enforce at most one current fact per (circle_id, lower(fact_key))
with ranked as (
  select
    id,
    row_number() over (
      partition by circle_id, lower(fact_key)
      order by revision desc, created_at desc, id desc
    ) as rn
  from public.care_facts
  where is_current = true
)
update public.care_facts f
   set is_current = false
  from ranked r
 where f.id = r.id
   and r.rn > 1;

create unique index care_facts_one_current_per_key_idx
  on public.care_facts (circle_id, lower(fact_key))
  where is_current = true;

-- Database-enforced Verified Lock + atomic is_current flip on supersede.
-- Named alphabetically after trg_care_facts_enforce_quote so quote validation runs first,
-- then Verified Lock enforcement & prior-row supersede run atomically in the same transaction.
create function public.enforce_verified_lock_and_supersede()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id text;
  is_verifier boolean := false;
  superseded_row record;
  current_row record;
begin
  caller_id := auth.uid();

  if caller_id is not null then
    select exists(
      select 1
        from public.care_circle_members m
       where m.circle_id = new.circle_id
         and m.user_id = caller_id
         and m.role in ('owner', 'primary_caregiver')
    ) into is_verifier;
  else
    -- Service role / migration execution context (no end-user JWT)
    is_verifier := true;
  end if;

  if new.supersedes_id is not null then
    select f.id, f.circle_id, f.fact_key, f.status
      into superseded_row
      from public.care_facts f
     where f.id = new.supersedes_id
       for update;

    if not found then
      raise exception 'CITEMEM_MISSING_SUPERSEDED_FACT: Superseded fact % not found.', new.supersedes_id;
    end if;

    if superseded_row.circle_id <> new.circle_id
       or lower(superseded_row.fact_key) <> lower(new.fact_key)
    then
      raise exception 'CITEMEM_INVALID_SUPERSEDE: Superseded fact % does not match circle or fact_key %.', new.supersedes_id, new.fact_key;
    end if;

    if superseded_row.status = 'verified' and not is_verifier then
      raise exception 'CITEMEM_VERIFIED_LOCK: Only the circle owner or a primary caregiver can supersede a verified care fact (%).', new.fact_key;
    end if;
  end if;

  select f.id, f.status, f.revision
    into current_row
    from public.care_facts f
   where f.circle_id = new.circle_id
     and lower(f.fact_key) = lower(new.fact_key)
     and f.is_current = true
     for update;

  if found then
    if current_row.status = 'verified' and not is_verifier then
      raise exception 'CITEMEM_VERIFIED_LOCK: Only the circle owner or a primary caregiver can supersede a verified care fact (%).', new.fact_key;
    end if;

    if new.is_current then
      new.supersedes_id := coalesce(new.supersedes_id, current_row.id);

      update public.care_facts
         set is_current = false
       where id = current_row.id;
    end if;
  end if;

  return new;
end;
$$;

create trigger trg_care_facts_enforce_supersede
  before insert on public.care_facts
  for each row execute function public.enforce_verified_lock_and_supersede();

-- 4. Upgrade mark_handoff_cards_stale() to SECURITY DEFINER so RLS can never silently drop
--    the STALE transition, and raise an exception if an existing handoff card fails to update.
create or replace function public.mark_handoff_cards_stale()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  card_exists boolean;
  updated_rows integer;
begin
  select exists(
    select 1
      from public.handoff_cards
     where circle_id = new.circle_id
  ) into card_exists;

  if not card_exists then
    return new;
  end if;

  update public.handoff_cards
     set is_stale = true,
         stale_reason = new.title || ' (rev ' || new.revision || ', ' || new.status || ') changed',
         updated_at = now()
   where circle_id = new.circle_id;

  get diagnostics updated_rows = row_count;
  if updated_rows = 0 then
    raise exception 'CITEMEM_STALE_UPDATE_FAILED: Failed to mark handoff card stale for circle %.', new.circle_id;
  end if;

  return new;
end;
$$;

-- 5. Require and persist caregiver_authority_attested on care_circle_join as well as create
alter table public.waiver_consents
  drop constraint if exists waiver_consents_circle_authority_check;

alter table public.waiver_consents
  add constraint waiver_consents_circle_authority_check
  check (
    scope not in ('care_circle_create', 'care_circle_join')
    or (circle_id is not null and caregiver_authority_attested = true)
  ) not valid;

drop function if exists public.accept_circle_invite(text, text, boolean, boolean);

create function public.accept_circle_invite(
  p_invite_code text,
  p_waiver_version text,
  p_hipaa_acknowledged boolean,
  p_medical_acknowledged boolean,
  p_caregiver_authority_attested boolean
)
returns table (
  circle_id      uuid,
  patient_name   text,
  role           text,
  already_member boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id text;
  caller_email text;
  caller_name text;
  inv record;
  existing_role text;
begin
  caller_id := auth.uid();
  if caller_id is null then
    raise exception 'AUTH_REQUIRED: Please sign in before accepting a care circle invite.';
  end if;

  if not coalesce(p_hipaa_acknowledged, false)
     or not coalesce(p_medical_acknowledged, false)
     or not coalesce(p_caregiver_authority_attested, false)
  then
    raise exception 'WAIVER_REQUIRED: You must accept the HIPAA Notice, Liability Waiver, and caregiver permission attestation before joining.';
  end if;

  if char_length(trim(coalesce(p_waiver_version, ''))) = 0 then
    raise exception 'WAIVER_VERSION_REQUIRED: Waiver version is required.';
  end if;

  select i.id, i.circle_id, i.created_by, i.role, i.expires_at, i.revoked_at, i.claimed_at, c.patient_name
    into inv
    from public.care_circle_invites i
    join public.care_circles c on c.id = i.circle_id
   where i.invite_code = trim(coalesce(p_invite_code, ''))
     for update of i;

  if not found then
    raise exception 'INVITE_NOT_FOUND: This invite link is invalid.';
  end if;

  select m.role
    into existing_role
    from public.care_circle_members m
   where m.circle_id = inv.circle_id
     and m.user_id = caller_id;

  if existing_role is not null then
    return query select inv.circle_id, inv.patient_name, existing_role, true;
    return;
  end if;

  if inv.revoked_at is not null then
    raise exception 'INVITE_REVOKED: This invite link was revoked by the circle owner.';
  end if;

  if inv.claimed_at is not null then
    raise exception 'INVITE_CLAIMED: This invite link has already been used.';
  end if;

  if inv.expires_at < now() then
    raise exception 'INVITE_EXPIRED: This invite link has expired.';
  end if;

  select coalesce(u.email, ''), coalesce(nullif(trim(u.name), ''), split_part(coalesce(u.email, ''), '@', 1), 'Caregiver')
    into caller_email, caller_name
    from auth."user" u
   where u.id = caller_id;

  insert into public.care_circle_members (
    circle_id,
    user_id,
    email,
    display_name,
    role,
    invited_by,
    waiver_version,
    waiver_accepted_at,
    joined_at
  )
  values (
    inv.circle_id,
    caller_id,
    coalesce(caller_email, ''),
    coalesce(caller_name, 'Caregiver'),
    inv.role,
    inv.created_by,
    trim(p_waiver_version),
    now(),
    now()
  );

  insert into public.waiver_consents (
    owner_id,
    circle_id,
    scope,
    waiver_version,
    hipaa_non_covered_acknowledged,
    caregiver_authority_attested,
    medical_disclaimer_acknowledged,
    accepted_at
  )
  values (
    caller_id,
    inv.circle_id,
    'care_circle_join',
    trim(p_waiver_version),
    true,
    true,
    true,
    now()
  );

  update public.care_circle_invites
     set claimed_by = caller_id,
         claimed_at = now()
   where id = inv.id;

  return query select inv.circle_id, inv.patient_name, inv.role, false;
end;
$$;

revoke execute on function public.accept_circle_invite(text, text, boolean, boolean, boolean) from public, anon;
grant execute on function public.accept_circle_invite(text, text, boolean, boolean, boolean) to authenticated;
