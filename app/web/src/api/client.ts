// Item 3.10: "API types derived from the existing Zod schemas (rule 2)".
// Request bodies reuse the backend's own Zod schemas directly (not just
// their types) so client-side validation can never drift from what the
// server actually accepts; `import type` on the session shape pulls in
// zero runtime code from the backend.
import { loginInput, setLocaleInput } from '../../../src/auth/schemas.js'
import type { SessionInfo } from '../../../src/auth/session-service.js'
import {
  addMemberInput,
  createBusinessInput,
  updateBusinessInput,
  updateMemberRoleInput,
  type AddMemberInput,
  type CreateBusinessInput,
  type UpdateBusinessInput,
} from '../../../src/business/schemas.js'
import { bulkIdsInput } from '../../../src/writer/schemas.js'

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
  address: string | null
  timezone: string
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

// Item 3.11: "add, edit and deactivate stores" reuses the same generic
// create_store/update_store tools (rule 10) rather than a dedicated
// endpoint — "deactivate" is just update_store with active: false.
// create_store is risk-tier 'auto' (business-entities.ts never sets
// createRiskTier), so the Writer applies it immediately and `rowId` on
// the returned change record is the new store's real id.
export interface NewStoreInput {
  name: string
  timezone: string
  address?: string
}

export async function createStore(tenantId: string, input: NewStoreInput): Promise<{ id: string }> {
  const { result } = await request<{ result: { rowId: string } }>('/tools/create_store', {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify(input),
  })
  return { id: result.rowId }
}

export async function updateStore(
  tenantId: string,
  id: string,
  patch: Partial<{ name: string; timezone: string; address: string; active: boolean }>,
): Promise<void> {
  await request('/tools/update_store', {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify({ id, ...patch }),
  })
}

// Item 3.11: "create and edit a business". A new business has no
// x-tenant-id yet — identity-level, like /auth/me — so this is the one
// business/member call with no tenant header.
export async function createBusiness(input: CreateBusinessInput): Promise<{ businessId: string; storeId: string }> {
  const parsed = createBusinessInput.parse(input)
  const { result } = await request<{ result: { businessId: string; storeId: string } }>('/businesses', {
    method: 'POST',
    body: JSON.stringify(parsed),
  })
  return result
}

export interface BusinessDetails {
  id: string
  name: string
  currency: string
  timezone: string
  defaultLanguage: string
}

export async function getBusiness(tenantId: string): Promise<BusinessDetails> {
  const { result } = await request<{ result: BusinessDetails }>('/business', {
    headers: { 'x-tenant-id': tenantId },
  })
  return result
}

export async function updateBusiness(tenantId: string, input: UpdateBusinessInput): Promise<void> {
  const parsed = updateBusinessInput.parse(input)
  await request('/business', {
    method: 'PATCH',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify(parsed),
  })
}

export interface MemberRow {
  userId: string
  email: string
  name: string | null
  role: 'owner' | 'staff'
  createdAt: string
}

export async function listMembers(tenantId: string): Promise<MemberRow[]> {
  const { members } = await request<{ members: MemberRow[] }>('/members', {
    headers: { 'x-tenant-id': tenantId },
  })
  return members
}

export async function addMember(tenantId: string, input: AddMemberInput): Promise<MemberRow> {
  const parsed = addMemberInput.parse(input)
  const { result } = await request<{ result: MemberRow }>('/members', {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify(parsed),
  })
  return result
}

export async function updateMemberRole(tenantId: string, userId: string, role: 'owner' | 'staff'): Promise<void> {
  const parsed = updateMemberRoleInput.parse({ role })
  await request(`/members/${userId}`, {
    method: 'PATCH',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify(parsed),
  })
}

export async function removeMember(tenantId: string, userId: string): Promise<void> {
  await request(`/members/${userId}`, { method: 'DELETE', headers: { 'x-tenant-id': tenantId } })
}

export interface TokenRow {
  id: string
  name: string | null
  createdAt: string
  revokedAt: string | null
  lastUsedAt: string | null
}

