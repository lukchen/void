import { describe, expect, it } from 'vitest'
import { mapWithConcurrency } from '../src/lib/concurrency.js'

describe('mapWithConcurrency', () => {
  it('returns results in input order regardless of completion order', async () => {
    const delays = [30, 10, 20, 0]
    const result = await mapWithConcurrency(delays, 4, (delay, index) => new Promise<number>((resolve) => setTimeout(() => resolve(index), delay)))
    expect(result).toEqual([0, 1, 2, 3])
  })

  it('never runs more than `limit` at once', async () => {
    let inFlight = 0
    let maxInFlight = 0
    const items = Array.from({ length: 12 }, (_, i) => i)
    await mapWithConcurrency(items, 3, async (item) => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight--
      return item
    })
    expect(maxInFlight).toBeLessThanOrEqual(3)
  })

  it('propagates a thrown error, like Promise.all', async () => {
    await expect(
      mapWithConcurrency([1, 2, 3], 2, async (item) => {
        if (item === 2) throw new Error('boom')
        return item
      }),
    ).rejects.toThrow('boom')
  })

  it('handles an empty list and a limit larger than the list', async () => {
    expect(await mapWithConcurrency([], 5, async (x) => x)).toEqual([])
    expect(await mapWithConcurrency([1, 2], 10, async (x) => x * 2)).toEqual([2, 4])
  })
})
