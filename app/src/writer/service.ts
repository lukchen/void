import { randomUUID } from 'node:crypto'
import { and, eq, gte, ne } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { DERIVED_FIELDS } from './derived-fields.js'
import { Decimal } from 'decimal.js'
import type { Catalog, FieldRecord } from '../catalog/service.js'
import { changeRecords, provenance } from '../db/schema.js'
import { notifyChange } from '../events/notify.js'
import { idColumn, resolveTable, tenantIdColumn, toColumnValues, toPatch } from './registry.js'
import { type ProposeInput, proposeInput, type ReviseInput } from './schemas.js'

export { requiresIndividualConfirmation } from './individual-confirmation.js'

type Database = NodePgDatabase<Record<string, unknown>>
type Operation = 'create' | 'update' | 'undo'
type ChangeRecord = typeof changeRecords.$inferSelect

export class WriterError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WriterError'
  }
}

// Item 3.13: "show the conflict instead of silently overwriting the
// newer value" — a distinct class from WriterError so callers (the HTTP
// layer) can tell "this input/state is wrong" (400) apart from "this was
// fine when proposed, but the row has moved on since" (409, resolved by
// re-reading and retrying, not by fixing the request).
export class WriterConflictError extends WriterError {
  constructor(message: string) {
    super(message)
    this.name = 'WriterConflictError'
  }
}

function assertInserted<T>(row: T | undefined): T {
  if (!row) throw new Error('insert returned no row')
  return row
}

// Insert-only entity types, and what to do instead of an update. Rule 4
// ("raw files... never mutate") and the Provenance service's own comment
// (src/provenance/service.ts — "deliberately no delete method") for the
// first two; for channel_fee, item 3.38: an edit in place would change
// what past months were charged. Registering them in `writeRegistry`
// makes the generic `update_<entity_type>` tool technically reach them
// unless this is checked. A mistaken row can still be undone.
const INSERT_ONLY: Record<string, string> = {
  raw_file: 'rows are never mutated (rule 4/9) — store a new row with "supersedes_id" pointing at this one instead',
  provenance: 'rows are never mutated (rule 4/9) — store a new row with "supersedes_id" pointing at this one instead',
  channel_fee: 'rows are never changed, so past months keep their rate — create a new row with the date the new rate starts',
}

// Item 3.28: `change_records.patch`/`previous_values` are jsonb, which has
// no date or binary type — a Date went in and an ISO string comes back, a
// Buffer comes back as `{type:'Buffer',data:[...]}`. Everything that reads
// a stored patch (approve, undo, conflict checks) goes through this first,
// by catalog field type, so a timestamp column is handed a Date again.
// Already-typed values pass through, so it is safe on a live patch too.
function hydrateStoredValues(fields: FieldRecord[], values: Record<string, unknown>): Record<string, unknown> {
  const hydrated = { ...values }
  for (const field of fields) {
    const value = hydrated[field.key]
    if (field.type === 'date' && typeof value === 'string') {
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) throw new WriterError(`"${field.key}" is not a readable date: "${value}"`)
      hydrated[field.key] = date
    }
    if (field.type === 'binary') {
      if (typeof value === 'string') hydrated[field.key] = Buffer.from(value, 'base64')
      else if (isSerializedBuffer(value)) hydrated[field.key] = Buffer.from(value.data)
    }
  }
  return hydrated
}

export function isSerializedBuffer(value: unknown): value is { type: 'Buffer'; data: number[] } {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { type?: unknown }).type === 'Buffer' &&
    Array.isArray((value as { data?: unknown }).data)
  )
}

