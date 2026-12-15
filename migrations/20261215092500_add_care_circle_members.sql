-- Multi-caregiver Care Circles: members, expiring invite links, role-based RLS,
-- and HIPAA waiver enforcement on join.

-- 1. Allow 'care_circle_join' scope in waiver_consents
alter table public.waiver_consents
  drop constraint if exists waiver_consents_scope_check;

alter table public.waiver_consents
  add constraint waiver_consents_scope_check
  check (scope in ('account_signup', 'care_circle_create', 'care_circle_join'));

-- 2. Care circle members table
create table public.care_circle_members (
  id                 uuid primary key default gen_random_uuid(),
  circle_id          uuid not null references public.care_circles(id) on delete cascade,
  user_id            text not null references auth."user"(id) on delete cascade,
  email              text not null default '',
  display_name       text not null default '',
  role               text not null check (role in ('owner', 'primary_caregiver', 'contributor', 'viewer')),
  invited_by         text references auth."user"(id) on delete set null,
  waiver_version     text,
  waiver_accepted_at timestamptz,
  joined_at          timestamptz not null default now(),
  unique (circle_id, user_id)
);

create index care_circle_members_user_idx
  on public.care_circle_members (user_id, circle_id);
create index care_circle_members_invited_by_idx
  on public.care_circle_members (invited_by) where invited_by is not null;

-- 3. Care circle invites table (one-time expiring invite links managed by owners)
create table public.care_circle_invites (
  id            uuid primary key default gen_random_uuid(),
  circle_id     uuid not null references public.care_circles(id) on delete cascade,
  created_by    text not null default auth.uid() references auth."user"(id) on delete cascade,
  invite_code   text not null unique default replace(gen_random_uuid()::text, '-', ''),
  invitee_label text not null default '',
  role          text not null check (role in ('primary_caregiver', 'contributor', 'viewer')),
  expires_at    timestamptz not null default (now() + interval '7 days'),
  revoked_at    timestamptz,
  claimed_by    text references auth."user"(id) on delete set null,
  claimed_at    timestamptz,
  created_at    timestamptz not null default now()
);

create index care_circle_invites_circle_idx
  on public.care_circle_invites (circle_id, created_at desc);
create index care_circle_invites_created_by_idx
  on public.care_circle_invites (created_by);
create index care_circle_invites_claimed_by_idx
  on public.care_circle_invites (claimed_by) where claimed_by is not null;

-- 4. Backfill existing circles so every existing owner has an 'owner' membership row
insert into public.care_circle_members (
  circle_id,
  user_id,
  email,
  display_name,
  role,
  waiver_version,
  waiver_accepted_at,
  joined_at
)
select
  c.id,
  c.owner_id,
  coalesce(u.email, ''),
  coalesce(nullif(trim(u.name), ''), split_part(coalesce(u.email, ''), '@', 1), 'Circle Owner'),
  'owner',
  wc.waiver_version,
  wc.accepted_at,
  c.created_at
from public.care_circles c
left join auth."user" u on u.id = c.owner_id
left join lateral (
  select w.waiver_version, w.accepted_at
  from public.waiver_consents w
  where w.circle_id = c.id and w.owner_id = c.owner_id
  order by w.accepted_at desc
  limit 1
) wc on true
on conflict (circle_id, user_id) do nothing;

-- 5. Automatically add the circle owner to care_circle_members on circle creation
create function public.add_circle_owner_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  u_email text;
  u_name  text;
begin
  select coalesce(u.email, ''), coalesce(nullif(trim(u.name), ''), split_part(coalesce(u.email, ''), '@', 1), 'Circle Owner')
    into u_email, u_name
    from auth."user" u
   where u.id = new.owner_id;

  insert into public.care_circle_members (
    circle_id,
    user_id,
    email,
    display_name,
    role,
    joined_at
  )
  values (
    new.id,
    new.owner_id,
    coalesce(u_email, ''),
    coalesce(u_name, 'Circle Owner'),
    'owner',
    new.created_at
  )
  on conflict (circle_id, user_id) do nothing;

  return new;
end;
$$;

create trigger trg_care_circles_add_owner_member
  after insert on public.care_circles
  for each row execute function public.add_circle_owner_membership();

-- Sync owner waiver acceptance onto their care_circle_members row when logged
create function public.sync_member_waiver_consent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.circle_id is not null then
    update public.care_circle_members
       set waiver_version = new.waiver_version,
           waiver_accepted_at = new.accepted_at
     where circle_id = new.circle_id
       and user_id = new.owner_id;
  end if;
  return new;
end;
$$;

create trigger trg_waiver_consents_sync_member
  after insert on public.waiver_consents
  for each row execute function public.sync_member_waiver_consent();

-- 6. Private schema SECURITY DEFINER membership helpers (not exposed over /rest/rpc;
--    prevents 42P17 RLS recursion and runs once per statement)
create schema if not exists private;

create function private.my_circle_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select circle_id
  from public.care_circle_members
  where user_id = (select auth.uid())
$$;

