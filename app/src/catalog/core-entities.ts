import type { Catalog } from './service.js'

// Registers the eight default entities (plus recipe_line, the join table a
// recipe tree is walked through) in the catalog, matching core-schema.ts
// column for column — minus id/tenant_id/created_at, which are structural,
// not domain content a user or the AI would reason about as "a field."
//
// Units aren't registered here: every numeric field below is paired with
// its own sibling "unit" string column (e.g. quotes.price_per_unit +
// quotes.unit) rather than a fixed catalog unit, since nothing here has a
// single fixed unit yet — that normalization is the unit-conversion domain
// block (item 2.x), not this item.
//
// `catalog_relations` isn't populated here either: every connection below
// is a plain FK, already captured as a `ref` field. A separate relations
// layer only earns its keep for something a single FK can't express.
export async function registerCoreEntityTypes(catalog: Catalog): Promise<void> {
  await catalog.registerEntityType({
    key: 'ingredient',
    name: { zh: '原料', en: 'ingredient' },
  })
  await catalog.addField({
    entityTypeKey: 'ingredient',
    key: 'name_zh',
    type: 'string',
    name: { zh: '中文名称', en: 'Chinese name' },
  })
  await catalog.addField({
    entityTypeKey: 'ingredient',
    key: 'name_en',
    type: 'string',
    name: { zh: '英文名称', en: 'English name' },
  })
  await catalog.addField({
    entityTypeKey: 'ingredient',
    key: 'base_unit',
    type: 'string',
    required: true,
    name: { zh: '基础单位', en: 'base unit' },
  })
  await catalog.addField({
    entityTypeKey: 'ingredient',
    key: 'allergens',
    type: 'string',
    riskTier: 'confirm',
    name: { zh: '过敏原', en: 'allergens' },
  })

  await catalog.registerEntityType({
    key: 'supplier',
    name: { zh: '供应商', en: 'supplier' },
  })
  await catalog.addField({
    entityTypeKey: 'supplier',
    key: 'name',
    type: 'string',
    required: true,
    name: { zh: '名称', en: 'name' },
  })

  await catalog.registerEntityType({
    key: 'quote',
    name: { zh: '报价', en: 'quote' },
  })
  await catalog.addField({
    entityTypeKey: 'quote',
    // Matches core-schema.ts's actual column name (ingredient_id), not
    // just the conceptual "ingredient" — a ref field's key has to be
    // something Writer's toColumnValues can resolve to a real column
    // (src/writer/registry.ts), since nothing else maps one to the other.
    key: 'ingredient_id',
    type: 'ref',
    refEntityTypeKey: 'ingredient',
    required: true,
    name: { zh: '原料', en: 'ingredient' },
  })
  await catalog.addField({
    entityTypeKey: 'quote',
    key: 'supplier_id',
    type: 'ref',
    refEntityTypeKey: 'supplier',
    required: true,
    name: { zh: '供应商', en: 'supplier' },
  })
  await catalog.addField({
    entityTypeKey: 'quote',
    key: 'price_per_unit',
    type: 'number',
    required: true,
    riskTier: 'confirm',
    name: { zh: '单价', en: 'price per unit' },
  })
  await catalog.addField({
    entityTypeKey: 'quote',
    key: 'unit',
    type: 'string',
    required: true,
    name: { zh: '计价单位', en: 'unit' },
  })
  await catalog.addField({
    entityTypeKey: 'quote',
    key: 'preferred',
    type: 'boolean',
    required: true,
    name: { zh: '首选', en: 'preferred' },
  })
  await catalog.addField({
    entityTypeKey: 'quote',
    key: 'quoted_at',
    type: 'date',
    required: true,
    name: { zh: '报价日期', en: 'quoted at' },
  })
  // The first core-table column wired to provenance (item 1.4) — a ref
  // rather than a join to raw_file directly, since a quote's provenance
  // might be a raw file OR a manual entry.
  await catalog.addField({
    entityTypeKey: 'quote',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
  })

  await catalog.registerEntityType({
    key: 'recipe',
    name: { zh: '配方', en: 'recipe' },
  })
  await catalog.addField({
    entityTypeKey: 'recipe',
    key: 'name_zh',
    type: 'string',
    name: { zh: '中文名称', en: 'Chinese name' },
  })
  await catalog.addField({
    entityTypeKey: 'recipe',
    key: 'name_en',
    type: 'string',
    name: { zh: '英文名称', en: 'English name' },
  })
  await catalog.addField({
    entityTypeKey: 'recipe',
    key: 'yield_qty',
    type: 'number',
    required: true,
    name: { zh: '产出量', en: 'yield quantity' },
  })
  await catalog.addField({
    entityTypeKey: 'recipe',
    key: 'yield_unit',
    type: 'string',
    required: true,
    name: { zh: '产出单位', en: 'yield unit' },
  })

  await catalog.registerEntityType({
    key: 'recipe_line',
    name: { zh: '配方行', en: 'recipe line' },
  })
  await catalog.addField({
    entityTypeKey: 'recipe_line',
    key: 'recipe_id',
    type: 'ref',
    refEntityTypeKey: 'recipe',
    required: true,
    name: { zh: '所属配方', en: 'parent recipe' },
  })
  await catalog.addField({
    entityTypeKey: 'recipe_line',
    key: 'ingredient_id',
    type: 'ref',
    refEntityTypeKey: 'ingredient',
    name: { zh: '原料', en: 'ingredient' },
  })
  await catalog.addField({
    entityTypeKey: 'recipe_line',
    key: 'sub_recipe_id',
    type: 'ref',
    refEntityTypeKey: 'recipe',
    name: { zh: '子配方', en: 'sub-recipe' },
  })
  await catalog.addField({
    entityTypeKey: 'recipe_line',
    key: 'quantity',
    type: 'number',
    required: true,
    name: { zh: '用量', en: 'quantity' },
  })
  await catalog.addField({
    entityTypeKey: 'recipe_line',
    key: 'unit',
    type: 'string',
    required: true,
    name: { zh: '单位', en: 'unit' },
  })

  await catalog.registerEntityType({
    key: 'dish',
    name: { zh: '菜品', en: 'dish' },
  })
  await catalog.addField({
    entityTypeKey: 'dish',
    key: 'name_zh',
    type: 'string',
    name: { zh: '中文名称', en: 'Chinese name' },
  })
  await catalog.addField({
    entityTypeKey: 'dish',
    key: 'name_en',
    type: 'string',
    name: { zh: '英文名称', en: 'English name' },
  })
  await catalog.addField({
    entityTypeKey: 'dish',
    key: 'recipe_id',
    type: 'ref',
    refEntityTypeKey: 'recipe',
    required: true,
    name: { zh: '配方', en: 'recipe' },
  })
  await catalog.addField({
    entityTypeKey: 'dish',
    key: 'price',
    type: 'number',
    riskTier: 'confirm',
    name: { zh: '售价', en: 'price' },
  })

  await catalog.registerEntityType({
    key: 'channel',
    name: { zh: '渠道', en: 'channel' },
  })
  await catalog.addField({
    entityTypeKey: 'channel',
    key: 'key',
    type: 'string',
    required: true,
    name: { zh: '标识', en: 'key' },
  })
  await catalog.addField({
    entityTypeKey: 'channel',
    key: 'name_zh',
    type: 'string',
    name: { zh: '中文名称', en: 'Chinese name' },
  })
  await catalog.addField({
    entityTypeKey: 'channel',
    key: 'name_en',
    type: 'string',
    name: { zh: '英文名称', en: 'English name' },
  })

  await catalog.registerEntityType({
    key: 'order',
    name: { zh: '订单', en: 'order' },
  })
  await catalog.addField({
    entityTypeKey: 'order',
    key: 'channel_id',
    type: 'ref',
    refEntityTypeKey: 'channel',
    required: true,
    name: { zh: '渠道', en: 'channel' },
  })
  await catalog.addField({
    entityTypeKey: 'order',
    key: 'ordered_at',
    type: 'date',
    required: true,
    name: { zh: '下单时间', en: 'ordered at' },
  })
  // Nullable (item 3.6): which store the order happened at. Not required
  // yet, matching core-schema.ts's forward-compatible column.
  await catalog.addField({
    entityTypeKey: 'order',
    key: 'store_id',
    type: 'ref',
    refEntityTypeKey: 'store',
    name: { zh: '门店', en: 'store' },
  })

  await catalog.registerEntityType({
    key: 'expense',
    name: { zh: '支出', en: 'expense' },
  })
  await catalog.addField({
    entityTypeKey: 'expense',
    key: 'category',
    type: 'string',
    required: true,
    name: { zh: '类别', en: 'category' },
  })
  await catalog.addField({
    entityTypeKey: 'expense',
    key: 'amount',
    type: 'number',
    required: true,
    name: { zh: '金额', en: 'amount' },
  })
  await catalog.addField({
    entityTypeKey: 'expense',
    key: 'incurred_at',
    type: 'date',
    required: true,
    name: { zh: '发生日期', en: 'incurred at' },
  })
  await catalog.addField({
    entityTypeKey: 'expense',
    key: 'store_id',
    type: 'ref',
    refEntityTypeKey: 'store',
    name: { zh: '门店', en: 'store' },
  })
}
