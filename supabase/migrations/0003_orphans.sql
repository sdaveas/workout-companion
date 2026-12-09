-- 0003_orphans.sql — rows leave when the account does
--
-- 0001 created `programs`, `sessions` and `conflicts` with a plain `user_id`, so deleting
-- an account (or any cleanup of auth users) leaves its rows behind forever: nothing
-- references auth.users, nothing cascades. Proven the annoying way — cleaning up a
-- throwaway test user left three program rows with a user id that no longer existed.
--
-- 0002 already declares the foreign key on `deletes`; this brings the other three in
-- line. Orphans are removed first, or the constraint cannot be added.
--
-- Idempotent: safe to paste into the SQL editor more than once.

delete from public.programs  where user_id not in (select id from auth.users);
delete from public.sessions  where user_id not in (select id from auth.users);
delete from public.conflicts where user_id not in (select id from auth.users);
delete from public.deletes   where user_id not in (select id from auth.users);

alter table public.programs drop constraint if exists programs_user_id_fkey;
alter table public.programs
  add constraint programs_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete cascade;

alter table public.sessions drop constraint if exists sessions_user_id_fkey;
alter table public.sessions
  add constraint sessions_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete cascade;

alter table public.conflicts drop constraint if exists conflicts_user_id_fkey;
alter table public.conflicts
  add constraint conflicts_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete cascade;
