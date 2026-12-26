-- FlatBoard — initial schema
-- ============================================================================
-- Tables: flats, flat_members, chores, chore_completions, expenses,
-- expense_shares. Every row belongs to a flat, and Row Level Security makes
-- sure a signed-in user can only ever read or write rows for flats they are
-- a member of.
--
-- Flat creation / joining go through the SECURITY DEFINER functions
-- create_flat() and join_flat() at the bottom: RLS (correctly) prevents a
-- non-member from reading a flat, so a client cannot look a flat up by its
-- join code directly. The functions do the lookup, check the code, and add
-- the membership in one controlled step.
--
-- Run this in the Supabase SQL editor, or with the Supabase CLI:
--   supabase db push        (or: supabase migration up)
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- Tables
-- ----------------------------------------------------------------------------

create table public.flats (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(name) between 1 and 80),
  code       text not null unique
             default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6)),
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.flat_members (
  id          uuid primary key default gen_random_uuid(),
  flat_id     uuid not null references public.flats (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  joined_at   timestamptz not null default now(),
  unique (flat_id, user_id)
);

create table public.chores (
  id          uuid primary key default gen_random_uuid(),
  flat_id     uuid not null references public.flats (id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 120),
  cadence_days int not null default 7 check (cadence_days between 1 and 365),
  created_at  timestamptz not null default now()
);

create table public.chore_completions (
  id           uuid primary key default gen_random_uuid(),
  chore_id     uuid not null references public.chores (id) on delete cascade,
  flat_id      uuid not null references public.flats (id) on delete cascade,
  completed_by uuid not null references auth.users (id) on delete cascade,
  completed_at timestamptz not null default now()
);

create table public.expenses (
  id           uuid primary key default gen_random_uuid(),
  flat_id      uuid not null references public.flats (id) on delete cascade,
  description  text not null check (char_length(description) between 1 and 200),
  amount_cents int not null check (amount_cents > 0),
  paid_by      uuid not null references auth.users (id) on delete cascade,
  created_at   timestamptz not null default now()
);

create table public.expense_shares (
  id          uuid primary key default gen_random_uuid(),
  expense_id  uuid not null references public.expenses (id) on delete cascade,
  flat_id     uuid not null references public.flats (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  share_cents int not null check (share_cents >= 0),
  unique (expense_id, user_id)
);

create index on public.flat_members (flat_id);
create index on public.flat_members (user_id);
create index on public.chores (flat_id);
create index on public.chore_completions (flat_id, completed_at);
create index on public.expenses (flat_id, created_at);
create index on public.expense_shares (flat_id);

-- ----------------------------------------------------------------------------
-- Membership helper (SECURITY DEFINER so policies can check membership
-- without recursively querying flat_members under its own RLS).
-- ----------------------------------------------------------------------------

create or replace function public.is_flat_member(p_flat_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.flat_members
    where flat_id = p_flat_id and user_id = auth.uid()
  );
$$;

-- ----------------------------------------------------------------------------
-- Row Level Security
-- ----------------------------------------------------------------------------

alter table public.flats             enable row level security;
alter table public.flat_members      enable row level security;
alter table public.chores            enable row level security;
alter table public.chore_completions enable row level security;
alter table public.expenses          enable row level security;
alter table public.expense_shares    enable row level security;

-- flats: members can read; the creator can rename/delete their own flat.
create policy "members can read their flats"
  on public.flats for select
  using (public.is_flat_member(id) or created_by = auth.uid());

create policy "creators can update their flats"
  on public.flats for update
  using (created_by = auth.uid())
  with check (created_by = auth.uid());

create policy "creators can delete their flats"
  on public.flats for delete
  using (created_by = auth.uid());

-- flat_members: members of a flat can see its member list. Direct inserts are
-- intentionally not allowed — membership is granted only by create_flat /
-- join_flat below. A member can remove themselves.
create policy "members can read the member list"
  on public.flat_members for select
  using (public.is_flat_member(flat_id));

create policy "members can leave a flat"
  on public.flat_members for delete
  using (user_id = auth.uid());

-- chores: full access for members of the flat.
create policy "members can read chores"
  on public.chores for select
  using (public.is_flat_member(flat_id));

create policy "members can add chores"
  on public.chores for insert
  with check (public.is_flat_member(flat_id));

create policy "members can update chores"
  on public.chores for update
  using (public.is_flat_member(flat_id))
  with check (public.is_flat_member(flat_id));

create policy "members can delete chores"
  on public.chores for delete
  using (public.is_flat_member(flat_id));

-- chore_completions: members can read; you can only complete as yourself.
create policy "members can read completions"
  on public.chore_completions for select
  using (public.is_flat_member(flat_id));

create policy "members can complete chores as themselves"
  on public.chore_completions for insert
  with check (public.is_flat_member(flat_id) and completed_by = auth.uid());

-- expenses: members can read; you can only record expenses you paid.
create policy "members can read expenses"
  on public.expenses for select
  using (public.is_flat_member(flat_id));

create policy "members can add expenses they paid"
  on public.expenses for insert
  with check (public.is_flat_member(flat_id) and paid_by = auth.uid());

create policy "payer can delete their expenses"
  on public.expenses for delete
  using (paid_by = auth.uid());

-- expense_shares: members can read; shares can be added for an expense in a
-- flat the caller belongs to.
create policy "members can read shares"
  on public.expense_shares for select
  using (public.is_flat_member(flat_id));

create policy "members can add shares"
  on public.expense_shares for insert
  with check (public.is_flat_member(flat_id));

-- ----------------------------------------------------------------------------
-- Create / join flows (SECURITY DEFINER — see header note)
-- ----------------------------------------------------------------------------

create or replace function public.create_flat(p_name text, p_display_name text)
returns public.flats
language plpgsql
security definer
set search_path = public
as $$
declare
  v_flat public.flats;
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;

  insert into public.flats (name, created_by)
  values (p_name, auth.uid())
  returning * into v_flat;

  insert into public.flat_members (flat_id, user_id, display_name)
  values (v_flat.id, auth.uid(), p_display_name);

  return v_flat;
end;
$$;

create or replace function public.join_flat(p_code text, p_display_name text)
returns public.flats
language plpgsql
security definer
set search_path = public
as $$
declare
  v_flat public.flats;
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;

  select * into v_flat
  from public.flats
  where code = upper(trim(p_code));

  if v_flat.id is null then
    raise exception 'no flat found with that code';
  end if;

  insert into public.flat_members (flat_id, user_id, display_name)
  values (v_flat.id, auth.uid(), p_display_name)
  on conflict (flat_id, user_id) do nothing;

  return v_flat;
end;
$$;

-- ----------------------------------------------------------------------------
-- Realtime: stream board changes to subscribed clients.
-- ----------------------------------------------------------------------------

alter publication supabase_realtime add table public.chores;
alter publication supabase_realtime add table public.chore_completions;
alter publication supabase_realtime add table public.expenses;

-- ----------------------------------------------------------------------------
-- Optional local seed (for `supabase start` + `supabase db reset` demos).
--
-- The UUIDs below are placeholders: create two users in your local Supabase
-- Auth (Dashboard -> Authentication -> Add user) and either use these exact
-- ids or replace them. On a hosted project, prefer signing up through the app
-- and using the flat code flow instead of seeding by hand.
-- ----------------------------------------------------------------------------

-- insert into public.flats (id, name, code, created_by) values
--   ('11111111-1111-1111-1111-111111111111', 'Demo Flat', 'DEMO42',
--    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
-- insert into public.flat_members (flat_id, user_id, display_name) values
--   ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Alex'),
--   ('11111111-1111-1111-1111-111111111111', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Sam');
-- insert into public.chores (flat_id, title, cadence_days) values
--   ('11111111-1111-1111-1111-111111111111', 'Vacuum the lounge', 7),
--   ('11111111-1111-1111-1111-111111111111', 'Clean the bathroom', 7),
--   ('11111111-1111-1111-1111-111111111111', 'Take out the bins', 3);

-- ----------------------------------------------------------------------------
-- Role grants (required: tables created outside the dashboard's default
-- privileges are not automatically visible to the API roles. RLS above still
-- decides which rows each role can actually see.)
-- ----------------------------------------------------------------------------

grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant select on all tables in schema public to anon;
grant all on all tables in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant select on tables to anon;
