Applied: **yes**, to project `workout` (`oedlzfikkkznukdhchir`, region eu-west-1) on 2026-12-09, twice, so
the idempotent path is proven. Later changes: paste into the SQL editor and run, or `supabase link
--project-ref oedlzfikkkznukdhchir` once, then `supabase db push`.
`programs` = one row per program and `sessions` = one row per finished session, both keyed `(user_id, id)`, `data` holding the existing app shape, readable only by `user_id = auth.uid()`.
`conflicts` = append-only archive of each row a server-side write replaced (C4, kept 30 days by policy not by cron — sweep by hand: `delete from conflicts where replaced_at < now() - interval '30 days';`).
