import { initialiseBusiness } from '../business/service.js'
import { db, pool } from './client.js'

// `npm run business:create -- --name="粉面王" --timezone=America/New_York
//   --store-name="主店" --owner-email=owner@example.com --owner-password=...`
//
// Item 3.6's command-line wrapper around initialiseBusiness. Flags map
// straight onto InitialiseBusinessInput; anything required that's missing
// fails fast with a usage message rather than a half-created business.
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
    console.error(
      'Usage: npm run business:create -- --name=<business name> --timezone=<IANA tz> ' +
        '--store-name=<first store name> --owner-email=<email> --owner-password=<password> ' +
        '[--currency=USD] [--default-language=zh] [--owner-name=<name>] [--store-timezone=<IANA tz>] [--store-address=<address>]',
    )
    process.exit(1)
  }
  return value
}

async function main() {
  const args = parseArgs(process.argv.slice(2))

  const result = await initialiseBusiness(db, {
    businessName: requireArg(args, 'name'),
    timezone: requireArg(args, 'timezone'),
    storeName: requireArg(args, 'store-name'),
    ownerEmail: requireArg(args, 'owner-email'),
    ownerPassword: requireArg(args, 'owner-password'),
    currency: args.currency,
    defaultLanguage: args['default-language'],
    ownerName: args['owner-name'],
    storeTimezone: args['store-timezone'],
    storeAddress: args['store-address'],
  })

  console.log(`Created business ${result.businessId} with store ${result.storeId} and owner ${result.ownerId}`)
  // Item 3.9: calling the tools now needs a session too — POST
  // /auth/login with the owner's email/password, then send the
  // "x-tenant-id" header alongside the session cookie it sets.
  console.log(`Log in as the owner (POST /auth/login) and send this as the "x-tenant-id" header alongside the session cookie (GET /tools, POST /tools/:name).`)
}

await main()
await pool.end()
