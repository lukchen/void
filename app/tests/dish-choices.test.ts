import { Decimal } from 'decimal.js'
import { and, eq } from 'drizzle-orm'
import { afterAll, describe, expect, test } from 'vitest'
import { calculateDishAllergens } from '../src/blocks/allergens.js'
import { composeDish, type DishChoice } from '../src/blocks/dish-choices.js'
import { calculateDishCost } from '../src/blocks/dish-cost.js'
import { describeAllMissing } from '../src/blocks/missing.js'
import { listDishOptions } from '../src/blocks/dish-options.js'
import { isFirstPrice, reviewFirstPrices } from '../src/blocks/price-review.js'
import { calculateDishPrice } from '../src/blocks/pricing.js'
import { createBusinessWithFirstStore } from '../src/business/service.js'
import { Catalog } from '../src/catalog/service.js'
import { db, pool } from '../src/db/client.js'
import { changeRecords, dishComponents, options } from '../src/db/schema.js'
import { getNeededAttention } from '../src/overview/service.js'
import { executeTool } from '../src/tools/execute.js'
import { requiresIndividualConfirmation, Writer } from '../src/writer/service.js'

afterAll(async () => {
  await pool.end()
})

const QUOTES: Array<[string, string, string]> = [
  ['粗面', '1.68', 'lb'],
  ['宽面', '2.89', 'lb'],
  ['乌冬面', '2.68', 'lb'],
  ['牛腩', '5.31', 'lb'],
  ['香菜', '3.33', 'lb'],
  ['鸡蛋', '0.0778', 'each'],
  ['油', '1.17', 'lb'],
  ['可乐', '0.68', 'each'],
  ['雪碧', '0.70', 'each'],
]
const ALLERGENS: Record<string, string[]> = { 粗面: ['wheat'], 宽面: ['wheat', 'egg'], 鸡蛋: ['egg'] }

