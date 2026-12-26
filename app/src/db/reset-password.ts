import { eq } from 'drizzle-orm'
import { hashPassword } from '../auth/password.js'
import { users } from './business-schema.js'
import { db, pool } from './client.js'

// `npm run user:reset-password -- --email=owner@example.com --password=...`
//
// Item 3.9: "no public sign-up and no password-reset email in v1... the
// first owner comes from 3.6's command, which also resets a password" —
// this is that reset path. No token, no email: whoever can run this has
// already reached the database, same trust level 3.6's create-business
// script assumes.
function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {}
  for (const arg of argv) {
    if (!arg.startsWith('--')) continue
    const eq = arg.indexOf('=')
    if (eq === -1) continue
    args[arg.slice(2, eq)] = arg.slice(eq + 1)
  }
  return args
}

function requireArg(args: Record<string, string>, key: string): string {
  const value = args[key]
  if (!value) {
    console.error(`Missing required --${key}`)
    console.error('Usage: npm run user:reset-password -- --email=<email> --password=<new password>')
    process.exit(1)
  }
  return value
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const email = requireArg(args, 'email')
  const password = requireArg(args, 'password')

  const [updated] = await db
    .update(users)
    .set({ passwordHash: hashPassword(password) })
    .where(eq(users.email, email))
    .returning({ id: users.id })

  if (!updated) {
    console.error(`No user with email "${email}"`)
    process.exit(1)
  }
  console.log(`Password reset for ${email} (user ${updated.id})`)
}

await main()
await pool.end()