create function private.my_owned_circle_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select circle_id
  from public.care_circle_members
  where user_id = (select auth.uid())
    and role = 'owner'
$$;

create function private.my_writable_circle_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select circle_id
  from public.care_circle_members
  where user_id = (select auth.uid())
    and role in ('owner', 'primary_caregiver', 'contributor')
$$;

create function private.my_verifying_circle_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select circle_id
  from public.care_circle_members
  where user_id = (select auth.uid())
    and role in ('owner', 'primary_caregiver')
$$;

grant usage on schema private to authenticated;
grant execute on function private.my_circle_ids() to authenticated;
grant execute on function private.my_owned_circle_ids() to authenticated;
grant execute on function private.my_writable_circle_ids() to authenticated;
grant execute on function private.my_verifying_circle_ids() to authenticated;

-- 7. Enable RLS and policies on care_circle_members and care_circle_invites
alter table public.care_circle_members enable row level security;

create policy "care_circle_members_select_circle" on public.care_circle_members for select
  to authenticated using (circle_id in (select private.my_circle_ids()));

create policy "care_circle_members_update_owner" on public.care_circle_members for update
  to authenticated
  using (circle_id in (select private.my_owned_circle_ids()) and role <> 'owner')
  with check (
    circle_id in (select private.my_owned_circle_ids())
    and role in ('primary_caregiver', 'contributor', 'viewer')
  );

create policy "care_circle_members_delete_owner_or_self" on public.care_circle_members for delete
  to authenticated
  using (
    (circle_id in (select private.my_owned_circle_ids()) and role <> 'owner')
    or (user_id = (select auth.uid()) and role <> 'owner')
  );

grant select, update, delete on public.care_circle_members to authenticated;

alter table public.care_circle_invites enable row level security;

create policy "care_circle_invites_select_owner" on public.care_circle_invites for select
  to authenticated using (circle_id in (select private.my_owned_circle_ids()));

create policy "care_circle_invites_insert_owner" on public.care_circle_invites for insert
  to authenticated with check (
    created_by = (select auth.uid())
    and circle_id in (select private.my_owned_circle_ids())
  );

create policy "care_circle_invites_update_owner" on public.care_circle_invites for update
  to authenticated
  using (circle_id in (select private.my_owned_circle_ids()))
  with check (circle_id in (select private.my_owned_circle_ids()));

create policy "care_circle_invites_delete_owner" on public.care_circle_invites for delete
  to authenticated using (circle_id in (select private.my_owned_circle_ids()));

grant select, insert, update, delete on public.care_circle_invites to authenticated;

-- 8. Upgrade RLS on existing care tables from owner-only to shared role-based circle membership

-- care_circles: any member can read; only owner can create/update/delete
drop policy if exists "care_circles_select_own" on public.care_circles;
create policy "care_circles_select_member" on public.care_circles for select
  to authenticated using (
    (select auth.uid()) = owner_id
    or id in (select private.my_circle_ids())
  );

-- care_sources: any member can read; owner/primary_caregiver/contributor can insert; owner/primary can update/delete
drop policy if exists "care_sources_select_own" on public.care_sources;
drop policy if exists "care_sources_insert_own" on public.care_sources;
drop policy if exists "care_sources_update_own" on public.care_sources;
drop policy if exists "care_sources_delete_own" on public.care_sources;

create policy "care_sources_select_member" on public.care_sources for select
  to authenticated using (circle_id in (select private.my_circle_ids()));

create policy "care_sources_insert_writable" on public.care_sources for insert
  to authenticated with check (
    (select auth.uid()) = owner_id
    and circle_id in (select private.my_writable_circle_ids())
  );

create policy "care_sources_update_verifying" on public.care_sources for update
  to authenticated
  using (circle_id in (select private.my_verifying_circle_ids()))
  with check (circle_id in (select private.my_verifying_circle_ids()));

create policy "care_sources_delete_owner" on public.care_sources for delete
  to authenticated using (circle_id in (select private.my_owned_circle_ids()));

-- care_facts: any member can read;
--   owner/primary_caregiver can insert/update any status including 'verified' and supersede verified facts;
--   contributors can insert non-verified facts and supersede non-verified facts only;
--   viewers are read-only.
drop policy if exists "care_facts_select_own" on public.care_facts;
drop policy if exists "care_facts_insert_own" on public.care_facts;
drop policy if exists "care_facts_update_own" on public.care_facts;
drop policy if exists "care_facts_delete_own" on public.care_facts;

create policy "care_facts_select_member" on public.care_facts for select
  to authenticated using (circle_id in (select private.my_circle_ids()));

create policy "care_facts_insert_role" on public.care_facts for insert
  to authenticated with check (
    (select auth.uid()) = owner_id
    and (
      circle_id in (select private.my_verifying_circle_ids())
      or (status <> 'verified' and circle_id in (select private.my_writable_circle_ids()))
    )
  );