// The proposal's own cases, at NoodleFan's real quotes. The amount of
// 加牛肉 (70 g), all option prices and what is in the combo are made up.
async function setUp() {
  const { businessId: tenantId } = await createBusinessWithFirstStore(db, { businessName: 'Choices', storeName: 'Main', timezone: 'America/New_York' })
  const catalog = new Catalog(db, tenantId)
  const writer = new Writer(db, tenantId, catalog)
  const call = (name: string, input: Record<string, unknown>) => executeTool({ db, pool, tenantId, catalog, actorId: 'local-ai' }, name, input) as Promise<any>
  const create = async (...groups: Array<[string, Record<string, unknown>[]]>) => {
    const result = await call('create_records', { groups: groups.map(([entity_type_key, rows]) => ({ entity_type_key, rows })) })
    expect(result.failed, JSON.stringify(result)).toBe(0)
    expect(result.notCreated).toBe(0)
  }
  await create(
    ['supplier', [{ name: 'S' }]],
    ['ingredient', QUOTES.map(([name_zh, , unit]) => ({ name_zh, base_unit: unit === 'lb' ? 'g' : 'each', allergens: ALLERGENS[name_zh] ?? [] }))],
    ['quote', QUOTES.map(([ingredient_id, price_per_unit, unit]) => ({ ingredient_id, supplier_id: 'S', price_per_unit, unit, preferred: true }))],
    ['recipe', [{ name_zh: '茶叶蛋', yield_qty: '15', yield_unit: 'each' }, { name_zh: '煎蛋', yield_qty: '1', yield_unit: 'each' }, { name_zh: '黄汤牛肉面', yield_qty: '1', yield_unit: 'serving' }]],
    [
      'recipe_line',
      [
        { recipe_id: '茶叶蛋', ingredient_id: '鸡蛋', quantity: '15', unit: 'each' },
        { recipe_id: '煎蛋', ingredient_id: '鸡蛋', quantity: '1', unit: 'each' },
        { recipe_id: '煎蛋', ingredient_id: '油', quantity: '5', unit: 'g' },
        { recipe_id: '黄汤牛肉面', ingredient_id: '粗面', quantity: '160', unit: 'g' },
        { recipe_id: '黄汤牛肉面', ingredient_id: '牛腩', quantity: '140', unit: 'g' },
        { recipe_id: '黄汤牛肉面', ingredient_id: '香菜', quantity: '2', unit: 'g' },
        { recipe_id: '黄汤牛肉面', sub_recipe_id: '茶叶蛋', quantity: '1', unit: 'each' },
      ],
    ],
    ['dish', [{ name_zh: '黄汤牛肉面', recipe_id: '黄汤牛肉面', price: '17.99' }, { name_zh: '可乐', ingredient_id: '可乐' }, { name_zh: '雪碧', ingredient_id: '雪碧' }]],
    ['option_group', [{ name_zh: '面型', min_choices: '1', max_choices: '1' }, { name_zh: '蛋', min_choices: '1', max_choices: '1' }, { name_zh: '加料', allow_repeat: true, max_choices: '5' }, { name_zh: '忌口' }, { name_zh: '辣度', min_choices: '1', max_choices: '1' }]],
    [
      'option',
      [
        { option_group_id: '面型', name_zh: '细粗面', is_default: true },
        { option_group_id: '面型', name_zh: '宽面' },
        { option_group_id: '面型', name_zh: '乌冬面' },
        { option_group_id: '蛋', name_zh: '茶叶蛋', is_default: true },
        { option_group_id: '蛋', name_zh: '煎蛋' },
        { option_group_id: '加料', name_zh: '加牛肉' },
        { option_group_id: '忌口', name_zh: '不要香菜' },
        { option_group_id: '辣度', name_zh: '微辣', is_default: true },
        { option_group_id: '辣度', name_zh: '特辣' },
      ],
    ],
    [
      'option_change',
      [
        { option_id: '宽面', remove_ingredient_id: '粗面', add_ingredient_id: '宽面' },
        { option_id: '乌冬面', remove_ingredient_id: '粗面', add_ingredient_id: '乌冬面' },
        { option_id: '煎蛋', remove_recipe_id: '茶叶蛋', add_recipe_id: '煎蛋' },
        { option_id: '加牛肉', add_ingredient_id: '牛腩', quantity: '70', unit: 'g' },
        { option_id: '不要香菜', remove_ingredient_id: '香菜' },
      ],
    ],
    ['dish_option_group', ['面型', '蛋', '加料', '忌口', '辣度'].map((option_group_id) => ({ dish_id: '黄汤牛肉面', option_group_id }))],
  )
  const id = async (type: string, name: string) => (await call(`search_${type}`, { name_zh: name })).rows.find((row: any) => row.nameZh === name).id as string
  const noodles = await id('dish', '黄汤牛肉面')
  const choose = async (...names: string[]): Promise<DishChoice[]> => Promise.all(names.map(async (name) => ({ optionId: await id('option', name) })))
  const cost = async (...names: string[]) => (await calculateDishCost(db, tenantId, noodles, { choices: await choose(...names) })).totalCost!
  // An approved extra price; `channel` null for every channel.
  const priced = async (option: string, price: string, extra: Record<string, unknown> = {}) => {
    const change = await call('create_option_price', { option_id: option, price, effective_at: '2026-12-01', ...extra })
    expect(change.status).toBe('pending')
    return writer.approve(change.id, 'owner')
  }
  return { tenantId, writer, call, create, id, noodles, choose, cost, priced }
}
type Env = Awaited<ReturnType<typeof setUp>>

async function brotherCombo({ create, id }: Env) {
  await create(
    ['dish', [{ name_zh: '兄弟套餐', price: '35.00' }]],
    ['option_group', [{ name_zh: '套餐饮料', min_choices: '2', max_choices: '2', allow_repeat: true }]],
    ['option', [{ option_group_id: '套餐饮料', name_zh: '配可乐', is_default: true }, { option_group_id: '套餐饮料', name_zh: '配雪碧' }]],
    ['option_change', [{ option_id: '配可乐', add_dish_id: '可乐' }, { option_id: '配雪碧', add_dish_id: '雪碧' }]],
    ['dish_option_group', [{ dish_id: '兄弟套餐', option_group_id: '套餐饮料' }]],
    ['dish_component', [{ dish_id: '兄弟套餐', component_dish_id: '黄汤牛肉面' }, { dish_id: '兄弟套餐', component_dish_id: '黄汤牛肉面' }]],
  )
  return id('dish', '兄弟套餐')
}

const lb = (grams: number, price: string) => new Decimal(grams).dividedBy('453.59237').times(price)
const near = (actual: string | null, expected: Decimal) => expect(new Decimal(actual!).minus(expected).abs().lt('1e-12'), `${actual} vs ${expected}`).toBe(true)

