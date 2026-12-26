// Item 3.18: `src/setup/service.ts` needs to recognise the seed script's
// own owner account so a seed-only database doesn't look "already set up"
// (an existing seed business must not block the real setup flow). Pulled
// out of seed-noodlefan.ts so production code never has to import a
// fixture/script file to reach two string constants.

// A fixed, well-known tenant so the seed is idempotent (re-running it wipes
// and rebuilds the same tenant) and so the testing instructions don't need
// a freshly generated id every time.
export const NOODLEFAN_TENANT_ID = '11111111-1111-1111-1111-111111111111'

// Fixed too (item 3.6), so re-running the seed can find and replace the
// same owner row rather than hitting users_email_unique on the second run.
export const NOODLEFAN_OWNER_EMAIL = 'owner@noodlefan.local'