create policy "care_facts_update_role" on public.care_facts for update
  to authenticated
  using (
    circle_id in (select private.my_verifying_circle_ids())
    or (status <> 'verified' and circle_id in (select private.my_writable_circle_ids()))
  )
  with check (
    circle_id in (select private.my_verifying_circle_ids())
    or (status <> 'verified' and circle_id in (select private.my_writable_circle_ids()))
  );

create policy "care_facts_delete_owner" on public.care_facts for delete
  to authenticated using (circle_id in (select private.my_owned_circle_ids()));

-- handoff_cards: any member can read; writable members can insert/update (also required for stale trigger)
drop policy if exists "handoff_cards_select_own" on public.handoff_cards;
drop policy if exists "handoff_cards_insert_own" on public.handoff_cards;
drop policy if exists "handoff_cards_update_own" on public.handoff_cards;
drop policy if exists "handoff_cards_delete_own" on public.handoff_cards;

create policy "handoff_cards_select_member" on public.handoff_cards for select
  to authenticated using (circle_id in (select private.my_circle_ids()));

create policy "handoff_cards_insert_writable" on public.handoff_cards for insert
  to authenticated with check (
    (select auth.uid()) = owner_id
    and circle_id in (select private.my_writable_circle_ids())
  );

create policy "handoff_cards_update_writable" on public.handoff_cards for update
  to authenticated
  using (circle_id in (select private.my_writable_circle_ids()))
  with check (circle_id in (select private.my_writable_circle_ids()));

create policy "handoff_cards_delete_owner" on public.handoff_cards for delete
  to authenticated using (circle_id in (select private.my_owned_circle_ids()));

-- guardrail_events: any member can read; writable members can log events
drop policy if exists "guardrail_events_select_own" on public.guardrail_events;
drop policy if exists "guardrail_events_insert_own" on public.guardrail_events;
drop policy if exists "guardrail_events_update_own" on public.guardrail_events;
drop policy if exists "guardrail_events_delete_own" on public.guardrail_events;

create policy "guardrail_events_select_member" on public.guardrail_events for select
  to authenticated using (circle_id in (select private.my_circle_ids()));

create policy "guardrail_events_insert_writable" on public.guardrail_events for insert
  to authenticated with check (
    (select auth.uid()) = owner_id
    and circle_id in (select private.my_writable_circle_ids())
  );

create policy "guardrail_events_update_owner" on public.guardrail_events for update
  to authenticated
  using (circle_id in (select private.my_owned_circle_ids()))
  with check (circle_id in (select private.my_owned_circle_ids()));

create policy "guardrail_events_delete_owner" on public.guardrail_events for delete
  to authenticated using (circle_id in (select private.my_owned_circle_ids()));

-- 9. Safe RPC functions for invite preview (anon + authenticated) and invite claim (authenticated only)
create function public.preview_circle_invite(p_invite_code text)
returns table (
  valid           boolean,
  reason          text,
  circle_id       uuid,
  patient_name    text,
  role            text,
  invited_by_name text,
  expires_at      timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  inv record;
begin
  select
    i.circle_id,
    c.patient_name,
    i.role,
    i.expires_at,
    i.revoked_at,
    i.claimed_at,
    coalesce(nullif(trim(u.name), ''), split_part(coalesce(u.email, ''), '@', 1), 'Circle Owner') as inviter_name
  into inv
  from public.care_circle_invites i
  join public.care_circles c on c.id = i.circle_id
  left join auth."user" u on u.id = i.created_by
  where i.invite_code = trim(coalesce(p_invite_code, ''));

  if not found then
    return query select false, 'This invite link was not found.', null::uuid, ''::text, ''::text, ''::text, null::timestamptz;
    return;
  end if;

  if inv.revoked_at is not null then
    return query select false, 'This invite link has been revoked by the circle owner.', null::uuid, ''::text, ''::text, ''::text, inv.expires_at;
    return;
  end if;

  if inv.claimed_at is not null then
    return query select false, 'This invite link has already been used.', null::uuid, ''::text, ''::text, ''::text, inv.expires_at;
    return;
  end if;

  if inv.expires_at < now() then
    return query select false, 'This invite link has expired. Ask the circle owner for a new one.', null::uuid, ''::text, ''::text, ''::text, inv.expires_at;
    return;
  end if;

  return query select
    true,
    ''::text,
    inv.circle_id,
    inv.patient_name,
    inv.role,
    inv.inviter_name,
    inv.expires_at;
end;
$$;

revoke execute on function public.preview_circle_invite(text) from public;
grant execute on function public.preview_circle_invite(text) to anon, authenticated;

create function public.accept_circle_invite(
  p_invite_code text,
  p_waiver_version text,
  p_hipaa_acknowledged boolean,
  p_medical_acknowledged boolean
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

  if not coalesce(p_hipaa_acknowledged, false) or not coalesce(p_medical_acknowledged, false) then
    raise exception 'WAIVER_REQUIRED: You must accept the HIPAA Notice & Liability Waiver before joining.';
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
    false,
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

revoke execute on function public.accept_circle_invite(text, text, boolean, boolean) from public, anon;
grant execute on function public.accept_circle_invite(text, text, boolean, boolean) to authenticated;