describe('item 3.37 — 天津黄汤牛肉拉面: choices', () => {
  test('without a choice it is the recipe as written, to the last digit', async () => {
    const env = await setUp()
    const plain = await env.call('create_dish', { name_zh: '没有选项', recipe_id: '黄汤牛肉面' })
    const asWritten = await calculateDishCost(db, env.tenantId, plain.rowId)
    const byDefault = await calculateDishCost(db, env.tenantId, env.noodles)
    expect(byDefault.totalCost).toBe(asWritten.totalCost)
    expect(byDefault.lines).toEqual(asWritten.lines)
    expect(await env.cost('细粗面', '茶叶蛋', '微辣')).toBe(byDefault.totalCost)
    expect(byDefault.selected.map((s) => s.name).sort()).toEqual(['微辣', '细粗面', '茶叶蛋'])
  })

  test('a swap, an add-on and a removal change the cost by exactly what they change', async () => {
    const env = await setUp()
    const standard = await env.cost()
    const difference = async (...names: string[]) => new Decimal(await env.cost(...names)).minus(standard).toString()
    const wide = lb(160, '2.89').minus(lb(160, '1.68')) // +$0.427, as in the proposal
    expect(wide.toFixed(3)).toBe('0.427')
    near(await difference('宽面'), wide)
    near(await difference('乌冬面'), lb(160, '1.00'))
    near(await difference('煎蛋'), lb(5, '1.17'))
    near(await difference('加牛肉'), lb(70, '5.31'))
    near(await difference('不要香菜'), lb(2, '3.33').negated())
    expect(await difference('特辣')).toBe('0')
    near(await difference('宽面', '加牛肉', '不要香菜'), wide.plus(lb(70, '5.31')).minus(lb(2, '3.33')))

    // The list says the same as costing the whole dish with that choice (rule 5).
    const groups = await listDishOptions(db, env.tenantId, env.noodles)
    for (const option of groups.flatMap((group) => group.options)) near(option.extraCost, new Decimal(await difference(option.name)))
  })

  test('the price is the dish\'s plus the options\', by channel; what nobody priced is missing, not free', async () => {
    const env = await setUp()
    await env.create(['channel', [{ key: 'uber', name_en: 'Uber' }, { key: 'pickup', name_en: 'Pickup' }]])
    await env.priced('宽面', '1.00')
    await env.priced('宽面', '1.50', { channel_id: 'Uber' })
    await env.priced('宽面', '9.00', { effective_at: '2099-01-01' })
    const [uber, pickup] = await Promise.all(['Uber', 'Pickup'].map(async (name) => (await env.call('search_channel', { name_en: name })).rows[0].id as string))
    const price = async (channelId: string | undefined, ...names: string[]) => calculateDishPrice(db, env.tenantId, env.noodles, { channelId, choices: await env.choose(...names) })
    expect((await price(undefined)).totalPrice).toBe('17.99')
    expect((await price(undefined, '宽面', '不要香菜', '特辣')).totalPrice).toBe('18.99')
    expect((await price(uber, '宽面')).totalPrice).toBe('19.49')
    expect((await price(pickup, '宽面')).totalPrice).toBe('18.99')

    const unpriced = await price(undefined, '加牛肉')
    expect(unpriced).toMatchObject({ complete: false, totalPrice: null })
    expect(unpriced.missing).toMatchObject([{ kind: 'option_price', name: '加牛肉' }])
    await env.priced('加牛肉', '4.00')
    const [beef] = await env.choose('加牛肉')
    expect((await calculateDishPrice(db, env.tenantId, env.noodles, { choices: [{ ...beef!, quantity: 2 }] })).totalPrice).toBe('25.99')
  })

  test('allergens follow the choice, and each option says what it brings', async () => {
    const env = await setUp()
    const allergens = async (...names: string[]) => (await calculateDishAllergens(db, env.tenantId, env.noodles, await env.choose(...names))).derived.map((d) => [d.allergen, d.from.map((f) => f.name)])
    expect(await allergens()).toEqual([['egg', ['鸡蛋']], ['wheat', ['粗面']]])
    expect(await allergens('乌冬面')).toEqual([['egg', ['鸡蛋']]])
    const { options: brought } = await calculateDishAllergens(db, env.tenantId, env.noodles)
    expect(Object.fromEntries(brought.map((o) => [o.name, o.allergens]))).toEqual({ 宽面: ['egg', 'wheat'], 煎蛋: ['egg'] })
  })

  test('choices the dish does not allow are refused; a group with no default is missing, not guessed', async () => {
    const env = await setUp()
    const compose = async (choices: DishChoice[]) => composeDish(db, env.tenantId, env.noodles, { choices })
    const [thin, wide] = await env.choose('细粗面', '宽面')
    await expect(compose([thin!, wide!])).rejects.toThrow('at most 1')
    await expect(compose([{ ...wide!, quantity: 2 }])).rejects.toThrow('only be taken once')
    await expect(compose([{ optionId: env.noodles }])).rejects.toThrow('not offered')
    await db.update(options).set({ paused: true }).where(eq(options.id, wide!.optionId))
    await expect(compose([wide!])).rejects.toThrow('not offered right now')

    await db.update(options).set({ isDefault: false }).where(eq(options.id, thin!.optionId))
    const cost = await calculateDishCost(db, env.tenantId, env.noodles)
    expect(cost).toMatchObject({ complete: false, totalCost: null, missing: [{ kind: 'choice', name: '面型' }] })
    const needed = await getNeededAttention(db, env.tenantId)
    expect(needed.dishCosts.filter((d) => !d.complete).map((d) => describeAllMissing(d.missing))).toEqual(['nothing chosen for 面型, and it has no default'])
  })

  test('an amount nobody stated, and a swap for something not in the recipe, make the cost incomplete', async () => {
    const env = await setUp()
    await env.create(
      ['option', [{ option_group_id: '加料', name_zh: '加豆腐' }, { option_group_id: '忌口', name_zh: '换油' }, { option_group_id: '忌口', name_zh: '不要油' }]],
      ['option_change', [{ option_id: '加豆腐', add_ingredient_id: '鸡蛋' }, { option_id: '换油', remove_ingredient_id: '油', add_ingredient_id: '牛腩' }, { option_id: '不要油', remove_ingredient_id: '油' }]],
    )
    const missing = async (name: string) => (await calculateDishCost(db, env.tenantId, env.noodles, { choices: await env.choose(name) })).missing.map((m) => [m.kind, m.name])
    expect(await missing('加豆腐')).toEqual([['option_amount', '加豆腐']])
    expect(await missing('换油')).toEqual([['swap', '换油']])
    // Nothing to take out: the oil is inside another recipe, and stays.
    expect(await missing('不要油')).toEqual([])
    const offered = (await listDishOptions(db, env.tenantId, env.noodles)).flatMap((g) => g.options).find((o) => o.name === '加豆腐')!
    expect(offered).toMatchObject({ extraCost: null, extraPrice: null })
  })
})

