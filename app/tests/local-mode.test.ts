import { describe, expect, test } from 'vitest'
import { computeIsLocalMode, isAllowedLocalRequest } from '../src/local-mode.js'

describe('item 3.18/3.19 — computeIsLocalMode', () => {
  test('loopback HOST and a loopback database is local mode', () => {
    expect(computeIsLocalMode('127.0.0.1', 'postgres://postgres:postgres@127.0.0.1:5432/void')).toBe(true)
    expect(computeIsLocalMode('localhost', 'postgres://postgres:postgres@localhost:5432/void')).toBe(true)
  })

  test('a non-loopback HOST is never local mode, even with a local database', () => {
    expect(computeIsLocalMode('0.0.0.0', 'postgres://postgres:postgres@127.0.0.1:5432/void')).toBe(false)
  })

  test('a non-loopback database is never local mode, even with a loopback HOST', () => {
    expect(computeIsLocalMode('127.0.0.1', 'postgres://user:pass@db.example.com:5432/void')).toBe(false)
  })

  test('an unparseable database URL is treated as not local', () => {
    expect(computeIsLocalMode('127.0.0.1', 'not a url')).toBe(false)
  })
})

describe('item 3.18 — isAllowedLocalRequest', () => {
  test('accepts a loopback Host with no Origin at all', () => {
    expect(isAllowedLocalRequest('localhost:3000', undefined)).toBe(true)
    expect(isAllowedLocalRequest('127.0.0.1:3000', undefined)).toBe(true)
  })

  test('accepts a loopback Host with a matching loopback Origin', () => {
    expect(isAllowedLocalRequest('localhost:3000', 'http://localhost:5173')).toBe(true)
  })

  test('rejects a non-loopback Host — e.g. a DNS-rebinding page', () => {
    expect(isAllowedLocalRequest('evil.example.com:3000', undefined)).toBe(false)
  })

  test('rejects a loopback Host with a foreign Origin — a different open tab', () => {
    expect(isAllowedLocalRequest('localhost:3000', 'https://evil.example.com')).toBe(false)
  })

  test('allows a request with neither header at all — e.g. this app\'s own test harness, which never omits Host for a real client', () => {
    expect(isAllowedLocalRequest(undefined, undefined)).toBe(true)
  })
})
