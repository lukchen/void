import type { Catalog } from '../catalog/service.js'
import { writeRegistry } from '../writer/registry.js'

export class DataBlockError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DataBlockError'
  }
}

// The Data block type (item 2.6, `plan.md`: "自定义实体、字段、关系") is
// Stage 1's graph layer (1.6) registered as one of the five general block
// types — not a new storage or query mechanism (rule 10): if a Data
// block needed more than this, that would mean 1.6 was missing
// something, not a reason to build a second Data layer here.
//
// Confirms `blockKey` names a real, catalog-registered entity type that
// is actually graph-layer-backed — not a core table (which already has
// its own path, the nine entries in writeRegistry) and not a typo. This
// is the only new code item 2.6 adds: existence + kind, nothing about
// reading or writing the entity's own data.
export async function validateDataBlockDependency(catalog: Catalog, blockKey: string): Promise<void> {
  const entityType = await catalog.getEntityType(blockKey)
  if (!entityType) throw new DataBlockError(`no entity type "${blockKey}" in the catalog`)
  if (blockKey in writeRegistry) {
    throw new DataBlockError(`"${blockKey}" is a core table, not a graph-layer (Data block) entity type`)
  }
}