describe('item 3.37 — 江西兄弟套餐: combos', () => {
  test('a combo costs what is in it, sells at its own price, and lets each dish and drink be chosen', async () => {
    const env = await setUp()
    const combo = await brotherCombo(env)
    const one = new Decimal(await env.cost())
    const plain = await calculateDishCost(db, env.tenantId, combo)
    near(plain.totalCost, one.times(2).plus('1.36')) // two colas by default
    expect(plain.lines.filter((line) => line.ingredientName === '粗面')).toHaveLength(1)
    expect((await calculateDishPrice(db, env.tenantId, combo)).totalPrice).toBe('35')

    await env.priced('宽面', '1.00')
    await env.priced('配雪碧', '0.50')
    const [first] = await db.select().from(dishComponents).where(eq(dishComponents.dishId, combo))
    const [wide, cola, sprite] = await env.choose('宽面', '配可乐', '配雪碧')
    const choices = [{ ...wide!, componentId: first!.id }, cola!, sprite!]
    near((await calculateDishCost(db, env.tenantId, combo, { choices })).totalCost, one.times(2).plus(lb(160, '1.21')).plus('0.68').plus('0.70'))
    expect((await calculateDishPrice(db, env.tenantId, combo, { choices })).totalPrice).toBe('36.5')
    await expect(composeDish(db, env.tenantId, combo, { choices: [cola!] })).rejects.toThrow('needs 2 choices')

    const drinks = (await listDishOptions(db, env.tenantId, combo)).find((group) => group.name === '套餐饮料')!
    expect(drinks.options.map((o) => [o.name, o.extraCost, o.extraPrice])).toEqual([['配可乐', '0', '0'], ['配雪碧', '0.02', '0.50']])
  })

  test('two of a dish count twice, a gap in one dish is a gap in the combo, and a loop is refused', async () => {
    const env = await setUp()
    const combo = await brotherCombo(env)
    await db.update(dishComponents).set({ quantity: '2' }).where(eq(dishComponents.dishId, combo))
    near((await calculateDishCost(db, env.tenantId, combo)).totalCost, new Decimal(await env.cost()).times(4).plus('1.36'))

    await env.create(['dish', [{ name_zh: '没配方', stated_allergens: [] }]], ['dish_component', [{ dish_id: '兄弟套餐', component_dish_id: '没配方' }]])
    expect((await calculateDishCost(db, env.tenantId, combo)).missing).toMatchObject([{ kind: 'recipe', name: '没配方' }])
    expect((await calculateDishAllergens(db, env.tenantId, combo)).known).toBe(false)

    await db.insert(dishComponents).values({ tenantId: env.tenantId, dishId: env.noodles, componentDishId: combo })
    await expect(calculateDishCost(db, env.tenantId, combo)).rejects.toThrow('contains itself')
  })
})