export async function listTokens(tenantId: string): Promise<TokenRow[]> {
  const { tokens } = await request<{ tokens: TokenRow[] }>('/tokens', { headers: { 'x-tenant-id': tenantId } })
  return tokens
}

export async function createToken(tenantId: string, name?: string): Promise<{ id: string; token: string }> {
  return request<{ id: string; token: string }>('/tokens', {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify({ name }),
  })
}

export async function revokeToken(tenantId: string, id: string): Promise<void> {
  await request(`/tokens/${id}/revoke`, { method: 'POST', headers: { 'x-tenant-id': tenantId } })
}

// Item 3.11's first-run checklist: ">0 rows" for each step, via the same
// generic search_<entity> tools everything else here uses — no new
// endpoint, and good enough for a yes/no check even though search's
// 100-row cap (flagged in 3.14's backlog text) would matter for anything
// that needed an exact count.
export async function hasAnyRows(tenantId: string, entityTypeKey: string): Promise<boolean> {
  const { result } = await request<{ result: unknown[] }>(`/tools/search_${entityTypeKey}`, {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify({}),
  })
  return result.length > 0
}

// Item 3.13: the pending queue. `patch`/`previousValues` are untyped —
// the shape varies per entity type, same reasoning as `search_<entity>`
// row shapes elsewhere in this file.
export interface ChangeRecordRow {
  id: string
  tenantId: string
  entityTypeKey: string
  rowId: string
  operation: 'create' | 'update' | 'undo'
  patch: Record<string, unknown>
  previousValues: Record<string, unknown> | null
  riskTier: 'auto' | 'confirm'
  riskReasons: string[] | null
  status: 'pending' | 'approved' | 'rejected' | 'undone'
  proposedBy: string
  proposedAt: string
  decidedBy: string | null
  decidedAt: string | null
  appliedAt: string | null
  undoneAt: string | null
  undoes: string | null
  createdAt: string
}

export async function listChanges(
  tenantId: string,
  filters: { status?: ChangeRecordRow['status']; entityTypeKey?: string } = {},
): Promise<ChangeRecordRow[]> {
  const { result } = await request<{ result: ChangeRecordRow[] }>('/tools/list_changes', {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify({ status: filters.status, entity_type_key: filters.entityTypeKey, limit: 200 }),
  })
  return result
}

export async function approveChange(tenantId: string, id: string): Promise<ChangeRecordRow> {
  const { result } = await request<{ result: ChangeRecordRow }>(`/change-records/${id}/approve`, {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
  })
  return result
}

export async function rejectChange(tenantId: string, id: string): Promise<ChangeRecordRow> {
  const { result } = await request<{ result: ChangeRecordRow }>(`/change-records/${id}/reject`, {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
  })
  return result
}

export async function undoChange(tenantId: string, id: string): Promise<ChangeRecordRow> {
  const { result } = await request<{ result: ChangeRecordRow }>(`/change-records/${id}/undo`, {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
  })
  return result
}

export interface BulkDecisionResult {
  id: string
  status: 'ok' | 'error'
  record?: ChangeRecordRow
  error?: string
}

export async function bulkApproveChanges(tenantId: string, ids: string[]): Promise<BulkDecisionResult[]> {
  const parsed = bulkIdsInput.parse({ ids })
  const { results } = await request<{ results: BulkDecisionResult[] }>('/change-records/bulk-approve', {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify(parsed),
  })
  return results
}

export async function bulkRejectChanges(tenantId: string, ids: string[]): Promise<BulkDecisionResult[]> {
  const parsed = bulkIdsInput.parse({ ids })
  const { results } = await request<{ results: BulkDecisionResult[] }>('/change-records/bulk-reject', {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify(parsed),
  })
  return results
}

export async function getChangeHistory(tenantId: string, entityTypeKey: string, rowId: string): Promise<ChangeRecordRow[]> {
  const { result } = await request<{ result: ChangeRecordRow[] }>(
    `/change-records/history?entity_type_key=${encodeURIComponent(entityTypeKey)}&row_id=${encodeURIComponent(rowId)}`,
    { headers: { 'x-tenant-id': tenantId } },
  )
  return result
}
