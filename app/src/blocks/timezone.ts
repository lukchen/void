// Item 3.15's Sales block needs to bucket orders into "today"/"last 7
// days"/"last 30 days" in each *store's own* timezone (`stores.timezone`,
// an IANA name) — an order placed just after local midnight must land in
// today's bucket, not get pulled into yesterday's by a naive UTC
// comparison. No date-timezone library added for this (justify any new
// dependency, per CLAUDE.md) — `Intl.DateTimeFormat`, read twice, is
// enough to convert a wall-clock date/time in a given zone into the UTC
// instant it represents.

// First treats the wall-clock time as if it were already UTC (a guess),
// then asks what that guess's instant actually reads as in `timeZone` —
// the gap between the two tells us exactly how far off the guess was.
// This is the standard library-free technique for this conversion; it
// does not resolve the ambiguous hour during a "fall back" DST
// transition, which is an acceptable gap for day-level sales bucketing.
function zonedWallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second)
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  const parts = Object.fromEntries(dtf.formatToParts(new Date(guess)).map((p) => [p.type, p.value]))
  const asIfUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  )
  return new Date(guess - (asIfUtc - guess))
}

// The UTC instant of local midnight, on the calendar day `instant` falls
// on in `timeZone`.
export function startOfDayInZone(instant: Date, timeZone: string): Date {
  const dtf = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const parts = Object.fromEntries(dtf.formatToParts(instant).map((p) => [p.type, p.value]))
  return zonedWallClockToUtc(Number(parts.year), Number(parts.month), Number(parts.day), 0, 0, 0, timeZone)
}

// The UTC instant of local midnight on a given `YYYY-MM-DD` calendar date
// in `timeZone` — for a custom range's own start/end boundaries.
export function dateOnlyToStartOfDayInZone(dateOnly: string, timeZone: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOnly)
  if (!match) throw new Error(`invalid date "${dateOnly}", expected YYYY-MM-DD`)
  const [, year, month, day] = match
  return zonedWallClockToUtc(Number(year), Number(month), Number(day), 0, 0, 0, timeZone)
}

export function addDays(date: Date, days: number): Date {
  const copy = new Date(date.getTime())
  copy.setUTCDate(copy.getUTCDate() + days)
  return copy
}

export type SalesRange =
  | { kind: 'today' }
  | { kind: '7d' }
  | { kind: '30d' }
  | { kind: 'custom'; start: string; end: string }

// `to` is always exclusive — the UTC instant of the start of the day
// *after* the range's last included day, in `timeZone`.
export function resolveRangeBounds(range: SalesRange, timeZone: string, now: Date): { from: Date; to: Date } {
  if (range.kind === 'custom') {
    const from = dateOnlyToStartOfDayInZone(range.start, timeZone)
    const to = addDays(dateOnlyToStartOfDayInZone(range.end, timeZone), 1)
    return { from, to }
  }
  const todayStart = startOfDayInZone(now, timeZone)
  const to = addDays(todayStart, 1)
  if (range.kind === 'today') return { from: todayStart, to }
  if (range.kind === '7d') return { from: addDays(todayStart, -6), to }
  return { from: addDays(todayStart, -29), to }
}
