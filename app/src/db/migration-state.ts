import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Pool } from 'pg'

// Item 3.46: the code was updated, but Void has not been started since, so
// its database is still the old one. Said in both languages because it is
// passed on by an AI that may be talking to the owner in either.
export const DATABASE_BEHIND_MESSAGE =
  'Void 已更新，但更新后还没有启动过。请让用户先启动一次 Void（双击桌面上的 Void Restaurant 图标，或 Void 文件夹里的 Start Void.cmd），然后再试一次。刚才的操作没有执行，数据没有变化。\n' +
  'Void was updated but has not been started since. Ask the user to start Void once (double-click "Void Restaurant" on the desktop, or Start Void.cmd in the Void folder), then try again. Nothing was changed by this call.'

export class DatabaseBehindError extends Error {
  constructor() {
    super(DATABASE_BEHIND_MESSAGE)
  }
}

// Resolved from this file, not the working directory: an AI app starts
// src/mcp/stdio.ts from wherever it likes.
const JOURNAL_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle', 'meta', '_journal.json')

export function latestMigration(journalPath: string = JOURNAL_PATH): number {
  const journal = JSON.parse(readFileSync(journalPath, 'utf-8')) as { entries: { when: number }[] }
  return Math.max(0, ...journal.entries.map((entry) => entry.when))
}

// The same comparison drizzle's own migrator makes to decide what is left
// to apply. Only reads: migrating belongs to starting Void, never to an AI.
export async function isDatabaseBehind(pool: Pick<Pool, 'query'>, latest: number): Promise<boolean> {
  const { rows: tables } = await pool.query(`select to_regclass('drizzle.__drizzle_migrations') is not null as present`)
  if (!tables[0]?.present) return true
  const { rows } = await pool.query('select max(created_at) as applied from drizzle.__drizzle_migrations')
  return Number(rows[0]?.applied ?? 0) < latest
}

// The journal is read once, when the process starts, because that is the
// version of the code this process is running. Asked before every call
// until the answer is "up to date", which can't become untrue again.
export function createDatabaseCheck(pool: Pick<Pool, 'query'>, latest: number = latestMigration()): () => Promise<void> {
  let current = false
  return async () => {
    if (current) return
    if (await isDatabaseBehind(pool, latest)) throw new DatabaseBehindError()
    current = true
  }
}
