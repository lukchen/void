import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { Catalog } from '../catalog/service.js'
import { changeRecords } from '../db/schema.js'
import { notifyChange } from '../events/notify.js'
import { idColumn, resolveTable, tenantIdColumn, toColumnValues, toPatch } from './registry.js'
import { type ProposeInput, proposeInput } from './schemas.js'

type Database = NodePgDatabase<Record<string, unknown>>
type Operation = 'create' | 'update' | 'undo'
type ChangeRecord = typeof changeRecords.$inferSelect

export class WriterError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WriterError'
  }
}

function assertInserted<T>(row: T | undefined): T {
  if (!row) throw new Error('insert returned no row')
  return row
}

// Rule 4 ("raw files... never mutate") and the Provenance service's own
// comment (src/provenance/service.ts — "deliberately no delete method"):
// both entity types are insert-only. Registering them in `writeRegistry`
// (item 3.1) makes the generic `update_<entity_type>` tool technically
// reach them unless this is checked — a hardcoded set here, not a catalog
// flag, since exactly two entity types need it today; generalize into
// catalog data if a third ever does.
const IMMUTABLE_ENTITY_TYPES = new Set(['raw_file', 'provenance'])

// The one path every writer — kernel, AI, and later, user-composed
// blocks — goes through (rule 8, rule 9). Risk tiers come from the
// catalog (src/catalog/core-entities.ts), never from an `if` in here:
// this class only reads what the catalog says and records what happened.
//
// `table as any` appears a few times below. That's deliberate: this is
// the one place core-table typing is meant to be erased, so the same
// four operations work for any of the nine entity types in the registry
// without nine near-identical copies of this class.
export class Writer {
  constructor(
    private readonly db: Database,
    private readonly tenantId: string,
    private readonly catalog: Catalog,
  ) {}

  async propose(input: ProposeInput): Promise<ChangeRecord> {
    const parsed = proposeInput.parse(input)
    if (parsed.operation === 'update' && IMMUTABLE_ENTITY_TYPES.has(parsed.entityTypeKey)) {
      throw new WriterError(
        `"${parsed.entityTypeKey}" rows are never mutated (rule 4/9) — store a new row with "supersedes_id" pointing at this one instead`,
      )
    }

    // Item 3.17: a retried call with the same key returns the change
    // record the first call already made, rather than creating a second
    // one — the partial unique index (writer-schema.ts) is what actually
    // prevents a race between two concurrent retries; this check is just
    // what makes a normal (non-racing) retry idempotent without erroring.
    if (parsed.idempotencyKey) {
      const [existing] = await this.db
        .select()
        .from(changeRecords)
        .where(
          and(
            eq(changeRecords.tenantId, this.tenantId),
            eq(changeRecords.entityTypeKey, parsed.entityTypeKey),
            eq(changeRecords.idempotencyKey, parsed.idempotencyKey),
          ),
        )
        .limit(1)
      if (existing) return existing
    }
    const { riskTier, reasons } = await this.resolveRiskTier(
      parsed.entityTypeKey,
      parsed.operation,
      parsed.patch,
      parsed.lowConfidence ?? false,
    )
    if (riskTier === 'confirm' && parsed.confidenceNote) reasons.push(`caller_note: ${parsed.confidenceNote}`)
    const rowId = parsed.operation === 'create' ? (parsed.rowId ?? randomUUID()) : parsed.rowId

    let previousValues: Record<string, unknown> | null = null
    if (parsed.operation === 'update') {
      previousValues = await this.snapshot(parsed.entityTypeKey, rowId, Object.keys(parsed.patch))
    }

    const autoApprove = riskTier === 'auto'
    const now = new Date()

    let record: ChangeRecord | undefined
    try {
      ;[record] = await this.db
        .insert(changeRecords)
        .values({
          tenantId: this.tenantId,
          entityTypeKey: parsed.entityTypeKey,
          rowId,
          operation: parsed.operation,
          patch: parsed.patch,
          previousValues,
          riskTier,
          riskReasons: reasons.length > 0 ? reasons : null,
          status: autoApprove ? 'approved' : 'pending',
          proposedBy: parsed.proposedBy,
          proposedAt: now,
          decidedBy: autoApprove ? 'system:auto-approve' : null,
          decidedAt: autoApprove ? now : null,
          appliedAt: autoApprove ? now : null,
          idempotencyKey: parsed.idempotencyKey,
        })
        .returning()
    } catch (error) {
      // Item 3.17: two concurrent retries can both pass the check above —
      // the partial unique index is what actually makes this safe; losing
      // that race means the other retry already has the row, so return
      // it instead of surfacing a raw constraint-violation error.
      if (parsed.idempotencyKey && (error as { code?: string }).code === '23505') {
        const [existing] = await this.db
          .select()
          .from(changeRecords)
          .where(
            and(
              eq(changeRecords.tenantId, this.tenantId),
              eq(changeRecords.entityTypeKey, parsed.entityTypeKey),
              eq(changeRecords.idempotencyKey, parsed.idempotencyKey),
            ),
          )
          .limit(1)
        if (existing) return existing
      }
      throw error
    }
    const inserted = assertInserted(record)

    if (autoApprove) {
      await this.apply(parsed.entityTypeKey, parsed.operation, rowId, parsed.patch)
    }

    return inserted
  }

