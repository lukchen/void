import { type EntityNames, isUuid, loadEntityNames } from '../entities/names.js'
import { normalizeName, textSimilarity } from '../vector/text-match.js'
import type { EntityTypeRecord, FieldRecord } from '../catalog/service.js'
import { writeRegistry } from '../writer/registry.js'
import { type ToolContext, ToolError } from './execute.js'

const describe = (row: EntityNames) => `${row.label} (${row.hint ?? row.id})`

// The one row a caller means by a name (exact, in any language it has) or
// an id. Never a guess: no match and more than one match are both errors
// that show the candidates.
export function pickByNameOrId(rows: Map<string, EntityNames>, entityTypeKey: string, reference: string): EntityNames {
  if (isUuid(reference)) {
    const row = rows.get(reference)
    if (!row) throw new ToolError(`no ${entityTypeKey} with id ${reference}`)
    return row
  }
  const wanted = normalizeName(reference)
  const matches = [...rows.values()].filter(
    (row) => normalizeName(row.label) === wanted || Object.values(row.names).some((name) => normalizeName(name) === wanted),
  )
  if (matches.length === 1) return matches[0]!
  if (matches.length > 1) {
    throw new ToolError(`"${reference}" matches ${matches.length} ${entityTypeKey} rows — use the id: ${matches.map(describe).join('; ')}`)
  }
  const similar = [...rows.values()]
    .map((row) => ({ row, score: Math.max(0, ...Object.values(row.names).map((name) => textSimilarity(reference, name))) }))
    .filter((entry) => entry.score >= 0.3)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
  const hint = similar.length > 0 ? ` Similar: ${similar.map((entry) => describe(entry.row)).join('; ')}` : ''
  throw new ToolError(`no ${entityTypeKey} is named "${reference}".${hint}`)
}

export async function requireByNameOrId(ctx: ToolContext, entityTypeKey: string, reference: string): Promise<EntityNames> {
  return pickByNameOrId(await loadEntityNames(ctx.db, ctx.tenantId, entityTypeKey), entityTypeKey, reference)
}

// Names in a patch's ref fields, turned into ids.
export async function resolveRefNames(
  ctx: ToolContext,
  entityType: EntityTypeRecord & { fields: FieldRecord[] },
  patch: Record<string, unknown>,
  namesOf = (entityTypeKey: string) => loadEntityNames(ctx.db, ctx.tenantId, entityTypeKey),
): Promise<Record<string, unknown>> {
  const resolved = { ...patch }
  for (const field of entityType.fields) {
    const value = patch[field.key]
    if (field.type !== 'ref' || !field.refEntityTypeKey || !(field.refEntityTypeKey in writeRegistry)) continue
    if (typeof value !== 'string' || isUuid(value)) continue
    resolved[field.key] = pickByNameOrId(await namesOf(field.refEntityTypeKey), field.refEntityTypeKey, value).id
  }
  return resolved
}