// Both sides are hydrated before this runs. Exact decimals compare by
// value, not spelling ("5" and "5.00" are the same price).
function sameValue(field: FieldRecord | undefined, a: unknown, b: unknown): boolean {
  if (field?.type === 'number' && typeof a === 'string' && typeof b === 'string') return new Decimal(a).equals(b)
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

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
    if (parsed.operation === 'update' && INSERT_ONLY[parsed.entityTypeKey]) {
      throw new WriterError(`"${parsed.entityTypeKey}" ${INSERT_ONLY[parsed.entityTypeKey]}`)
    }

    // Item 3.17: a retried call with the same key returns the change
    // record the first call already made, rather than creating a second
    // one — the partial unique index (writer-schema.ts) is what actually
    // prevents a race between two concurrent retries; this check is just
    // what makes a normal (non-racing) retry idempotent without erroring.
    if (parsed.idempotencyKey) {
      const existing = await this.findByIdempotencyKey(parsed.entityTypeKey, parsed.idempotencyKey)
      if (existing) return existing
    }
    const derived = DERIVED_FIELDS[parsed.entityTypeKey]
    if (derived) {
      const current = parsed.operation === 'update' ? await this.snapshot(this.db, parsed.entityTypeKey, parsed.rowId, derived.reads) : undefined
      parsed.patch = derived.derive(parsed.patch, current)
    }
    const { riskTier, reasons } = await this.resolveRiskTier(
      parsed.entityTypeKey,
      parsed.operation,
      parsed.patch,
      parsed.lowConfidence ?? false,
      parsed.dependsOnPending ?? false,
    )
    if (riskTier === 'confirm' && parsed.confidenceNote) reasons.push(`caller_note: ${parsed.confidenceNote}`)
    const rowId = parsed.operation === 'create' ? (parsed.rowId ?? randomUUID()) : parsed.rowId

    let previousValues: Record<string, unknown> | null = null
    if (parsed.operation === 'update') {
      previousValues = await this.snapshot(this.db, parsed.entityTypeKey, rowId, Object.keys(parsed.patch))
    }

    const autoApprove = riskTier === 'auto'
    const now = new Date()

    try {
      // Item 3.12/3.13: the change-record insert, the core-table write
      // (when auto-approved) and its notify — or, when not auto-approved,
      // the "a new pending change exists" notify — all happen in one
      // transaction, so a connected browser's Pending page never learns
      // about a row that didn't actually commit.
      return await this.db.transaction(async (tx) => {
        const database = tx as Database
        const [record] = await database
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
        const inserted = assertInserted(record)

        if (autoApprove) {
          await this.applyInTx(database, parsed.entityTypeKey, parsed.operation, rowId, parsed.patch)
        } else {
          await notifyChange(database, { tenantId: this.tenantId, entityTypeKey: 'change_record', operation: 'create' })
        }

        return inserted
      })
    } catch (error) {
      // Item 3.17: two concurrent retries can both pass the check above —
      // the partial unique index is what actually makes this safe; losing
      // that race means the other retry already has the row, so return
      // it instead of surfacing a raw constraint-violation error.
      if (parsed.idempotencyKey && (error as { code?: string }).code === '23505') {
        const existing = await this.findByIdempotencyKey(parsed.entityTypeKey, parsed.idempotencyKey)
        if (existing) return existing
      }
      throw error
    }
  }

  // Item 3.13: "applying a change and marking it approved must be one
  // transaction with the change record locked, so a double click or two
  // people cannot apply it twice." `FOR UPDATE` blocks a second concurrent
  // approve() on the same row until the first one commits (or rolls
  // back); the second one then re-reads a status that is no longer
  // "pending" and fails cleanly, instead of re-running `apply`.
  //
  // `check` runs with the record locked, before anything is applied; it
  // throws to refuse. What it finds stays true until the commit.
  async approve(
    changeRecordId: string,
    decidedBy: string,
    check?: (database: Database, record: ChangeRecord) => Promise<void>,
    // Changes decided in one step share this time, which is what makes them
    // one line, undone together, afterwards (item 3.42, decisions.ts).
    now: Date = new Date(),
  ): Promise<ChangeRecord> {
    const fields = await this.fieldsOfChange(changeRecordId)
    return this.db.transaction(async (tx) => {
      const database = tx as Database
      const record = await this.lockChangeRecord(database, changeRecordId)
      if (record.status !== 'pending') {
        throw new WriterError(`change record "${changeRecordId}" is "${record.status}", not pending`)
      }

      await check?.(database, record)

      // Item 3.13: "if the row has changed since the proposal... show the
      // conflict instead of silently overwriting the newer value" — only
      // meaningful for `update` (a `create`'s row doesn't exist until this
      // apply creates it, so nothing to have drifted from).
      if (record.operation === 'update') {
        const previousValues = record.previousValues as Record<string, unknown> | null
        if (previousValues) await this.assertNoConflict(database, record.entityTypeKey, fields, record.rowId, previousValues)
      }

      await this.applyInTx(
        database,
        record.entityTypeKey,
        record.operation as 'create' | 'update',
        record.rowId,
        hydrateStoredValues(fields, record.patch as Record<string, unknown>),
      )

      const [updated] = await database
        .update(changeRecords)
        .set({ status: 'approved', decidedBy, decidedAt: now, appliedAt: now })
        .where(eq(changeRecords.id, changeRecordId))
        .returning()
      await notifyChange(database, { tenantId: this.tenantId, entityTypeKey: 'change_record', operation: 'update' })
      return assertInserted(updated)
    })
  }

  async reject(changeRecordId: string, decidedBy: string, now: Date = new Date()): Promise<ChangeRecord> {
    return this.db.transaction(async (tx) => {
      const database = tx as Database
      const record = await this.lockChangeRecord(database, changeRecordId)
      if (record.status !== 'pending') {
        throw new WriterError(`change record "${changeRecordId}" is "${record.status}", not pending`)
      }

      const [updated] = await database
        .update(changeRecords)
        .set({ status: 'rejected', decidedBy, decidedAt: now })
        .where(eq(changeRecords.id, changeRecordId))
        .returning()
      await notifyChange(database, { tenantId: this.tenantId, entityTypeKey: 'change_record', operation: 'update' })
      return assertInserted(updated)
    })
  }

  // Item 3.47: the AI taking back its own proposal before anyone decides
  // on it — distinct from the owner declining it (`reject`, a decision
  // about the data) and from reversing one already applied (`undo`).
  // Nothing in force changes (rule 8 is never reached), so this needs no
  // confirmation of its own; only who proposed it may withdraw it.
  async withdraw(changeRecordId: string, by: string, now: Date = new Date()): Promise<ChangeRecord> {
    return this.db.transaction(async (tx) => {
      const database = tx as Database
      const record = await this.lockChangeRecord(database, changeRecordId)
      if (record.status !== 'pending') {
        throw new WriterError(`change record "${changeRecordId}" is "${record.status}", not pending`)
      }
      if (record.proposedBy !== by) {
        throw new WriterError(`change record "${changeRecordId}" was not proposed by "${by}"`)
      }

      const [updated] = await database
        .update(changeRecords)
        .set({ status: 'withdrawn', decidedBy: by, decidedAt: now })
        .where(eq(changeRecords.id, changeRecordId))
        .returning()
      await notifyChange(database, { tenantId: this.tenantId, entityTypeKey: 'change_record', operation: 'update' })
      return assertInserted(updated)
    })
  }

  // Restores the prior value and is itself recorded (rule 9) — a new
  // change record documenting the undo, linked back via `undoes`, so
  // history shows both the original change and its undo.
  async undo(changeRecordId: string, undoneBy: string): Promise<ChangeRecord> {
    const fields = await this.fieldsOfChange(changeRecordId)
    return this.db.transaction(async (tx) => {
      const database = tx as Database
      const record = await this.lockChangeRecord(database, changeRecordId)
      return this.undoInTx(database, record, fields, undoneBy)
    })
  }

  // Item 3.42: undoing a decision, not only its effect. The change waits
  // for a decision again, as it was proposed: a refused one simply reopens;
  // a confirmed one is undone, and a copy of it waits.
  async putBack(changeRecordId: string, by: string): Promise<ChangeRecord> {
    const fields = await this.fieldsOfChange(changeRecordId)
    return this.db.transaction(async (tx) => {
      const database = tx as Database
      const record = await this.lockChangeRecord(database, changeRecordId)
      if (record.status === 'rejected') {
        if (await this.wasRevised(database, record)) throw new WriterError(`change record "${changeRecordId}" was corrected, so another one stands in its place`)
        const [reopened] = await database
          .update(changeRecords)
          .set({ status: 'pending', decidedBy: null, decidedAt: null })
          .where(eq(changeRecords.id, changeRecordId))
          .returning()
        await notifyChange(database, { tenantId: this.tenantId, entityTypeKey: 'change_record', operation: 'update' })
        return assertInserted(reopened)
      }
      await this.undoInTx(database, record, fields, by)
      return this.insertPending(database, record, {})
    })
  }

  // Item 3.42: the owner corrects a number before confirming it. What was
  // proposed stays on record as it was, refused; the corrected change waits
  // in its place, with the person who typed it as its source (rule 9).
  async revise(changeRecordId: string, { values }: ReviseInput, by: string, byName: string): Promise<ChangeRecord> {
    const fields = await this.fieldsOfChange(changeRecordId)
    return this.db.transaction(async (tx) => {
      const database = tx as Database
      const record = await this.lockChangeRecord(database, changeRecordId)
      if (record.status !== 'pending') {
        throw new WriterError(`change record "${changeRecordId}" is "${record.status}", not pending`)
      }
      let patch = { ...(record.patch as Record<string, unknown>) }
      for (const [key, value] of Object.entries(values)) {
        if (!(key in patch) || fields.find((field) => field.key === key)?.type !== 'number') {
          throw new WriterError(`"${key}" is not a number this change sets`)
        }
        patch[key] = value
      }
      const derived = DERIVED_FIELDS[record.entityTypeKey]
      if (derived) {
        // What is calculated from a corrected number is calculated again,
        // not compared with what it was.
        for (const key of derived.outputs) if (!(key in values) && derived.reads.some((read) => read in values)) delete patch[key]
        const current = record.operation === 'update' ? await this.snapshot(database, record.entityTypeKey, record.rowId, derived.reads) : undefined
        patch = derived.derive(patch, current)
      }
      if (fields.some((field) => field.key === 'provenance_id')) {
        const [source] = await database.insert(provenance).values({ tenantId: this.tenantId, source: 'manual', enteredBy: byName }).returning({ id: provenance.id })
        patch.provenance_id = assertInserted(source).id
      }

      const now = new Date()
      await database.update(changeRecords).set({ status: 'rejected', decidedBy: by, decidedAt: now }).where(eq(changeRecords.id, changeRecordId))
      return this.insertPending(database, record, { patch, proposedBy: `user:${by}`, proposedAt: now, riskReasons: ['catalog_risk_tier'] })
    })
  }

  // A refused change that another one of the same row took the place of, at
  // that moment, was corrected by revise().
  private async wasRevised(database: Database, record: ChangeRecord): Promise<boolean> {
    const [later] = await database
      .select({ id: changeRecords.id })
      .from(changeRecords)
      .where(
        and(
          eq(changeRecords.tenantId, this.tenantId),
          eq(changeRecords.entityTypeKey, record.entityTypeKey),
          eq(changeRecords.rowId, record.rowId),
          ne(changeRecords.id, record.id),
          gte(changeRecords.proposedAt, record.decidedAt!),
        ),
      )
      .limit(1)
    return later !== undefined
  }

  private async insertPending(database: Database, record: ChangeRecord, changed: Partial<typeof changeRecords.$inferInsert>): Promise<ChangeRecord> {
    const [inserted] = await database
      .insert(changeRecords)
      .values({
        tenantId: this.tenantId,
        entityTypeKey: record.entityTypeKey,
        rowId: record.rowId,
        operation: record.operation,
        patch: record.patch,
        previousValues: record.previousValues,
        riskTier: record.riskTier,
        riskReasons: record.riskReasons,
        status: 'pending',
        proposedBy: record.proposedBy,
        proposedAt: new Date(),
        ...changed,
      })
      .returning()
    await notifyChange(database, { tenantId: this.tenantId, entityTypeKey: 'change_record', operation: 'create' })
    return assertInserted(inserted)
  }

  private async undoInTx(database: Database, record: ChangeRecord, fields: FieldRecord[], undoneBy: string): Promise<ChangeRecord> {
    const changeRecordId = record.id
    if (record.status !== 'approved') {
      throw new WriterError(`change record "${changeRecordId}" is "${record.status}", not approved`)
    }

    // Item 3.13: "undoing an old change after a newer one reports a
    // conflict" — the row must still hold exactly what *this* change set
    // (`record.patch`, true for both `create` and `update`) or something
    // newer has touched it since, and undoing would silently discard
    // that newer value.
    await this.assertNoConflict(database, record.entityTypeKey, fields, record.rowId, record.patch as Record<string, unknown>)

    const now = new Date()
    let undoPatch: Record<string, unknown>

    if (record.operation === 'create') {
      await this.removeInTx(database, record.entityTypeKey, record.rowId)
      undoPatch = {}
    } else {
      const previousValues = record.previousValues as Record<string, unknown> | null
      if (!previousValues) throw new WriterError('no previous values recorded to restore')
      await this.applyInTx(database, record.entityTypeKey, 'update', record.rowId, hydrateStoredValues(fields, previousValues))
      undoPatch = previousValues
    }

    await database.update(changeRecords).set({ status: 'undone', undoneAt: now }).where(eq(changeRecords.id, changeRecordId))

    const [undoRecord] = await database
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
    await notifyChange(database, { tenantId: this.tenantId, entityTypeKey: 'change_record', operation: 'create' })
    return assertInserted(undoRecord)
  }

  // A non-locking read — used by the bulk-approve endpoint (index.ts) to
  // check `requiresIndividualConfirmation` before deciding whether to
  // call `approve` at all. Safe without a lock: `entityTypeKey` and
  // `patch` never change for a change record once propose() creates it.
  async get(changeRecordId: string): Promise<ChangeRecord | null> {
    const [record] = await this.db
      .select()
      .from(changeRecords)
      .where(and(eq(changeRecords.tenantId, this.tenantId), eq(changeRecords.id, changeRecordId)))
      .limit(1)
    return record ?? null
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
    dependsOnPending: boolean,
  ): Promise<{ riskTier: 'auto' | 'confirm'; reasons: string[] }> {
    const entityType = await this.catalog.getEntityType(entityTypeKey)
    if (!entityType) throw new WriterError(`catalog has no entity type "${entityTypeKey}"`)

    const catalogSaysConfirm =
      operation === 'create'
        ? entityType.createRiskTier === 'confirm'
        : Object.keys(patch).some((key) => entityType.fields.find((f) => f.key === key)?.riskTier === 'confirm')

    if (!catalogSaysConfirm && !lowConfidence && !dependsOnPending) return { riskTier: 'auto', reasons: [] }

    const reasons: string[] = []
    if (catalogSaysConfirm) reasons.push('catalog_risk_tier')
    if (lowConfidence) reasons.push('caller_flagged_low_confidence')
    if (dependsOnPending) reasons.push('refers_to_pending_row')
    return { riskTier: 'confirm', reasons }
  }

  async findByIdempotencyKey(entityTypeKey: string, idempotencyKey: string): Promise<ChangeRecord | undefined> {
    const [existing] = await this.db
      .select()
      .from(changeRecords)
      .where(
        and(
          eq(changeRecords.tenantId, this.tenantId),
          eq(changeRecords.entityTypeKey, entityTypeKey),
          eq(changeRecords.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1)
    return existing
  }

  // `FOR UPDATE` — every caller of this is inside its own `db.transaction`
  // (approve/reject/undo above), so the lock is held until that
  // transaction ends, serializing concurrent decisions on the same record.
  private async lockChangeRecord(database: Database, id: string): Promise<ChangeRecord> {
    const [record] = await database
      .select()
      .from(changeRecords)
      .where(and(eq(changeRecords.tenantId, this.tenantId), eq(changeRecords.id, id)))
      .for('update')
      .limit(1)
    if (!record) throw new WriterError(`change record "${id}" not found`)
    return record
  }

  // The catalog's field types for whatever row a change record touches.
  // Read before the transaction opens (entityTypeKey never changes after
  // propose()), so a decision never holds two pool connections at once.
  private async fieldsOfChange(changeRecordId: string): Promise<FieldRecord[]> {
    const record = await this.get(changeRecordId)
    if (!record) throw new WriterError(`change record "${changeRecordId}" not found`)
    const entityType = await this.catalog.getEntityType(record.entityTypeKey)
    return entityType?.fields ?? []
  }

  private async assertNoConflict(
    database: Database,
    entityTypeKey: string,
    fields: FieldRecord[],
    rowId: string,
    expected: Record<string, unknown>,
  ): Promise<void> {
    const keys = Object.keys(expected)
    if (keys.length === 0) return
    const current = await this.snapshot(database, entityTypeKey, rowId, keys)
    const expectedValues = hydrateStoredValues(fields, expected)
    const fieldsByKey = new Map(fields.map((f) => [f.key, f]))
    const conflictingKey = keys.find((key) => !sameValue(fieldsByKey.get(key), current[key], expectedValues[key]))
    if (conflictingKey) {
      throw new WriterConflictError(
        `"${entityTypeKey}" row "${rowId}" has changed since this change was proposed/applied (conflict on "${conflictingKey}") — reload and retry`,
      )
    }
  }

  private async snapshot(database: Database, entityTypeKey: string, rowId: string, keys: string[]): Promise<Record<string, unknown>> {
    const table = resolveTable(entityTypeKey)
    const [row] = await (database as any)
      .select()
      .from(table)
      .where(and(eq(tenantIdColumn(table), this.tenantId), eq(idColumn(table), rowId)))
      .limit(1)
    if (!row) throw new WriterError(`no "${entityTypeKey}" row "${rowId}" to snapshot`)
    return toPatch(table, row, keys)
  }

  // Item 3.12: the core-table write and the pg_notify both happen inside
  // the same transaction as whatever change-record write caused them
  // (propose/approve/undo above) — if either fails, neither is announced,
  // so a connected browser never refetches on the strength of a write
  // that didn't actually commit.
  private async applyInTx(
    database: Database,
    entityTypeKey: string,
    operation: Operation,
    rowId: string,
    patch: Record<string, unknown>,
  ) {
    const table = resolveTable(entityTypeKey)
    const values = toColumnValues(table, patch)

    if (operation === 'create') {
      await (database as any).insert(table).values({ id: rowId, tenantId: this.tenantId, ...values })
    } else {
      await (database as any)
        .update(table)
        .set(values)
        .where(and(eq(tenantIdColumn(table), this.tenantId), eq(idColumn(table), rowId)))
    }
    await notifyChange(database, { tenantId: this.tenantId, entityTypeKey, operation })
  }

  private async removeInTx(database: Database, entityTypeKey: string, rowId: string) {
    const table = resolveTable(entityTypeKey)
    await (database as any).delete(table).where(and(eq(tenantIdColumn(table), this.tenantId), eq(idColumn(table), rowId)))
    await notifyChange(database, { tenantId: this.tenantId, entityTypeKey, operation: 'delete' })
  }
}
