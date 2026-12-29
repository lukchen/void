// Item 3.10: "API types derived from the existing Zod schemas (rule 2)".
// Request bodies reuse the backend's own Zod schemas directly (not just
// their types) so client-side validation can never drift from what the
// server actually accepts; `import type` on the session shape pulls in
// zero runtime code from the backend.
import { loginInput, setLocaleInput } from '../../../src/auth/schemas.js'
import type { SessionInfo } from '../../../src/auth/session-service.js'
import { setupInput, type SetupInput } from '../../../src/setup/schemas.js'
import {
  addMemberInput,
  createBusinessInput,
  updateBusinessInput,
  updateMemberRoleInput,
  type AddMemberInput,
  type CreateBusinessInput,
  type UpdateBusinessInput,
} from '../../../src/business/schemas.js'
import { bulkIdsInput, reviseInput } from '../../../src/writer/schemas.js'
import type { PriceReview } from '../../../src/blocks/price-review.js'
import type { PriceEffects } from '../../../src/blocks/price-effects.js'
import type { Decision as ServerDecision, DecisionItem as ServerDecisionItem, NeedsYourOk as ServerNeedsYourOk } from '../../../src/writer/decisions.js'

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body: Record<string, unknown> = {},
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
    throw new ApiError(typeof body.error === 'string' ? body.error : `request failed (${response.status})`, response.status, body)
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

// Item 3.18: the first thing the shell asks, before it knows whether to
// show SetupPage (local mode, nothing set up yet) or LoginPage (not local
// mode).
export async function fetchSetupStatus(): Promise<{ localMode: boolean; needsSetup: boolean }> {
  return request('/setup/status')
}