  async approve(changeRecordId: string, decidedBy: string): Promise<ChangeRecord> {
    const record = await this.requireChangeRecord(changeRecordId)
    if (record.status !== 'pending') {
      throw new WriterError(`change record "${changeRecordId}" is "${record.status}", not pending`)
    }

    await this.apply(
      record.entityTypeKey,
      record.operation as 'create' | 'update',
      record.rowId,
      record.patch as Record<string, unknown>,
    )

    const now = new Date()
    const [updated] = await this.db
      .update(changeRecords)
      .set({ status: 'approved', decidedBy, decidedAt: now, appliedAt: now })
      .where(eq(changeRecords.id, changeRecordId))
      .returning()
    return assertInserted(updated)
  }

  async reject(changeRecordId: string, decidedBy: string): Promise<ChangeRecord> {
    const record = await this.requireChangeRecord(changeRecordId)
    if (record.status !== 'pending') {
      throw new WriterError(`change record "${changeRecordId}" is "${record.status}", not pending`)
    }

    const [updated] = await this.db
      .update(changeRecords)
      .set({ status: 'rejected', decidedBy, decidedAt: new Date() })
      .where(eq(changeRecords.id, changeRecordId))
      .returning()
    return assertInserted(updated)
  }

  // Restores the prior value and is itself recorded (rule 9) — a new
  // change record documenting the undo, linked back via `undoes`, so
  // history shows both the original change and its undo.
  async undo(changeRecordId: string, undoneBy: string): Promise<ChangeRecord> {
    const record = await this.requireChangeRecord(changeRecordId)
    if (record.status !== 'approved') {
      throw new WriterError(`change record "${changeRecordId}" is "${record.status}", not approved`)
    }

    const now = new Date()
    let undoPatch: Record<string, unknown>

    if (record.operation === 'create') {
      await this.remove(record.entityTypeKey, record.rowId)
      undoPatch = {}
    } else {
      const previousValues = record.previousValues as Record<string, unknown> | null
      if (!previousValues) throw new WriterError('no previous values recorded to restore')
      await this.apply(record.entityTypeKey, 'update', record.rowId, previousValues)
      undoPatch = previousValues
    }

    await this.db.update(changeRecords).set({ status: 'undone', undoneAt: now }).where(eq(changeRecords.id, changeRecordId))

    const [undoRecord] = await this.db
      .insert(changeRecords)
      .values({
        tenantId: this.tenantId,
        entityTypeKey: record.entityTypeKey,
        rowId: record.rowId,
        operation: 'undo',
        patch: undoPatch,
        previousValues: record.patch,
        riskTier: 'auto',
        status: 'approved',
        proposedBy: undoneBy,
        proposedAt: now,
        decidedBy: undoneBy,
        decidedAt: now,
        appliedAt: now,
        undoes: changeRecordId,
      })
      .returning()
    return assertInserted(undoRecord)
  }

