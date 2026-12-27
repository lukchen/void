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
    key: 'ingredient_category',
    name: { zh: '原料分类', en: 'ingredient category' },
    description: { zh: '自己定义，如食材、包装、饮料、清洁用品', en: 'Defined by you, e.g. food, packaging, drinks, cleaning supplies' },
  })
  await catalog.addField({
    entityTypeKey: 'ingredient_category',
    key: 'name_zh',
    type: 'string',
    name: { zh: '中文名称', en: 'Chinese name' },
  })
  await catalog.addField({
    entityTypeKey: 'ingredient_category',
    key: 'name_en',
    type: 'string',
    name: { zh: '英文名称', en: 'English name' },
  })
  await catalog.addField({
    entityTypeKey: 'ingredient_category',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
  })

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
    key: 'category_id',
    type: 'ref',
    refEntityTypeKey: 'ingredient_category',
    name: { zh: '分类', en: 'category' },
  })
  await catalog.addField({
    entityTypeKey: 'ingredient',
    key: 'allergens',
    type: 'array',
    riskTier: 'confirm',
    name: { zh: '过敏原', en: 'allergens' },
  })
  await catalog.addField({
    entityTypeKey: 'ingredient',
    key: 'costs_nothing',
    type: 'boolean',
    riskTier: 'confirm',
    name: { zh: '不计成本', en: 'costs nothing' },
    description: { zh: '如自来水：成本为 0，不需要报价', en: 'e.g. tap water: costs 0 and needs no quote' },
  })
  // Item 3.8: every core table gets this field — see core-schema.ts's
  // comment at the top for why it's nullable and has no `.references()`.
  await catalog.addField({
    entityTypeKey: 'ingredient',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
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
  await catalog.addField({
    entityTypeKey: 'supplier',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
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
    riskTier: 'confirm',
    name: { zh: '单价', en: 'price per unit' },
    description: { zh: '填了整包价和整包数量时自动计算', en: 'Calculated when pack price and pack quantity are given' },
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
    key: 'pack_quantity',
    type: 'number',
    riskTier: 'confirm',
    name: { zh: '整包数量', en: 'pack quantity' },
    description: { zh: '以计价单位计，如一箱 50 lb 填 50', en: 'In the quote unit: 50 for a 50 lb case' },
  })
  await catalog.addField({
    entityTypeKey: 'quote',
    key: 'pack_price',
    type: 'number',
    riskTier: 'confirm',
    name: { zh: '整包价', en: 'pack price' },
    description: { zh: '整包的价格，单价由它算出', en: 'What the whole pack costs; the per-unit price is calculated from it' },
  })
  await catalog.addField({
    entityTypeKey: 'quote',
    key: 'brand',
    type: 'string',
    name: { zh: '品牌', en: 'brand' },
  })
  await catalog.addField({
    entityTypeKey: 'quote',
    key: 'specification',
    type: 'string',
    name: { zh: '规格', en: 'specification' },
  })
  await catalog.addField({
    entityTypeKey: 'quote',
    key: 'item_number',
    type: 'string',
    name: { zh: '货号', en: 'item number' },
  })
  await catalog.addField({
    entityTypeKey: 'quote',
    key: 'minimum_order',
    type: 'string',
    name: { zh: '起订量', en: 'minimum order' },
  })
  await catalog.addField({
    entityTypeKey: 'quote',
    key: 'is_estimate',
    type: 'boolean',
    name: { zh: '估计价', en: 'estimate' },
    description: { zh: '不是供应商的正式报价', en: 'Not an actual quote from the supplier' },
  })
  await catalog.addField({
    entityTypeKey: 'quote',
    key: 'note',
    type: 'string',
    name: { zh: '备注', en: 'note' },
  })
  await catalog.addField({
    entityTypeKey: 'quote',
    key: 'quoted_at',
    type: 'date',
    name: { zh: '报价日期', en: 'quoted at' },
    description: { zh: '不知道就留空，不要填猜的日期；有日期的首选报价优先', en: 'Leave empty if unknown, never a guess. A dated preferred quote is used before an undated one' },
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
  await catalog.addField({
    entityTypeKey: 'recipe',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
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
    name: { zh: '用量', en: 'quantity' },
    description: { zh: '原文没写数量时留空，并在用量说明里写原话', en: 'Leave empty when the recipe gives no amount, and put its words in quantity_note' },
  })
  await catalog.addField({
    entityTypeKey: 'recipe_line',
    key: 'unit',
    type: 'string',
    name: { zh: '单位', en: 'unit' },
  })
  await catalog.addField({
    entityTypeKey: 'recipe_line',
    key: 'quantity_note',
    type: 'string',
    name: { zh: '用量说明', en: 'quantity note' },
    description: { zh: '原文的说法，如「适量」「半块」。没有数量时必填', en: 'The recipe\'s own words, e.g. "to taste". Required when there is no quantity' },
  })
  await catalog.addField({
    entityTypeKey: 'recipe_line',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
  })

  await catalog.registerEntityType({
    key: 'menu_category',
    name: { zh: '菜单分类', en: 'menu category' },
    description: { zh: '自己定义，如汤面、小吃、饮料', en: 'Defined by you, e.g. noodle soups, snacks, drinks' },
  })
  await catalog.addField({
    entityTypeKey: 'menu_category',
    key: 'name_zh',
    type: 'string',
    name: { zh: '中文名称', en: 'Chinese name' },
  })
  await catalog.addField({
    entityTypeKey: 'menu_category',
    key: 'name_en',
    type: 'string',
    name: { zh: '英文名称', en: 'English name' },
  })
  await catalog.addField({
    entityTypeKey: 'menu_category',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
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
    name: { zh: '配方', en: 'recipe' },
    description: { zh: '还没有配方可以留空', en: 'Leave empty if there is no recipe yet' },
  })
  await catalog.addField({
    entityTypeKey: 'dish',
    key: 'ingredient_id',
    type: 'ref',
    refEntityTypeKey: 'ingredient',
    name: { zh: '直接出售的原料', en: 'ingredient sold as is' },
    description: { zh: '买来直接卖的，如罐装饮料；与配方二选一', en: 'Something bought and sold as is, such as a canned drink; instead of a recipe' },
  })
  await catalog.addField({
    entityTypeKey: 'dish',
    key: 'menu_category_id',
    type: 'ref',
    refEntityTypeKey: 'menu_category',
    name: { zh: '菜单分类', en: 'menu category' },
  })
  await catalog.addField({
    entityTypeKey: 'dish',
    key: 'description_zh',
    type: 'string',
    name: { zh: '中文介绍', en: 'Chinese description' },
  })
  await catalog.addField({
    entityTypeKey: 'dish',
    key: 'description_en',
    type: 'string',
    name: { zh: '英文介绍', en: 'English description' },
  })
  await catalog.addField({
    entityTypeKey: 'dish',
    key: 'paused',
    type: 'boolean',
    name: { zh: '暂停出售', en: 'paused' },
  })
  await catalog.addField({
    entityTypeKey: 'dish',
    key: 'stated_allergens',
    type: 'array',
    riskTier: 'confirm',
    name: { zh: '手工声明的过敏原', en: 'stated allergens' },
    description: { zh: '原料推算之外，人工确认的过敏原', en: 'What a person says the dish contains; the ones from its ingredients are worked out separately' },
  })
  await catalog.addField({
    entityTypeKey: 'dish',
    key: 'recipe_quantity',
    type: 'number',
    name: { zh: '每份用量', en: 'recipe amount per sale' },
    description: {
      zh: '卖出一份用掉多少配方产出（或原料），默认 1（单位同配方产出单位或原料基础单位）。例：一锅 15 个的茶叶蛋按个卖，填 1',
      en: 'How much of the recipe (or ingredient) one sale uses. Default 1, in the recipe\'s yield unit or the ingredient\'s base unit — e.g. 1 for tea eggs sold singly from a pot of 15',
    },
  })
  await catalog.addField({
    entityTypeKey: 'dish',
    key: 'recipe_unit',
    type: 'string',
    name: { zh: '每份用量单位', en: 'recipe amount unit' },
    description: { zh: '留空即为配方的产出单位或原料的基础单位', en: 'Leave empty for the recipe\'s yield unit or the ingredient\'s base unit' },
  })
  await catalog.addField({
    entityTypeKey: 'dish',
    key: 'price',
    type: 'number',
    riskTier: 'confirm',
    name: { zh: '售价', en: 'price' },
  })
  await catalog.addField({
    entityTypeKey: 'dish',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
  })

  // Item 3.7: a dish's price on one channel (optionally one store),
  // effective from a date — core-schema.ts's own comment on this table
  // explains the append-only convention. createRiskTier is 'confirm'
  // (not just the `price` field) because creating a new row *is* how a
  // price changes here — unlike `dish.price`, a plain mutable column.
  await catalog.registerEntityType({
    key: 'dish_price',
    name: { zh: '菜品渠道售价', en: 'dish price' },
    createRiskTier: 'confirm',
  })
  await catalog.addField({
    entityTypeKey: 'dish_price',
    key: 'dish_id',
    type: 'ref',
    refEntityTypeKey: 'dish',
    required: true,
    name: { zh: '菜品', en: 'dish' },
  })
  await catalog.addField({
    entityTypeKey: 'dish_price',
    key: 'channel_id',
    type: 'ref',
    refEntityTypeKey: 'channel',
    required: true,
    name: { zh: '渠道', en: 'channel' },
  })
  await catalog.addField({
    entityTypeKey: 'dish_price',
    key: 'store_id',
    type: 'ref',
    refEntityTypeKey: 'store',
    name: { zh: '门店', en: 'store' },
  })
  await catalog.addField({
    entityTypeKey: 'dish_price',
    key: 'price',
    type: 'number',
    required: true,
    riskTier: 'confirm',
    name: { zh: '售价', en: 'price' },
  })
  await catalog.addField({
    entityTypeKey: 'dish_price',
    key: 'effective_at',
    type: 'date',
    required: true,
    name: { zh: '生效日期', en: 'effective at' },
  })
  await catalog.addField({
    entityTypeKey: 'dish_price',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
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
  await catalog.addField({
    entityTypeKey: 'channel',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
  })

  // Item 3.37 (plan/proposals/3.37): choices, add-ons and combos.
  await catalog.registerEntityType({
    key: 'option_group',
    name: { zh: '选项组', en: 'option group' },
    description: { zh: '顾客可以选的一组，如面型、加料、忌口；可给多道菜共用', en: 'What a customer can choose, e.g. noodle type, add-ons, removals; many dishes can share one' },
  })
  await catalog.addField({
    entityTypeKey: 'option_group',
    key: 'name_zh',
    type: 'string',
    name: { zh: '中文名称', en: 'Chinese name' },
  })
  await catalog.addField({
    entityTypeKey: 'option_group',
    key: 'name_en',
    type: 'string',
    name: { zh: '英文名称', en: 'English name' },
  })
  await catalog.addField({
    entityTypeKey: 'option_group',
    key: 'min_choices',
    type: 'number',
    name: { zh: '至少选几个', en: 'at least' },
    description: { zh: '0 表示可以不选；1 以上为必选，要有一个默认选项', en: '0 if it may be left out; 1 or more makes it required, and one option must be the default' },
  })
  await catalog.addField({
    entityTypeKey: 'option_group',
    key: 'max_choices',
    type: 'number',
    name: { zh: '最多选几个', en: 'at most' },
    description: { zh: '留空表示不限', en: 'Leave empty for no limit' },
  })
  await catalog.addField({
    entityTypeKey: 'option_group',
    key: 'allow_repeat',
    type: 'boolean',
    name: { zh: '同一个可以重复选', en: 'same one can be taken twice' },
  })
  await catalog.addField({
    entityTypeKey: 'option_group',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
  })
  await catalog.registerEntityType({
    key: 'option',
    name: { zh: '选项', en: 'option' },
  })
  await catalog.addField({
    entityTypeKey: 'option',
    key: 'option_group_id',
    type: 'ref',
    refEntityTypeKey: 'option_group',
    required: true,
    name: { zh: '所属选项组', en: 'option group' },
  })
  await catalog.addField({
    entityTypeKey: 'option',
    key: 'name_zh',
    type: 'string',
    name: { zh: '中文名称', en: 'Chinese name' },
  })
  await catalog.addField({
    entityTypeKey: 'option',
    key: 'name_en',
    type: 'string',
    name: { zh: '英文名称', en: 'English name' },
  })
  await catalog.addField({
    entityTypeKey: 'option',
    key: 'is_default',
    type: 'boolean',
    name: { zh: '默认选项', en: 'default' },
    description: { zh: '必选组没说选哪个时按它算', en: 'What a required group stands at when nothing is said' },
  })
  await catalog.addField({
    entityTypeKey: 'option',
    key: 'paused',
    type: 'boolean',
    name: { zh: '暂停提供', en: 'paused' },
  })
  await catalog.addField({
    entityTypeKey: 'option',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
  })
  await catalog.registerEntityType({
    key: 'option_change',
    name: { zh: '选项用料变化', en: 'option change' },
    description: { zh: '和配方相比去掉什么、加上什么；两样都填就是换', en: 'What it takes out of the recipe and puts in; both makes a swap' },
  })
  await catalog.addField({
    entityTypeKey: 'option_change',
    key: 'option_id',
    type: 'ref',
    refEntityTypeKey: 'option',
    required: true,
    name: { zh: '选项', en: 'option' },
  })
  await catalog.addField({
    entityTypeKey: 'option_change',
    key: 'remove_ingredient_id',
    type: 'ref',
    refEntityTypeKey: 'ingredient',
    name: { zh: '去掉的原料', en: 'ingredient taken out' },
    description: { zh: '必须是配方里直接写着的一行', en: 'Must be a line of the dish\'s own recipe' },
  })
  await catalog.addField({
    entityTypeKey: 'option_change',
    key: 'remove_recipe_id',
    type: 'ref',
    refEntityTypeKey: 'recipe',
    name: { zh: '去掉的子配方', en: 'sub-recipe taken out' },
  })
  await catalog.addField({
    entityTypeKey: 'option_change',
    key: 'add_ingredient_id',
    type: 'ref',
    refEntityTypeKey: 'ingredient',
    name: { zh: '加上的原料', en: 'ingredient put in' },
  })
  await catalog.addField({
    entityTypeKey: 'option_change',
    key: 'add_recipe_id',
    type: 'ref',
    refEntityTypeKey: 'recipe',
    name: { zh: '加上的配方', en: 'recipe put in' },
  })
  await catalog.addField({
    entityTypeKey: 'option_change',
    key: 'add_dish_id',
    type: 'ref',
    refEntityTypeKey: 'dish',
    name: { zh: '加上的菜品', en: 'dish put in' },
  })
  await catalog.addField({
    entityTypeKey: 'option_change',
    key: 'quantity',
    type: 'number',
    name: { zh: '每份用量', en: 'amount per serving' },
    description: { zh: '留空：换料时用量不变，加菜品时为 1，其他情况表示还不知道', en: 'Empty: a swap keeps the amount, a dish counts as 1, anything else means not known yet' },
  })
  await catalog.addField({
    entityTypeKey: 'option_change',
    key: 'unit',
    type: 'string',
    name: { zh: '单位', en: 'unit' },
  })
  await catalog.addField({
    entityTypeKey: 'option_change',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
  })
  await catalog.registerEntityType({
    key: 'dish_option_group',
    name: { zh: '菜品可用的选项组', en: 'option group of a dish' },
  })
  await catalog.addField({
    entityTypeKey: 'dish_option_group',
    key: 'dish_id',
    type: 'ref',
    refEntityTypeKey: 'dish',
    required: true,
    name: { zh: '菜品', en: 'dish' },
  })
  await catalog.addField({
    entityTypeKey: 'dish_option_group',
    key: 'option_group_id',
    type: 'ref',
    refEntityTypeKey: 'option_group',
    required: true,
    name: { zh: '选项组', en: 'option group' },
  })
  await catalog.addField({
    entityTypeKey: 'dish_option_group',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
  })
  await catalog.registerEntityType({
    key: 'dish_component',
    name: { zh: '套餐内容', en: 'combo item' },
    description: { zh: '套餐是由别的菜组成、自己定价的菜', en: 'A combo is a dish made of other dishes, with its own price' },
  })
  await catalog.addField({
    entityTypeKey: 'dish_component',
    key: 'dish_id',
    type: 'ref',
    refEntityTypeKey: 'dish',
    required: true,
    name: { zh: '套餐', en: 'combo' },
  })
  await catalog.addField({
    entityTypeKey: 'dish_component',
    key: 'component_dish_id',
    type: 'ref',
    refEntityTypeKey: 'dish',
    required: true,
    name: { zh: '所含菜品', en: 'dish in it' },
  })
  await catalog.addField({
    entityTypeKey: 'dish_component',
    key: 'quantity',
    type: 'number',
    name: { zh: '份数', en: 'how many' },
  })
  await catalog.addField({
    entityTypeKey: 'dish_component',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
  })
  await catalog.registerEntityType({
    key: 'option_price',
    name: { zh: '选项加价', en: 'option price' },
    description: { zh: '在菜品售价上多收的钱', en: 'Charged on top of the dish' },
    createRiskTier: 'confirm',
  })
  await catalog.addField({
    entityTypeKey: 'option_price',
    key: 'option_id',
    type: 'ref',
    refEntityTypeKey: 'option',
    required: true,
    name: { zh: '选项', en: 'option' },
  })
  await catalog.addField({
    entityTypeKey: 'option_price',
    key: 'channel_id',
    type: 'ref',
    refEntityTypeKey: 'channel',
    name: { zh: '渠道', en: 'channel' },
    description: { zh: '留空表示所有渠道', en: 'Leave empty for every channel' },
  })
  await catalog.addField({
    entityTypeKey: 'option_price',
    key: 'store_id',
    type: 'ref',
    refEntityTypeKey: 'store',
    name: { zh: '门店', en: 'store' },
    description: { zh: '留空表示所有门店', en: 'Leave empty for every store' },
  })
  await catalog.addField({
    entityTypeKey: 'option_price',
    key: 'price',
    type: 'number',
    required: true,
    riskTier: 'confirm',
    name: { zh: '加价', en: 'extra price' },
  })
  await catalog.addField({
    entityTypeKey: 'option_price',
    key: 'effective_at',
    type: 'date',
    required: true,
    name: { zh: '生效日期', en: 'effective at' },
  })
  await catalog.addField({
    entityTypeKey: 'option_price',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
  })

  // Item 3.38: append-only, so creating a row is how a fee changes — hence
  // confirm on create, as for dish_price.
  await catalog.registerEntityType({
    key: 'channel_fee',
    name: { zh: '渠道费用', en: 'channel fee' },
    description: { zh: '费率变动时新建一条并填生效日期，旧的保留', en: 'When a rate changes, add a row with the date it starts; old ones stay' },
    createRiskTier: 'confirm',
  })
  await catalog.addField({
    entityTypeKey: 'channel_fee',
    key: 'channel_id',
    type: 'ref',
    refEntityTypeKey: 'channel',
    required: true,
    name: { zh: '渠道', en: 'channel' },
  })
  await catalog.addField({
    entityTypeKey: 'channel_fee',
    key: 'store_id',
    type: 'ref',
    refEntityTypeKey: 'store',
    name: { zh: '门店', en: 'store' },
    description: { zh: '留空表示所有门店', en: 'Leave empty for every store' },
  })
  await catalog.addField({
    entityTypeKey: 'channel_fee',
    key: 'commission_percent',
    type: 'number',
    required: true,
    riskTier: 'confirm',
    name: { zh: '抽成百分比', en: 'commission percent' },
    description: { zh: '30% 填 30；没有抽成填 0', en: '30 for 30%; 0 if there is none' },
  })
  await catalog.addField({
    entityTypeKey: 'channel_fee',
    key: 'flat_fee',
    type: 'number',
    riskTier: 'confirm',
    name: { zh: '每单固定费用', en: 'flat fee per order' },
  })
  await catalog.addField({
    entityTypeKey: 'channel_fee',
    key: 'effective_at',
    type: 'date',
    required: true,
    name: { zh: '生效日期', en: 'effective at' },
  })
  await catalog.addField({
    entityTypeKey: 'channel_fee',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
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
  // Item 3.7: all nullable — not every report breaks a total down the
  // same way (core-schema.ts's comment on the orders table).
  await catalog.addField({
    entityTypeKey: 'order',
    key: 'platform_order_id',
    type: 'string',
    name: { zh: '平台订单号', en: 'platform order id' },
  })
  await catalog.addField({
    entityTypeKey: 'order',
    key: 'subtotal',
    type: 'number',
    name: { zh: '小计', en: 'subtotal' },
  })
  await catalog.addField({
    entityTypeKey: 'order',
    key: 'tax',
    type: 'number',
    name: { zh: '税', en: 'tax' },
  })
  await catalog.addField({
    entityTypeKey: 'order',
    key: 'tip',
    type: 'number',
    name: { zh: '小费', en: 'tip' },
  })
  await catalog.addField({
    entityTypeKey: 'order',
    key: 'discount',
    type: 'number',
    name: { zh: '折扣', en: 'discount' },
  })
  await catalog.addField({
    entityTypeKey: 'order',
    key: 'platform_fees',
    type: 'number',
    name: { zh: '平台费用', en: 'platform fees' },
  })
  await catalog.addField({
    entityTypeKey: 'order',
    key: 'net_payout',
    type: 'number',
    name: { zh: '实收款', en: 'net payout' },
  })
  await catalog.addField({
    entityTypeKey: 'order',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
  })

  // Item 3.7: one line of what was actually sold — dish, quantity and the
  // price actually charged, frozen (rule 6). `dish_id` is empty and
  // `raw_text` carries the platform's own wording when nothing matched;
  // `modifier_text` is free text for spice level / add-ons (not modelled
  // structurally — see plan/backlog.md's Unsorted section).
  await catalog.registerEntityType({
    key: 'order_line',
    name: { zh: '订单明细', en: 'order line' },
  })
  await catalog.addField({
    entityTypeKey: 'order_line',
    key: 'order_id',
    type: 'ref',
    refEntityTypeKey: 'order',
    required: true,
    name: { zh: '所属订单', en: 'order' },
  })
  await catalog.addField({
    entityTypeKey: 'order_line',
    key: 'dish_id',
    type: 'ref',
    refEntityTypeKey: 'dish',
    name: { zh: '菜品', en: 'dish' },
  })
  await catalog.addField({
    entityTypeKey: 'order_line',
    key: 'raw_text',
    type: 'string',
    name: { zh: '原始文本', en: 'raw text' },
  })
  await catalog.addField({
    entityTypeKey: 'order_line',
    key: 'modifier_text',
    type: 'string',
    name: { zh: '加料/备注', en: 'modifier text' },
  })
  await catalog.addField({
    entityTypeKey: 'order_line',
    key: 'quantity',
    type: 'number',
    required: true,
    name: { zh: '数量', en: 'quantity' },
  })
  await catalog.addField({
    entityTypeKey: 'order_line',
    key: 'unit_price',
    type: 'number',
    required: true,
    name: { zh: '实收单价', en: 'unit price charged' },
  })
  await catalog.addField({
    entityTypeKey: 'order_line',
    key: 'line_total',
    type: 'number',
    required: true,
    name: { zh: '小计', en: 'line total' },
  })
  await catalog.addField({
    entityTypeKey: 'order_line',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
  })

  await catalog.registerEntityType({
    key: 'order_line_option',
    name: { zh: '订单所选选项', en: 'option chosen on an order' },
  })
  await catalog.addField({
    entityTypeKey: 'order_line_option',
    key: 'order_line_id',
    type: 'ref',
    refEntityTypeKey: 'order_line',
    required: true,
    name: { zh: '订单明细', en: 'order line' },
  })
  await catalog.addField({
    entityTypeKey: 'order_line_option',
    key: 'option_id',
    type: 'ref',
    refEntityTypeKey: 'option',
    name: { zh: '选项', en: 'option' },
    description: { zh: '认不出就留空，把原文写进原始文本', en: 'Leave empty if it matches none, and keep the original words in raw text' },
  })
  await catalog.addField({
    entityTypeKey: 'order_line_option',
    key: 'raw_text',
    type: 'string',
    name: { zh: '原始文本', en: 'raw text' },
  })
  await catalog.addField({
    entityTypeKey: 'order_line_option',
    key: 'dish_id',
    type: 'ref',
    refEntityTypeKey: 'dish',
    name: { zh: '套餐中的菜品', en: 'dish within a combo' },
  })
  await catalog.addField({
    entityTypeKey: 'order_line_option',
    key: 'quantity',
    type: 'number',
    name: { zh: '数量', en: 'quantity' },
  })
  await catalog.addField({
    entityTypeKey: 'order_line_option',
    key: 'unit_price',
    type: 'number',
    name: { zh: '当时的加价', en: 'extra price charged' },
    description: { zh: '已包含在订单明细的小计里', en: 'Already part of the order line\'s total' },
  })
  await catalog.addField({
    entityTypeKey: 'order_line_option',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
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
  await catalog.addField({
    entityTypeKey: 'expense',
    key: 'provenance_id',
    type: 'ref',
    refEntityTypeKey: 'provenance',
    name: { zh: '来源', en: 'provenance' },
  })
}
