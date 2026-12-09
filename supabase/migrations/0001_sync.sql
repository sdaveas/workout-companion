-- 0001_sync.sql — sync schema (stage 2)
--
-- Shapes are fixed by docs/designs/sync/00-mission.md. Row content lives in `data`
-- (the existing Program.raw / SessionRow shape); this file only adds identity,
-- timestamps and access rules.
--
-- Idempotent: safe to paste into the SQL editor more than once.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- One row per program. `name` is lifted out of `data` only so listings do not
-- need to parse jsonb.
create table if not exists public.programs (
  user_id    uuid        not null default auth.uid(),
  id         text        not null,
  name       text,
  data       jsonb       not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- One row per finished (or abandoned) session. `started_at` is epoch millis,
-- lifted out of `data` so ordering is an index scan, not a jsonb cast.
create table if not exists public.sessions (
  user_id    uuid        not null default auth.uid(),
  id         text        not null,
  started_at bigint      not null,
  data       jsonb       not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- Append-only archive of rows that were overwritten on the server (C4).
-- No primary key: the same row id may be replaced more than once, and every
-- version is worth keeping.
create table if not exists public.conflicts (
  user_id     uuid        not null default auth.uid(),
  table_name  text        not null,
  id          text        not null,
  data        jsonb       not null,
  replaced_at timestamptz not null default now()
);

create index if not exists sessions_user_started_idx
  on public.sessions (user_id, started_at desc);

create index if not exists conflicts_lookup_idx
  on public.conflicts (user_id, table_name, id, replaced_at desc);

-- ---------------------------------------------------------------------------
-- updated_at is the server's clock, never the client's (C4, "later server-
-- timestamped write wins"). One shared function, one trigger per synced table.
-- A client-supplied updated_at is simply overwritten, so it cannot be forged.
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- C4 conflict archive. A trigger is the only place that fires for every writer,
-- including the upsert (`insert ... on conflict do update`) path: that lands as
-- a real UPDATE, so the version being replaced is captured here before the new
-- one wins. OLD is untouched by set_updated_at, so the archived row keeps the
-- timestamp it actually had.
--
-- Retention: 30 days is a promise, not a scheduled job. Nothing deletes these
-- rows automatically; a manual sweep is expected (see README).
-- ---------------------------------------------------------------------------

create or replace function public.archive_conflict()
returns trigger
language plpgsql
as $$
begin
  insert into public.conflicts (user_id, table_name, id, data, replaced_at)
  values (old.user_id, tg_table_name, old.id, old.data, now());
  return new;
end;
$$;

drop trigger if exists programs_set_updated_at on public.programs;
create trigger programs_set_updated_at
  before insert or update on public.programs
  for each row execute function public.set_updated_at();

drop trigger if exists sessions_set_updated_at on public.sessions;
create trigger sessions_set_updated_at
  before insert or update on public.sessions
  for each row execute function public.set_updated_at();

drop trigger if exists programs_archive_conflict on public.programs;
create trigger programs_archive_conflict
  before update on public.programs
  for each row execute function public.archive_conflict();

drop trigger if exists sessions_archive_conflict on public.sessions;
create trigger sessions_archive_conflict
  before update on public.sessions
  for each row execute function public.archive_conflict();

-- ---------------------------------------------------------------------------
-- RLS (C7). auth.uid() is wrapped in (select ...) so Postgres evaluates it once
-- per statement instead of once per row. `with check` on insert and update is
-- what stops a row being written under someone else's user_id; the USING clause
-- alone would not.
-- ---------------------------------------------------------------------------

alter table public.programs  enable row level security;
alter table public.sessions  enable row level security;
alter table public.conflicts enable row level security;

-- Supabase already grants this via the public schema's default privileges;
-- repeating it is idempotent and keeps the file self-sufficient. Grants alone
-- expose nothing — RLS below is the gate.
grant select, insert, update, delete
  on public.programs, public.sessions, public.conflicts
  to authenticated;

drop policy if exists "programs_select_own" on public.programs;
drop policy if exists "programs_insert_own" on public.programs;
drop policy if exists "programs_update_own" on public.programs;
drop policy if exists "programs_delete_own" on public.programs;
drop policy if exists "sessions_select_own" on public.sessions;
drop policy if exists "sessions_insert_own" on public.sessions;
drop policy if exists "sessions_update_own" on public.sessions;
drop policy if exists "sessions_delete_own" on public.sessions;
drop policy if exists "conflicts_select_own" on public.conflicts;
drop policy if exists "conflicts_insert_own" on public.conflicts;
drop policy if exists "conflicts_update_own" on public.conflicts;
drop policy if exists "conflicts_delete_own" on public.conflicts;

create policy "programs_select_own" on public.programs
  for select using (user_id = (select auth.uid()));

create policy "programs_insert_own" on public.programs
  for insert with check (user_id = (select auth.uid()));

create policy "programs_update_own" on public.programs
  for update using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "programs_delete_own" on public.programs
  for delete using (user_id = (select auth.uid()));

create policy "sessions_select_own" on public.sessions
  for select using (user_id = (select auth.uid()));

create policy "sessions_insert_own" on public.sessions
  for insert with check (user_id = (select auth.uid()));

create policy "sessions_update_own" on public.sessions
  for update using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "sessions_delete_own" on public.sessions
  for delete using (user_id = (select auth.uid()));

create policy "conflicts_select_own" on public.conflicts
  for select using (user_id = (select auth.uid()));

create policy "conflicts_insert_own" on public.conflicts
  for insert with check (user_id = (select auth.uid()));

create policy "conflicts_update_own" on public.conflicts
  for update using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "conflicts_delete_own" on public.conflicts
  for delete using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- C6 teams-ready, with nothing to re-author later.
--
-- A teams release adds exactly two tables and touches none of the above:
--
--   teams(id text primary key, name text, owner_id uuid not null
--         default auth.uid(), created_at timestamptz not null default now())
--   team_members(team_id text not null references teams(id) on delete cascade,
--                user_id uuid not null default auth.uid(),
--                role text not null default 'member',
--                primary key (team_id, user_id))
--
-- Why the existing rows survive: every row here already carries `user_id`, and
-- so does every membership. Widening access is therefore one extra policy per
-- table, no column added and no data rewritten, e.g.
--
--   create policy "programs_select_team" on public.programs
--     for select using (
--       user_id in (select user_id from team_members
--                   where team_id in (select team_id from team_members
--                                     where user_id = (select auth.uid())))
--     );
--
-- Policies are permissive and OR'd together, so that sits alongside
-- "programs_select_own" rather than replacing it. The sync client keeps sending
-- the same rows with the same ids and the same `on conflict` key: the pk is
-- (user_id, id), which stays correct because a member writes their own copy
-- under their own user_id. Sharing rows between users would need a different
-- key (team_id, id) — that is the one thing this shape deliberately does not
-- pre-build, and the reason C6 says "new tables and policies", not "new PK".
-- Do not create teams/team_members now.
-- ---------------------------------------------------------------------------