describe('item 3.37 — extra prices, orders and the AI', () => {
  test('a first extra price can be reviewed with others; replacing one is confirmed on its own', async () => {
    const env = await setUp()
    await env.create(['channel', [{ key: 'uber', name_en: 'Uber' }]])
    await env.call('create_option_price', { option_id: '加牛肉', price: '0.50', effective_at: '2026-12-01' })
    await env.call('create_option_price', { option_id: '宽面', price: '1.00', effective_at: '2026-12-01' })
    const review = await reviewFirstPrices(db, env.tenantId)
    expect(review.rows.map((row) => [row.kind, row.name, row.cost?.amount.slice(0, 5), row.cells[0]!.warnings])).toEqual([
      ['option', '加料 · 加牛肉', '0.819', ['below_cost']],
      ['option', '面型 · 宽面', undefined, []], // a swap has no cost of its own
    ])
    for (const row of review.rows) await env.writer.approve(row.cells[0]!.changeId, 'owner')

    // It would replace the price that holds for every channel.
    const change = await env.call('create_option_price', { option_id: '加牛肉', channel_id: 'Uber', price: '5.00', effective_at: '2026-12-02' })
    const [record] = await db.select().from(changeRecords).where(and(eq(changeRecords.tenantId, env.tenantId), eq(changeRecords.id, change.id)))
    expect(await isFirstPrice(db, env.tenantId, record!)).toBe(false)
    expect(requiresIndividualConfirmation('option_price', { price: '5.00' })).toBe(true)
  })

  test('what was chosen on an order keeps its price, and unknown options keep their words', async () => {
    const env = await setUp()
    await env.priced('加牛肉', '4.00')
    await env.create(['channel', [{ key: 'uber', name_en: 'Uber' }]])
    const order = await env.call('create_order', { channel_id: 'Uber', ordered_at: '2026-12-20T18:00:00Z' })
    const line = await env.call('create_order_line', { order_id: order.rowId, dish_id: '黄汤牛肉面', quantity: '1', unit_price: '21.99', line_total: '21.99', modifier_text: 'Add beef; extra napkins' })
    const chosen = await env.call('create_order_line_option', { order_line_id: line.rowId, option_id: '加牛肉', unit_price: '4.00' })
    await env.call('create_order_line_option', { order_line_id: line.rowId, raw_text: 'extra napkins' })
    await env.priced('加牛肉', '6.00', { effective_at: '2026-12-02' })
    expect(await env.call('read_order_line_option', { id: chosen.rowId })).toMatchObject({ unitPrice: '4.00', quantity: '1' })
    await expect(env.call('create_order_line_option', { order_line_id: line.rowId })).rejects.toThrow('original words')
  })

  test('the AI asks by name, in a combo too, and mistakes are explained', async () => {
    const env = await setUp()
    await brotherCombo(env)
    await env.priced('宽面', '1.00')
    const cost = await env.call('get_dish_cost', { dish: '黄汤牛肉面', choices: [{ option: '宽面' }] })
    expect(cost).toMatchObject({ complete: true, price: { dish: '17.99', total: '18.99' } })
    expect(cost.options.map((o: any) => o.name)).toContain('宽面')
    await expect(env.call('get_dish_cost', { dish: '黄汤牛肉面', choices: [{ option: '刀削面' }] })).rejects.toThrow('is not offered here. Offered: ')
    await expect(env.call('get_dish_cost', { dish: '兄弟套餐', choices: [{ option: '宽面' }] })).rejects.toThrow('several places')
    expect((await env.call('get_dish_options', { dish: '兄弟套餐' })).groups.map((g: any) => g.name)).toContain('套餐饮料')

    await expect(env.call('create_option_change', { option_id: '加牛肉', add_ingredient_id: '牛腩', quantity: '70' })).rejects.toThrow('have a unit')
    await expect(env.call('create_option_change', { option_id: '加牛肉' })).rejects.toThrow('take something out or put something in')
    await expect(env.call('create_option_group', { name_zh: 'x', min_choices: '3', max_choices: '2' })).rejects.toThrow('no less than')
  })
})