// No session to return — local mode has no cookie to set at all. The
// caller re-fetches /auth/me afterward, which now resolves the owner
// this just created.
export async function setup(input: SetupInput): Promise<void> {
  const parsed = setupInput.parse(input)
  await request('/setup', { method: 'POST', body: JSON.stringify(parsed) })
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
  const { result } = await request<{ result: { rows: StoreRow[] } }>('/tools/search_store', {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify({}),
  })
  return result.rows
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

export interface LocalAiStatus {
  connected: boolean
  lastConnectedAt: string | null
  aiBusiness: { id: string; name: string } | null
}

export async function chooseBusinessForLocalAi(tenantId: string): Promise<void> {
  await request('/settings/local-ai/use-this-business', { method: 'POST', headers: { 'x-tenant-id': tenantId } })
}

export async function getLocalAiStatus(tenantId: string): Promise<LocalAiStatus> {
  return request<LocalAiStatus>('/settings/local-ai/status', { headers: { 'x-tenant-id': tenantId } })
}

export async function connectClaudeDesktop(tenantId: string): Promise<{ configPath: string }> {
  return request<{ configPath: string }>('/settings/local-ai/connect', { method: 'POST', headers: { 'x-tenant-id': tenantId } })
}

export async function disconnectClaudeDesktop(tenantId: string): Promise<void> {
  await request('/settings/local-ai/disconnect', { method: 'POST', headers: { 'x-tenant-id': tenantId } })
}

// Item 3.46
export interface StartupChoice {
  desktopShortcut: boolean
  startWithWindows: boolean
}

export interface StartupStatus extends StartupChoice {
  available: boolean
  canStop: boolean
  answered: boolean
}

export async function getStartup(tenantId: string): Promise<StartupStatus> {
  return request<StartupStatus>('/settings/startup', { headers: { 'x-tenant-id': tenantId } })
}

export async function saveStartup(tenantId: string, choice: StartupChoice): Promise<void> {
  await request('/settings/startup', { method: 'POST', headers: { 'x-tenant-id': tenantId }, body: JSON.stringify(choice) })
}

export async function stopVoid(tenantId: string): Promise<void> {
  await request('/settings/stop', { method: 'POST', headers: { 'x-tenant-id': tenantId } })
}

// Item 3.11's first-run checklist: ">0 rows" for each step, via the same
// generic search_<entity> tools everything else here uses — no new
// endpoint.
export async function hasAnyRows(tenantId: string, entityTypeKey: string): Promise<boolean> {
  const { result } = await request<{ result: { total: number } }>(`/tools/search_${entityTypeKey}`, {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify({ __limit__: 1 }),
  })
  return result.total > 0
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

// What each id on the changes stands for (src/entities/describe.ts).
export type ChangeLabels = Record<string, string>

export async function listChanges(tenantId: string, status?: ChangeRecordRow['status']): Promise<{ changes: ChangeRecordRow[]; labels: ChangeLabels }> {
  const { result } = await request<{ result: { changes: ChangeRecordRow[]; labels: ChangeLabels } }>(`/change-records${status ? `?status=${status}` : ''}`, {
    headers: { 'x-tenant-id': tenantId },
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

// Item 3.33 (src/blocks/price-review.ts).
export type { PriceReview, PriceReviewCell, PriceReviewRow } from '../../../src/blocks/price-review.js'

export async function getPriceReview(tenantId: string): Promise<PriceReview> {
  const { result } = await request<{ result: PriceReview }>('/change-records/first-prices', { headers: { 'x-tenant-id': tenantId } })
  return result
}

export async function approveFirstPrices(tenantId: string, ids: string[]): Promise<BulkDecisionResult[]> {
  const { results } = await request<{ results: BulkDecisionResult[] }>('/change-records/bulk-approve-first-prices', {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify({ ids, confirmed: true }),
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

// Item 3.42 (src/writer/decisions.ts), as JSON carries it.
export type NeedsYourOk = Omit<ServerNeedsYourOk, 'decisions'> & { decisions: Decision[] }
export type Decision = Omit<ServerDecision, 'items'> & { items: DecisionItem[] }
export type DecisionItem = Omit<ServerDecisionItem, 'change'> & { change: ChangeRecordRow }

export type { RecentDecision } from '../../../src/writer/decisions.js'

export async function getNeedsYourOk(tenantId: string): Promise<NeedsYourOk> {
  const { result } = await request<{ result: NeedsYourOk }>('/change-records/decisions', { headers: { 'x-tenant-id': tenantId } })
  return result
}

export async function getPriceEffects(tenantId: string): Promise<PriceEffects> {
  const { result } = await request<{ result: PriceEffects }>('/change-records/price-effects', { headers: { 'x-tenant-id': tenantId } })
  return result
}

export async function reviseChange(tenantId: string, id: string, values: Record<string, string>): Promise<ChangeRecordRow> {
  const { result } = await request<{ result: ChangeRecordRow }>(`/change-records/${id}/revise`, {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify(reviseInput.parse({ values })),
  })
  return result
}

export async function putBackChanges(tenantId: string, ids: string[]): Promise<BulkDecisionResult[]> {
  const { results } = await request<{ results: BulkDecisionResult[] }>('/change-records/put-back', {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify(bulkIdsInput.parse({ ids })),
  })
  return results
}

export async function getChangeHistory(tenantId: string, entityTypeKey: string, rowId: string): Promise<{ changes: ChangeRecordRow[]; labels: ChangeLabels }> {
  const { result, labels } = await request<{ result: ChangeRecordRow[]; labels: ChangeLabels }>(
    `/change-records/history?entity_type_key=${encodeURIComponent(entityTypeKey)}&row_id=${encodeURIComponent(rowId)}`,
    { headers: { 'x-tenant-id': tenantId } },
  )
  return { changes: result, labels }
}

// Item 3.14: "browse and edit data". A field's shape, straight off the
// catalog (rules 3, 10) — the same shape GET /catalog/entity-types and
// Catalog.getEntityType return server-side — is everything the generic
// table/form need to render and validate a newly registered entity type
// with no frontend code change.
export interface BilingualText {
  zh?: string
  en?: string
}

export interface EntityFieldDef {
  key: string
  type: 'string' | 'number' | 'date' | 'boolean' | 'ref' | 'json' | 'binary' | 'array'
  unitKey?: string
  refEntityTypeKey?: string
  required: boolean
  riskTier: 'auto' | 'confirm'
  name: BilingualText
  description: Partial<BilingualText>
}

export interface EntityTypeDef {
  key: string
  name: BilingualText
  description: Partial<BilingualText>
  createRiskTier: 'auto' | 'confirm'
  fields: EntityFieldDef[]
}

export async function listEntityTypeDefs(tenantId: string): Promise<EntityTypeDef[]> {
  const { result } = await request<{ result: EntityTypeDef[] }>('/catalog/entity-types', {
    headers: { 'x-tenant-id': tenantId },
  })
  return result
}

export interface ListEntitiesOptions {
  query?: string
  limit?: number
  offset?: number
  sort?: string
  order?: 'asc' | 'desc'
  // Null finds the rows without a value — the same `?field=` (empty)
  // convention the route itself reads (src/index.ts's `/entities/:type`).
  filters?: Record<string, string | null>
}

export interface ListEntitiesResult {
  rows: Record<string, unknown>[]
  total: number
}

// The human-facing counterpart to search_<entity> (partial match, real
// pagination) — search_<entity> itself keeps its exact-match-by-default
// contract (entities/service.ts).
export async function listEntities(tenantId: string, entityTypeKey: string, options: ListEntitiesOptions = {}): Promise<ListEntitiesResult> {
  const params = new URLSearchParams()
  if (options.query) params.set('q', options.query)
  params.set('limit', String(options.limit ?? 50))
  params.set('offset', String(options.offset ?? 0))
  if (options.sort) params.set('sort', options.sort)
  if (options.order) params.set('order', options.order)
  for (const [key, value] of Object.entries(options.filters ?? {})) params.set(key, value ?? '')

  const { result, total } = await request<{ result: Record<string, unknown>[]; total: number }>(
    `/entities/${encodeURIComponent(entityTypeKey)}?${params.toString()}`,
    { headers: { 'x-tenant-id': tenantId } },
  )
  return { rows: result, total }
}

export async function readEntityRow(tenantId: string, entityTypeKey: string, id: string): Promise<Record<string, unknown> | null> {
  const { result } = await request<{ result: Record<string, unknown> | null }>(`/tools/read_${entityTypeKey}`, {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify({ id }),
  })
  return result
}

// Create/edit forms submit through the same generated create_<entity>/
// update_<entity> tools the AI uses (rule 10) — no parallel write path.
// `id` is the change record's own id (every create/update tool returns
// one, src/tools/execute.ts) — distinct from `rowId`, the entity row it
// affects. Callers that apply instantly (risk tier `auto`) can still be
// undone, through it, via `putBackChanges`.
export interface EntityWriteResult {
  id: string
  rowId: string
  status: string
}

export async function createEntityRow(tenantId: string, entityTypeKey: string, patch: Record<string, unknown>): Promise<EntityWriteResult> {
  const { result } = await request<{ result: EntityWriteResult }>(`/tools/create_${entityTypeKey}`, {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify(patch),
  })
  return result
}

export async function updateEntityRow(tenantId: string, entityTypeKey: string, id: string, patch: Record<string, unknown>): Promise<EntityWriteResult> {
  const { result } = await request<{ result: EntityWriteResult }>(`/tools/update_${entityTypeKey}`, {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify({ id, ...patch }),
  })
  return result
}

export interface ExpandedLine {
  ingredientId: string
  quantity: string
  unit: string
}

export interface ScaledRecipe {
  lines: ExpandedLine[]
  // Lines that could not be scaled, e.g. "to taste".
  missing: MissingCostInput[]
}

// Item 2.3's scaleToYield, for the Recipe detail page's scale-to-quantity
// control — a View can't carry this shape (one scalar result per row).
export async function scaleRecipe(tenantId: string, recipeId: string, quantity: string, unit: string): Promise<ScaledRecipe> {
  const { result, missing } = await request<{ result: ExpandedLine[]; missing: MissingCostInput[] }>(
    `/recipes/${recipeId}/scale?quantity=${encodeURIComponent(quantity)}&unit=${encodeURIComponent(unit)}`,
    { headers: { 'x-tenant-id': tenantId } },
  )
  return { lines: result, missing }
}

// What stops a cost from being computed (src/blocks/missing.ts) — a real
// discriminated union, not a flat shape with every field optional, so
// `gap.kind === 'quote'` narrows away `fromUnit`/`toUnit`/`note` the way
// the backend's own type does.
interface MissingAbout {
  entityTypeKey: 'ingredient' | 'recipe' | 'dish' | 'option_group' | 'option'
  id: string
  name: string
}
export type MissingCostInput =
  | (MissingAbout & { kind: 'quote'; entityTypeKey: 'ingredient' })
  | (MissingAbout & { kind: 'conversion'; fromUnit: string; toUnit: string })
  | (MissingAbout & { kind: 'amount'; note: string })
  | (MissingAbout & { kind: 'recipe'; entityTypeKey: 'dish' })
  | (MissingAbout & { kind: 'choice'; entityTypeKey: 'option_group' })
  | (MissingAbout & { kind: 'swap'; entityTypeKey: 'option' })
  | (MissingAbout & { kind: 'option_amount'; entityTypeKey: 'option' })
  | (MissingAbout & { kind: 'option_price'; entityTypeKey: 'option' })
  | (MissingAbout & { kind: 'dish_price'; entityTypeKey: 'dish' })

export interface CostLine {
  ingredientId: string
  ingredientName: string
  quantity: string
  unit: string
  quoteId: string | null
  quoteUnit: string
  pricePerUnit: string
  lineCost: string
}

export interface CostResult {
  complete: boolean
  // Null unless complete; `costSoFar` is only the known part.
  totalCost: string | null
  costSoFar: string | null
  missing: MissingCostInput[]
  portion: { quantity: string; unit: string } | null
  lines: CostLine[]
}

// Item 2.4's calculateCost, for the Dish detail page's line-by-line cost
// breakdown. With something missing it is marked incomplete (item 3.34).
// src/blocks/dish-choices.ts
export interface DishChoice {
  optionId: string
  quantity?: number
  componentId?: string | null
}

// src/blocks/dish-options.ts
export interface OfferedGroup {
  id: string
  name: string
  min: number
  max: number | null
  allowRepeat: boolean
  componentId: string | null
  dish: string | null
  options: Array<{ id: string; name: string; isDefault: boolean; paused: boolean; extraCost: string | null; missing: MissingCostInput[]; extraPrice: string | null }>
}

// src/blocks/pricing.ts
export interface DishPriceResult {
  complete: boolean
  totalPrice: string | null
  dishPrice: string | null
  missing: MissingCostInput[]
}

// Every question about a dish is asked for one choice; none is the default.
async function askDish<T>(tenantId: string, dishId: string, path: string, choices?: DishChoice[], channelId?: string): Promise<T> {
  const query = new URLSearchParams()
  if (choices && choices.length > 0) query.set('choices', JSON.stringify(choices))
  if (channelId) query.set('channel_id', channelId)
  const { result } = await request<{ result: T }>(`/dishes/${dishId}/${path}?${query}`, { headers: { 'x-tenant-id': tenantId } })
  return result
}

export const getDishCost = (tenantId: string, dishId: string, choices?: DishChoice[]) => askDish<CostResult>(tenantId, dishId, 'cost', choices)
export const getDishPrice = (tenantId: string, dishId: string, choices?: DishChoice[], channelId?: string) => askDish<DishPriceResult>(tenantId, dishId, 'price', choices, channelId)
export const getDishOptions = (tenantId: string, dishId: string, channelId?: string) => askDish<OfferedGroup[]>(tenantId, dishId, 'options', undefined, channelId)

// src/blocks/allergens.ts
export interface DishAllergensResult {
  known: boolean
  derived: Array<{ allergen: string; from: Array<{ id: string; name: string }> }>
  stated: string[]
  onlyDerived: string[]
  onlyStated: string[]
  options: Array<{ optionId: string; name: string; componentId: string | null; allergens: string[] }>
}

export const getDishAllergens = (tenantId: string, dishId: string, choices?: DishChoice[]) => askDish<DishAllergensResult>(tenantId, dishId, 'allergens', choices)

export interface ResolvedProvenance {
  source: 'raw_file' | 'manual'
  rawFile?: { id: string; kind: string; originalName: string; mimeType: string; url: string | null; receivedAt: string }
  locator?: string
  enteredBy?: string
  enteredAt: string
  note?: string
}

export async function getProvenance(tenantId: string, provenanceId: string): Promise<ResolvedProvenance> {
  const { result } = await request<{ result: ResolvedProvenance }>(`/provenance/${provenanceId}`, {
    headers: { 'x-tenant-id': tenantId },
  })
  return result
}

// Fetched as a Blob (not a plain <a href>/<img src>) because the route
// needs the x-tenant-id header and the session cookie, neither of which
// a plain link can send — the caller opens the returned object URL
// itself (e.g. window.open) and revokes it when done.
export async function fetchProvenanceFile(tenantId: string, provenanceId: string): Promise<{ blob: Blob; mimeType: string }> {
  const response = await fetch(`/provenance/${provenanceId}/file`, {
    credentials: 'include',
    headers: { 'x-tenant-id': tenantId },
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new ApiError(typeof body.error === 'string' ? body.error : `request failed (${response.status})`, response.status)
  }
  const blob = await response.blob()
  return { blob, mimeType: response.headers.get('content-type') ?? blob.type }
}

// Item 3.15's Overview page, restructured by item 3.43.
export interface DishCostRow {
  id: string
  nameZh: string | null
  nameEn: string | null
  price: string | null
  complete: boolean
  totalCost: string | null
  costSoFar: string | null
  missing: MissingCostInput[]
  error?: string
}

// One cause, shared by every dish it affects — src/overview/service.ts's
// own comment says why this is grouped rather than one entry per dish.
// `no_recipe` is the one exception: every dish with no recipe at all is
// its own distinct entity, so it is combined into one entry instead of
// one per dish.
export type AttentionGap = (MissingCostInput & { affectedDishIds: string[] }) | { kind: 'no_recipe'; affectedDishIds: string[] }

export interface NeededAttention {
  pendingChanges: number
  dishCosts: DishCostRow[]
  gaps: AttentionGap[]
  unmatchedOrderLines: number
}

export async function getNeededAttention(tenantId: string, storeId?: string): Promise<NeededAttention> {
  const query = storeId ? `?store=${encodeURIComponent(storeId)}` : ''
  const { result } = await request<{ result: NeededAttention }>(`/overview/needed-attention${query}`, {
    headers: { 'x-tenant-id': tenantId },
  })
  return result
}

export interface DataSummaryRow {
  entityTypeKey: string
  count: number
  lastUpdated: string | null
}

export async function getDataSummary(tenantId: string): Promise<DataSummaryRow[]> {
  const { result } = await request<{ result: DataSummaryRow[] }>('/overview/data-summary', {
    headers: { 'x-tenant-id': tenantId },
  })
  return result
}

export interface SystemStatus {
  database: boolean
  jobWorker: boolean
  liveConnection: boolean
  lastFileReceivedAt: string | null
}

export async function getSystemStatus(tenantId: string): Promise<SystemStatus> {
  const { result } = await request<{ result: SystemStatus }>('/overview/system-status', {
    headers: { 'x-tenant-id': tenantId },
  })
  return result
}

// Item 3.52: the slowest recent requests, process-wide — see
// src/lib/request-perf.ts for why this carries no per-tenant data.
export interface SlowRequest {
  method: string
  path: string
  ms: number
  queryCount: number
  at: string
}

export async function getSlowRequests(tenantId: string): Promise<SlowRequest[]> {
  const { result } = await request<{ result: SlowRequest[] }>('/overview/slow-requests', {
    headers: { 'x-tenant-id': tenantId },
  })
  return result
}

export interface SalesTotals {
  orders: number
  itemsSold: string
  grossSales: string
}

export interface SalesByStore extends SalesTotals {
  storeId: string
  storeName: string
  timezone: string
  rangeFrom: string
  rangeTo: string
}

export interface SalesByChannel extends SalesTotals {
  channelId: string
  channelKey: string
}

export interface SalesSummary {
  byStore: SalesByStore[]
  byChannel: SalesByChannel[]
  total: SalesTotals
}

export type SalesRangeOption = 'today' | '7d' | '30d' | 'custom'

export async function getSalesSummary(
  tenantId: string,
  options: { storeId?: string; range: SalesRangeOption; start?: string; end?: string },
): Promise<SalesSummary> {
  const params = new URLSearchParams({ range: options.range })
  if (options.storeId) params.set('store', options.storeId)
  if (options.start) params.set('start', options.start)
  if (options.end) params.set('end', options.end)
  const { result } = await request<{ result: SalesSummary }>(`/overview/sales?${params.toString()}`, {
    headers: { 'x-tenant-id': tenantId },
  })
  return result
}

// Item 3.16's Import page.
export type FileImportStatus = 'waiting' | 'partly_entered' | 'done' | 'has_errors'

export interface ImportFileSummary {
  id: string
  originalName: string
  mimeType: string
  kind: string
  url: string | null
  receivedAt: string
  status: FileImportStatus
  totalRows: number
  pendingCount: number
  failedCount: number
}

export async function getImportFiles(tenantId: string): Promise<ImportFileSummary[]> {
  const { result } = await request<{ result: ImportFileSummary[] }>('/import/files', {
    headers: { 'x-tenant-id': tenantId },
  })
  return result
}

export interface ImportFileRow {
  id: string
  importRunId: string
  entityTypeKey: string
  operation: 'create' | 'update'
  rowIndex: number
  outcome: 'entered' | 'pending' | 'failed'
  rowId: string | null
  error: string | null
  rowData: unknown
  createdRow: Record<string, unknown> | null
}

export interface ImportFileDetail {
  file: { id: string; originalName: string; mimeType: string; kind: string; url: string | null; receivedAt: string; status: FileImportStatus }
  rows: ImportFileRow[]
}

export async function getImportFileDetail(tenantId: string, id: string): Promise<ImportFileDetail> {
  const { result } = await request<{ result: ImportFileDetail }>(`/import/files/${id}`, {
    headers: { 'x-tenant-id': tenantId },
  })
  return result
}

export async function fetchImportFileContent(tenantId: string, id: string): Promise<{ blob: Blob; mimeType: string }> {
  const response = await fetch(`/import/files/${id}/content`, {
    credentials: 'include',
    headers: { 'x-tenant-id': tenantId },
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new ApiError(typeof body.error === 'string' ? body.error : `request failed (${response.status})`, response.status)
  }
  const blob = await response.blob()
  return { blob, mimeType: response.headers.get('content-type') ?? blob.type }
}

export interface DuplicateRawFile {
  id: string
  originalName: string
  receivedAt: string
}

export class DuplicateUploadError extends Error {
  constructor(public readonly duplicate: DuplicateRawFile) {
    super('duplicate')
    this.name = 'DuplicateUploadError'
  }
}

export async function uploadImportFile(
  tenantId: string,
  input: { kind: string; originalName: string; mimeType: string; content: string; force?: boolean },
): Promise<unknown> {
  const response = await fetch('/import/upload', {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json', 'x-tenant-id': tenantId },
    body: JSON.stringify({
      kind: input.kind,
      original_name: input.originalName,
      mime_type: input.mimeType,
      content: input.content,
      force: input.force,
    }),
  })
  const body = await response.json().catch(() => ({}))
  if (response.status === 409 && body.duplicate) throw new DuplicateUploadError(body.duplicate as DuplicateRawFile)
  if (!response.ok) {
    throw new ApiError(typeof body.error === 'string' ? body.error : `request failed (${response.status})`, response.status)
  }
  return body.result
}

export async function retryImportRow(tenantId: string, fileId: string, importRunRowId: string): Promise<unknown> {
  const { result } = await request<{ result: unknown }>(`/import/files/${fileId}/retry-row`, {
    method: 'POST',
    headers: { 'x-tenant-id': tenantId },
    body: JSON.stringify({ import_run_row_id: importRunRowId }),
  })
  return result
}
