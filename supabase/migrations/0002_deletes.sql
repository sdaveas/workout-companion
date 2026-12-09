-- 0002_deletes.sql — delete tombstones (stage 2, follow-up)
--
-- A row removed on one device has to stay removed: the replica model pulls any
-- server row the device does not hold, so without a record of the delete the next
-- pass would pull the deleted program or session straight back. One tombstone per
-- deleted row, keyed `(user_id, table_name, id)`, read and written by the sync
-- beside `programs` and `sessions`.
--
-- Delete wins over an edit, and there is no undo across devices: the client
-- refuses to pull, push or resurrect a tombstoned key.
--
-- Idempotent: safe to paste into the SQL editor more than once.

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

create table if not exists public.deletes (
  user_id    uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  table_name text        not null check (table_name in ('programs','sessions')),
  id         text        not null,
  deleted_at timestamptz not null default now(),
  primary key (user_id, table_name, id)
);

-- Retention: like `conflicts`, nothing sweeps these rows automatically and a
-- tombstone is not written with a deadline. A manual 30-day sweep is expected
-- (see README); until then a delete is permanent, which is the point.

-- ---------------------------------------------------------------------------
-- RLS (C7), same shape as 0001_sync.sql: auth.uid() wrapped in (select ...) so
-- Postgres evaluates it once per statement, `with check` on insert/update so a
-- row cannot be written under someone else's user_id.
-- ---------------------------------------------------------------------------

alter table public.deletes enable row level security;

grant select, insert, update, delete on public.deletes to authenticated;

drop policy if exists "deletes_select_own" on public.deletes;
drop policy if exists "deletes_insert_own" on public.deletes;
drop policy if exists "deletes_update_own" on public.deletes;
drop policy if exists "deletes_delete_own" on public.deletes;

create policy "deletes_select_own" on public.deletes
  for select using (user_id = (select auth.uid()));

create policy "deletes_insert_own" on public.deletes
  for insert with check (user_id = (select auth.uid()));

create policy "deletes_update_own" on public.deletes
  for update using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "deletes_delete_own" on public.deletes
  for delete using (user_id = (select auth.uid()));
