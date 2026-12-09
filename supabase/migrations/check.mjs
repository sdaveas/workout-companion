// check.mjs — invariant check for 0001_sync.sql.
// No Postgres available locally, so this inspects the SQL instead of running it.
// Exit code 0 = every invariant holds; 1 = something is missing (with the list).
//
//   node supabase/migrations/check.mjs

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const raw = readFileSync(join(here, '0001_sync.sql'), 'utf8')

// Strip comments so a comment can never satisfy a check.
const sql = raw.replace(/--[^\n]*/g, '')

const failures = []
const check = (ok, msg) => {
  if (!ok) failures.push(msg)
}

const table = name =>
  new RegExp(`create\\s+table\\s+if\\s+not\\s+exists\\s+public\\.${name}\\s*\\(`, 'i').test(sql)

// --- the three tables, and the columns the mission fixes ---------------------
for (const t of ['programs', 'sessions', 'conflicts']) {
  check(table(t), `table ${t} is created with "create table if not exists"`)
}

const columns = [
  ['programs', ['user_id uuid', 'id text', 'data jsonb', 'updated_at timestamptz']],
  ['sessions', ['user_id uuid', 'id text', 'started_at bigint', 'data jsonb', 'updated_at timestamptz']],
  ['conflicts', ['user_id uuid', 'table_name text', 'id text', 'data jsonb', 'replaced_at timestamptz']],
]
for (const [t, cols] of columns) {
  const body = sql.match(new RegExp(`create\\s+table\\s+if\\s+not\\s+exists\\s+public\\.${t}\\s*\\(([\\s\\S]*?)\\);`, 'i'))
  if (!body) continue
  const flat = body[1].replace(/\s+/g, ' ')
  for (const c of cols) check(flat.includes(c), `${t} has column "${c}"`)
}

check(/primary\s+key\s*\(\s*user_id\s*,\s*id\s*\)/i.test(sql), 'composite primary key (user_id, id) is declared')

// --- user_id defaults to auth.uid() so the client never sends it -------------
const defaultUid = (sql.match(/user_id\s+uuid\s+not\s+null\s+default\s+auth\.uid\(\)/gi) || []).length
check(defaultUid >= 3, `user_id defaults to auth.uid() on all three tables (found ${defaultUid})`)

// --- server-owned updated_at -------------------------------------------------
check(/create\s+or\s+replace\s+function\s+public\.set_updated_at\s*\(\s*\)/i.test(sql), 'set_updated_at() is defined')
check(/new\.updated_at\s*:=\s*now\(\)/i.test(sql), 'set_updated_at() assigns new.updated_at := now()')
const beforeInsertOrUpdate = (sql.match(/before\s+insert\s+or\s+update\s+on\s+public\.\w+/gi) || [])
check(beforeInsertOrUpdate.length === 2, `updated_at trigger is "before insert or update" on programs and sessions (found ${beforeInsertOrUpdate.length})`)

// --- C4: the replaced row is archived before an update lands -----------------
check(/create\s+or\s+replace\s+function\s+public\.archive_conflict\s*\(\s*\)/i.test(sql), 'archive_conflict() is defined')
check(/insert\s+into\s+public\.conflicts/i.test(sql), 'archive_conflict() inserts into conflicts')
check(/tg_table_name/i.test(sql), 'archive_conflict() records which table was replaced')
const archiveTriggers = (sql.match(/before\s+update\s+on\s+public\.\w+[\s\S]{0,80}?archive_conflict/gi) || [])
check(archiveTriggers.length === 2, `archive trigger is "before update" on programs and sessions (found ${archiveTriggers.length})`)
check(/30\s+days|30-day/i.test(raw), 'the 30-day retention promise is documented')
check(/manual/i.test(raw), 'manual retention sweep is documented (no cron)')

// --- RLS on all three, exactly once each ------------------------------------
const rls = (sql.match(/alter\s+table\s+public\.\w+\s+enable\s+row\s+level\s+security/gi) || [])
check(rls.length === 3, `row level security is enabled exactly three times (found ${rls.length})`)

// --- policies: four verbs per table, with check on insert and update --------
for (const t of ['programs', 'sessions', 'conflicts']) {
  for (const verb of ['select', 'insert', 'update', 'delete']) {
    const re = new RegExp(`create\\s+policy\\s+"\\w+"\\s+on\\s+public\\.${t}\\s+for\\s+${verb}\\b`, 'i')
    check(re.test(sql), `${t}: policy for ${verb}`)
  }
}

const selectPolicies = sql.match(/create\s+policy\s+"\w+"\s+on\s+public\.\w+\s+for\s+select\s+using\s*\(\s*user_id\s*=\s*\(\s*select\s+auth\.uid\(\)\s*\)\s*\)/gi) || []
check(selectPolicies.length === 3, `select policies compare user_id = (select auth.uid()) on all three tables (found ${selectPolicies.length})`)

const withCheck = (sql.match(/with\s+check\s*\(\s*user_id\s*=\s*\(\s*select\s+auth\.uid\(\)\s*\)\s*\)/gi) || []).length
check(withCheck >= 6, `with check guards insert and update on all three tables (found ${withCheck}, need 6)`)

const perRowUid = /user_id\s*=\s*auth\.uid\(\)\s*\)/i.test(sql) || /=\s*auth\.uid\(\)\s*\)\s*(and|;|$)/i.test(sql)
check(!perRowUid, 'auth.uid() is always wrapped in (select ...) for per-statement evaluation')

// --- idempotency -------------------------------------------------------------
const dropPolicies = (sql.match(/drop\s+policy\s+if\s+exists/gi) || []).length
check(dropPolicies >= 12, `drop policy if exists precedes every create policy (found ${dropPolicies}, need 12)`)
const createPolicies = (sql.match(/create\s+policy\s+"/gi) || []).length
check(dropPolicies === createPolicies, `every create policy has a matching drop (${dropPolicies} drops, ${createPolicies} creates)`)
check((sql.match(/drop\s+trigger\s+if\s+exists/gi) || []).length === 4, 'all four triggers use drop trigger if exists')
check(!/create\s+table\s+(?!if\s+not\s+exists)/i.test(sql), 'every create table uses if not exists')
check(!/create\s+(?!or\s+replace\s+)(function)/i.test(sql), 'every function uses create or replace')

// --- C7 / hardening ----------------------------------------------------------
check(!/security\s+definer/i.test(raw), 'no security definer')
check(!/service_role/i.test(raw), 'no service_role reference')

// --- C6: shape reserved, tables not created ---------------------------------
check(/teams/i.test(raw) && /team_members/i.test(raw), 'the future teams tables are documented')
check(!/create\s+table\s+(if\s+not\s+exists\s+)?public\.(teams|team_members)/i.test(sql), 'teams/team_members are NOT created yet')

// --- crude parse sanity: dollar quotes balanced, statements terminated ------
const dollars = (raw.match(/\$\$/g) || []).length
check(dollars % 2 === 0, `$$ blocks are balanced (found ${dollars}, must be even)`)

if (failures.length) {
  console.error(`FAIL 0001_sync.sql — ${failures.length} invariant(s) broken:`)
  for (const f of failures) console.error(`  - ${f}`)
  process.exit(1)
}

console.log(`OK 0001_sync.sql — 3 tables, 3x RLS, ${createPolicies} policies with with-check, 4 triggers, no security definer, teams reserved not created`)
