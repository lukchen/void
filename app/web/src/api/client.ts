// Item 3.10: "API types derived from the existing Zod schemas (rule 2)".
// Request bodies reuse the backend's own Zod schemas directly (not just
// their types) so client-side validation can never drift from what the
// server actually accepts; `import type` on the session shape pulls in
// zero runtime code from the backend.
import { loginInput, setLocaleInput } from '../../../src/auth/schemas.js'
import type { SessionInfo } from '../../../src/auth/session-service.js'

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...init.headers },
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new ApiError(typeof body.error === 'string' ? body.error : `request failed (${response.status})`, response.status)
  }
  return body as T
}

export async function login(email: string, password: string): Promise<SessionInfo> {
  const parsed = loginInput.parse({ email, password })
  return request<SessionInfo>('/auth/login', { method: 'POST', body: JSON.stringify(parsed) })
}

export async function fetchMe(): Promise<SessionInfo> {
  return request<SessionInfo>('/auth/me')
}

export async function logout(): Promise<void> {
  await request('/auth/logout', { method: 'POST' })
}

export async function setLocale(locale: 'zh' | 'en'): Promise<void> {
  const parsed = setLocaleInput.parse({ locale })
  await request('/me/locale', { method: 'POST', body: JSON.stringify(parsed) })
}

export interface StoreRow {
  id: string
  name: string
  active: boolean
}

// Item 3.10's store switcher reuses the generic search_store tool
// (item 1.8/3.6) rather than a page-specific endpoint — "features are
// composed, never hardcoded" (rule 10) applies to the web shell too.
export async function listStores(tenantId: string): Promise<StoreRow[]> {
  const { result } = await request<{ result: StoreRow[] }>('/tools/search_store', {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify({}),
  })
  return result
}
