import { describe, expect, test } from 'vitest'
import { LocalAiSetupError, pickLocalAiTenant } from '../src/mcp/local-ai.js'

describe('item 3.19 — pickLocalAiTenant', () => {
  test('no real business yet — refuses with an instructive error', () => {
    expect(() => pickLocalAiTenant([], null)).toThrow(LocalAiSetupError)
  })

  test('exactly one real business — uses it regardless of any chosen preference', () => {
    expect(pickLocalAiTenant(['biz-a'], null)).toBe('biz-a')
    expect(pickLocalAiTenant(['biz-a'], 'biz-a')).toBe('biz-a')
  })

  test('several real businesses, none chosen — refuses with an instructive error', () => {
    expect(() => pickLocalAiTenant(['biz-a', 'biz-b'], null)).toThrow(LocalAiSetupError)
  })

  test('several real businesses, one chosen — uses that one', () => {
    expect(pickLocalAiTenant(['biz-a', 'biz-b'], 'biz-b')).toBe('biz-b')
  })

  test('a chosen business that is not among the owned ones is ignored, not trusted blindly', () => {
    expect(() => pickLocalAiTenant(['biz-a', 'biz-b'], 'biz-unrelated')).toThrow(LocalAiSetupError)
  })
})