  async history(entityTypeKey: string, rowId: string): Promise<ChangeRecord[]> {
    return this.db
      .select()
      .from(changeRecords)
      .where(
        and(
          eq(changeRecords.tenantId, this.tenantId),
          eq(changeRecords.entityTypeKey, entityTypeKey),
          eq(changeRecords.rowId, rowId),
        ),
      )
      .orderBy(changeRecords.proposedAt)
  }

  // Item 3.4: the catalog's static per-field/per-entity tier (rule 8) and
  // a caller's own per-call "treat this as low-confidence" signal are two
  // independent reasons a write can need confirmation — either is enough,
  // and `lowConfidence` can only ever add `confirm`, never remove the
  // catalog's own `confirm`. `reasons` records which one(s) fired, plus
  // the caller's free-text note if given, so a human reviewing `pending`
  // sees *why* — not just surfaced when the write actually ends up
  // `confirm` (a note on an auto-approved write has nothing to be
  // reviewed against).
  private async resolveRiskTier(
    entityTypeKey: string,
    operation: 'create' | 'update',
    patch: Record<string, unknown>,
    lowConfidence: boolean,
  ): Promise<{ riskTier: 'auto' | 'confirm'; reasons: string[] }> {
    const entityType = await this.catalog.getEntityType(entityTypeKey)
    if (!entityType) throw new WriterError(`catalog has no entity type "${entityTypeKey}"`)

    const catalogSaysConfirm =
      operation === 'create'
        ? entityType.createRiskTier === 'confirm'
        : Object.keys(patch).some((key) => entityType.fields.find((f) => f.key === key)?.riskTier === 'confirm')

    if (!catalogSaysConfirm && !lowConfidence) return { riskTier: 'auto', reasons: [] }

    const reasons: string[] = []
    if (catalogSaysConfirm) reasons.push('catalog_risk_tier')
    if (lowConfidence) reasons.push('caller_flagged_low_confidence')
    return { riskTier: 'confirm', reasons }
  }

  private async snapshot(entityTypeKey: string, rowId: string, keys: string[]): Promise<Record<string, unknown>> {
    const table = resolveTable(entityTypeKey)
    const [row] = await (this.db as any)
      .select()
      .from(table)
      .where(and(eq(tenantIdColumn(table), this.tenantId), eq(idColumn(table), rowId)))
      .limit(1)
    if (!row) throw new WriterError(`no "${entityTypeKey}" row "${rowId}" to snapshot`)
    return toPatch(table, row, keys)
  }

  // Item 3.12: the core-table write and the pg_notify both happen inside
  // one `db.transaction` — if either fails, neither is announced, so a
  // connected browser never refetches on the strength of a write that
  // didn't actually commit.
  private async apply(entityTypeKey: string, operation: Operation, rowId: string, patch: Record<string, unknown>) {
    const table = resolveTable(entityTypeKey)
    const values = toColumnValues(table, patch)

    await this.db.transaction(async (tx) => {
      if (operation === 'create') {
        await (tx as any).insert(table).values({ id: rowId, tenantId: this.tenantId, ...values })
      } else {
        await (tx as any)
          .update(table)
          .set(values)
          .where(and(eq(tenantIdColumn(table), this.tenantId), eq(idColumn(table), rowId)))
      }
      await notifyChange(tx as Database, { tenantId: this.tenantId, entityTypeKey, operation })
    })
  }

  private async remove(entityTypeKey: string, rowId: string) {
    const table = resolveTable(entityTypeKey)
    await this.db.transaction(async (tx) => {
      await (tx as any).delete(table).where(and(eq(tenantIdColumn(table), this.tenantId), eq(idColumn(table), rowId)))
      await notifyChange(tx as Database, { tenantId: this.tenantId, entityTypeKey, operation: 'delete' })
    })
  }

  private async requireChangeRecord(id: string): Promise<ChangeRecord> {
    const [record] = await this.db
      .select()
      .from(changeRecords)
      .where(and(eq(changeRecords.tenantId, this.tenantId), eq(changeRecords.id, id)))
      .limit(1)
    if (!record) throw new WriterError(`change record "${id}" not found`)
    return record
  }
}
