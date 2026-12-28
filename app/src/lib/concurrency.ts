// Runs `fn` over `items` with at most `limit` in flight at once, preserving
// result order. Item 3.43: costing 49 dishes one at a time took 3-13 s on
// the real data — almost entirely round trips to Postgres, not CPU work —
// so overlapping them is the fix, not reducing how many queries each dish
// makes.
export async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  async function worker(): Promise<void> {
    for (;;) {
      const index = next++
      if (index >= items.length) return
      results[index] = await fn(items[index]!, index)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  return results
}
