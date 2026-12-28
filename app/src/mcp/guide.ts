import type { Catalog } from '../catalog/service.js'

// Item 3.17: "a guide the AI can read on connecting, generated from the
// catalog where possible". The entity/field listing below is generated —
// a new entity type (1.2) shows up here with no code change, same as the
// generated tools themselves. The workflow guidance around it (entry
// order, resolve_entity first, never invent a value) isn't catalog data;
// it's written once here, in both languages the backlog asks for.
export async function generateConnectionGuide(catalog: Catalog): Promise<string> {
  const entityTypeKeys = await catalog.listEntityTypes()
  const lines: string[] = []
  for (const key of entityTypeKeys) {
    const entityType = await catalog.getEntityType(key)
    if (!entityType) continue
    const fieldList = entityType.fields.map((f) => `${f.key} (${f.type}${f.required ? ', required' : ''})`).join(', ')
    lines.push(`- **${key}** — ${entityType.name.en} / ${entityType.name.zh}: ${fieldList || '(no fields)'}`)
  }

  return `# Void — connection guide / 连接指南

## Entities / 实体（generated from the live catalog — this list reflects what this
business actually has registered right now, item 3.17）

${lines.join('\n')}

## Which business / 连接的是哪家

\`get_connection\` says which business and stores you are working with. The owner can
switch at any time; if a result carries a "now connected to" note, forget earlier ids.

\`get_connection\` 会告诉你当前是哪个商户、有哪些门店。老板随时可能切换；如果返回结果里提示
已连接到另一家，之前记住的 id 全部作废。

## How to enter data / 录入顺序

Send related rows together with \`create_records\`: a supplier with its quotes, a recipe
with all its lines, in any order, all or nothing. Refer to other rows by exact name
(\`ingredient_id: "牛腩"\`), or by \`"@key"\` for a row of the same call that has no name.
A name that matches several rows is an error listing them — pick the id, never guess.
Across calls, what is referred to comes first: suppliers and ingredients, then quotes
and recipes, then dishes.

相关的数据用 \`create_records\` 一次提交：供应商和它的报价、配方和它的全部用料，顺序不限，
要么全部成功要么全部不写。引用其他行直接写准确的名字（\`ingredient_id: "牛腩"\`）；
同一次提交里没有名字的行用 \`"@key"\`。名字对应多行时会报错并列出候选，选 id，不要猜。
分多次提交时，被引用的先录：先供应商和原料，再报价和配方，最后菜品。

## Changing many rows / 批量修改

\`batch_update\` changes many existing rows of one type in one call. Give each its \`id\` (an id or
exact name) and only the fields to change. Rows without a name are found by their fields:
\`id: {ingredient_id: "牛腩", supplier_id: "联发"}\` is that supplier's quote, plus \`price_per_unit\`
if there are several. Each row stands alone, so tell the user which ones failed or are waiting.

\`batch_update\` 一次修改同一类型的多行。每行写 \`id\`（id 或准确的名字）和要改的字段。没有名字的行用
字段来指明：\`id: {ingredient_id: "牛腩", supplier_id: "联发"}\` 就是那条报价，同一供应商有多条时再加
\`price_per_unit\`。每行各自生效，之后告诉用户哪些失败、哪些在等确认。

## Before creating anything / 创建前

Call \`search_<entity_type>\` or \`resolve_entity\` first to check whether it already
exists — matching an existing row, even a near-miss in spelling or language, beats
creating a duplicate. 创建前先用 \`search_<entity_type>\` 或 \`resolve_entity\` 查一遍，
名字相近或语言不同也可能是同一个实体，复用比建重复的好。

Say where data came from (rule 9). An online document: pass
\`source_link: {title, url}\`. A file: store it with \`create_raw_file\` and pass its
\`raw_file_id\`. On each row, \`__source_location__\` says where in it ("sheet 报价,
row 12"). 说明数据来自哪里：在线文档传 \`source_link: {title, url}\`；文件先用
\`create_raw_file\` 存好再传 \`raw_file_id\`；每一行用 \`__source_location__\`
写明在原文的哪个位置（"报价表，第 12 行"）。

Names already in the database are searchable by \`resolve_entity\` with nothing to index
first. A search result gives \`total\` and one page of \`rows\` — compare them before
concluding something is missing. 数据库里已有的名字都能直接用 \`resolve_entity\` 查；搜索结果
带 \`total\` 和当前页 \`rows\`，先比较两者再判断有没有。

## Check your own work / 自查

After entering a dish, call \`get_dish_cost\`; after a batch, call
\`get_needed_attention\`. Tell the user what is missing by name. 录完一道菜就调用
\`get_dish_cost\`，录完一批就调用 \`get_needed_attention\`，按名字告诉用户还缺什么。

## Uncertain values / 不确定的值

Never invent a missing value. If something is unreadable or you're unsure, set
\`__low_confidence__: true\` (and a \`__confidence_note__\` saying why) rather than
guessing — this pushes the write to a human's review queue instead of silently landing
wrong. If you truly cannot tell, leave the field out and ask the user instead of
filling in a placeholder.

永远不要编造缺失的值。读不清楚或拿不准时，设置 \`__low_confidence__: true\`（并在
\`__confidence_note__\` 里写清楚原因），而不是猜一个——这会把这条写入推进人工复核队列，
而不是悄悄录错。真的判断不了，就别填那个字段，去问用户，而不是随便填一个占位值。

## Checking on your own work / 查自己做过的事

\`list_changes\` reports what happened to anything you proposed — still \`pending\`,
already \`approved\`, or \`rejected\`. You can never approve, reject or undo anything
yourself (only a logged-in owner can) — after a batch of work, call \`list_changes\`
with \`status: "pending"\` and tell the user what's waiting on them.

\`list_changes\` 能查到你提交过的东西现在是什么状态——还在 \`pending\`、已经
\`approved\`，还是被 \`rejected\`。你自己永远不能批准、拒绝或撤销任何东西（只有登录的
owner 能）——做完一批工作后，用 \`status: "pending"\` 调一下 \`list_changes\`，把等待
处理的内容告诉用户。

If you are about to re-propose values you already proposed (a fresh read of the same
menu, say), call \`withdraw_changes\` first for the stale ones still \`pending\` — by
\`id\`, \`entity_type_key\`, or \`raw_file_id\` — so the owner never sees both the old
and the new waiting together. It only ever touches your own still-pending proposals.

如果要重新提交你已经提过的内容（比如重新读了一遍同一份菜单），先用
\`withdraw_changes\` 撤回还在 \`pending\` 的旧的——按 \`id\`、\`entity_type_key\` 或
\`raw_file_id\`——这样用户不会同时看到新旧两份在等。它只会动你自己还没被决定的提议。

## What one sale uses / 每份用量

A dish costs **one sale**, not the whole recipe: \`recipe_quantity\` (default 1, in the
recipe's yield unit) says how much of the recipe one sale uses. Tea eggs from a pot of 15
sold singly: leave it at 1. A dish that uses 250 g of a 6500 g batch: \`recipe_quantity\`
"250", \`recipe_unit\` "g".

菜品成本算的是**卖出一份**，不是整锅：\`recipe_quantity\`（默认 1，单位同配方产出单位）表示
一份用掉多少配方。一锅 15 个的茶叶蛋按个卖，保持 1；一份用掉 6500 克里的 250 克，就填
\`recipe_quantity\` "250"、\`recipe_unit\` "g"。

## Quotes in full / 完整的报价

Keep what the source says: \`brand\`, \`specification\`, \`item_number\`, \`minimum_order\`,
\`is_estimate\`, \`note\`. For "50 lb, $8.51" send \`pack_quantity\` "50" and \`pack_price\` "8.51"
and leave \`price_per_unit\` out: it is calculated. No date in the source: leave \`quoted_at\` out.
Group ingredients with the user's own \`ingredient_category\` rows; ask before inventing categories.

原文有的都存下来：品牌、规格、货号、起订量、是否估计价、备注。「50 lb，$8.51」就填
\`pack_quantity\` "50"、\`pack_price\` "8.51"，不填 \`price_per_unit\`，系统会算。原文没有日期就不填
\`quoted_at\`。原料分类用用户自己定义的 \`ingredient_category\`，新建分类前先问用户。

## Dishes / 菜品

No recipe yet: create the dish without \`recipe_id\` rather than inventing one. Something bought and
sold as is (a canned drink): set \`ingredient_id\` instead of a recipe. \`stated_allergens\` is only
for what a person or the source says; those from ingredients are worked out (\`get_dish_allergens\`).

还没有配方：照样建菜品，不填 \`recipe_id\`，不要编配方。买来直接卖的（罐装饮料）填 \`ingredient_id\`。
\`stated_allergens\` 只记录人或原文明确说的；由原料推算的部分系统会算（\`get_dish_allergens\`）。

## Choices, add-ons and combos / 选项、加料与套餐

The recipe as written is the default dish; an option records only the difference. An
\`option_group\` (noodle type: \`min_choices\` 1; add-ons: 0) holds \`option\` rows, and
\`dish_option_group\` puts it on each dish that uses it. Give a required group one \`is_default\` option.
\`option_change\` says what an option does: remove + add is a swap (no quantity: same amount), add
alone is an add-on, remove alone is "without". Spice level and the like need no change row. If the
amount is not stated, leave \`quantity\` out; never guess it.
What it charges extra is \`option_price\`; leave \`channel_id\` out when one price holds everywhere, and
enter "0" for a free swap. A combo is a dish with its own price and \`dish_component\` rows; its drink
choice is an option group whose options add a dish. Check with \`get_dish_options\`, then
\`get_dish_cost\` with \`choices\`. On an order, keep \`modifier_text\` and add \`order_line_option\` rows;
what matches no option goes in \`raw_text\`.

配方写的就是默认那一份，选项只记差别。\`option_group\`（面型 \`min_choices\` 填 1，加料填 0）下面是
\`option\`，用 \`dish_option_group\` 挂到每道用它的菜上；必选组要有一个 \`is_default\`。\`option_change\` 写用料变化：
去掉加上都填是换（不写数量就是用量不变），只加是加料，只去掉是忌口；辣度这类不用写。没写用量就不填
\`quantity\`，不要猜。加价记在 \`option_price\`：各渠道一样就不填 \`channel_id\`，免费换也要填 "0"。套餐是有自己售价的菜，
内容写在 \`dish_component\`；选饮料是一个选项组，每个选项加一道菜。录完用 \`get_dish_options\` 和带 \`choices\` 的
\`get_dish_cost\` 核对。订单上保留 \`modifier_text\`，再建 \`order_line_option\`；认不出的写进 \`raw_text\`。

## Channel fees / 渠道费用

What a platform keeps goes in \`channel_fee\`: \`commission_percent\` "30" for 30%, \`flat_fee\` per
order, and \`effective_at\`. A new rate is a new row; past rows cannot be changed.
平台抽成记在 \`channel_fee\`：30% 填 "30"，每单固定费用填 \`flat_fee\`，并写生效日期。费率变了就新建一条，旧的不能改。

## Amounts the recipe does not give / 没写数量的原料

"To taste", "half a piece", "TBD": never invent a number and never leave the line out. Create
the line without \`quantity\`, with the recipe's words in \`quantity_note\`. The dish's cost
is then marked incomplete and names it; report such a cost as "so far", never as the cost.
Tap water and the like: set \`costs_nothing\` on the ingredient instead of a $0 quote.

「适量」「半块」「待定」：不要编数字，也不要跳过这一行。照样建配方行，不填 \`quantity\`，把原话写进
\`quantity_note\`。这道菜的成本会标为不完整并点名缺什么；转述时只能说「目前已知的部分」，不能当成成本。
自来水这类不花钱的原料，在原料上设 \`costs_nothing\`，不要建 0 元报价。

## Unit conversions and yield loss / 单位换算与出成率（item 3.20）

Every business already has the standard conversions (g/kg/lb/oz, ml/l/fl_oz/cup/qt/gal,
each/dozen) — never recreate one of these; \`create_unit_conversion\` will reject a
duplicate pair. Register a new \`unit_conversion\` only for something specific to one
ingredient: a density ("1 ml of this sauce weighs 0.92 g") or a pack size ("1 case = 30
lb"), always with that ingredient's \`ingredient_id\` set so it never leaks to another
ingredient. If \`get_dish_cost\` lists "no conversion from X to Y for Z", that ingredient needs exactly that conversion — register it
and retry, rather than guessing a workaround unit.

每个商户创建时已经有标准换算（克/千克/磅/盎司，毫升/升/液量盎司/杯/夸脱/加仑，个/打）
——不要重复创建，\`create_unit_conversion\` 会拒绝重复的换算对。只在某个换算只对某一种
原料成立时才新建 \`unit_conversion\`：密度换算（"这种酱汁 1 毫升重 0.92 克"）或包装规格
（"1 箱 = 30 磅"），并且一定要带上该原料的 \`ingredient_id\`，否则会误用到别的原料上。
如果 \`get_dish_cost\` 列出 "no conversion from X to Y for Z"，说明那个原料
正好缺这一条换算——去注册它再重试，不要猜一个凑合的单位。

Register a \`yield_ratio\` when prep loses weight (peeling, trimming, cooking down) —
the ratio is usable weight out divided by raw weight in, e.g. \`0.9\` after peeling. If
the user tells you two plain quantities ("10 lb bought, 8 lb usable"), divide them
yourself (usable / raw, as an exact decimal string — never a float) rather than asking
them to compute the ratio. An ingredient with no registered ratio is assumed to have no
loss (ratio 1) — register one explicitly rather than leaving real trim loss unmodeled.
Creating either a conversion or a ratio for the first time is auto-approved; changing
an existing one always needs the owner's confirmation (rule 8) — tell the user that
when you propose a change to one that already exists.

当处理会损耗重量时（去皮、修整、收汁）才注册 \`yield_ratio\`——这个比例是处理后的可用
重量除以买入的原料重量，比如去皮后是 \`0.9\`。如果用户直接告诉你两个称重数字（"买了 10
磅，能用 8 磅"），自己算出比例（可用 / 原料，写成精确的十进制字符串，绝不用浮点数），
不要让用户自己去算。没有登记出成率的原料默认视为没有损耗（比例为 1）——如果实际有损耗，
应该显式登记，而不是放着不管。第一次创建换算或出成率都会自动通过；修改已有的一条则
始终需要 owner 确认（规则 8）——提出修改已有记录时要告诉用户这一点。

## Files the owner hands you / 用户交给你的文件（item 3.21）

Call \`list_files_to_import\` to see what's waiting. For each one, \`read_raw_file\` gives
you the file itself in a form you can actually use: a photo comes back as an image you
can look at directly (scaled down if it's large — nothing is lost, the model never used
the extra pixels anyway); a PDF or spreadsheet comes back as plain extracted text. You
never get raw base64 bytes to decode yourself. \`search_raw_file\` and other list results
never include the file's content, only its name/kind/mime type/when it arrived — call
\`read_raw_file\` on the specific one you need to actually see it.

调用 \`list_files_to_import\` 查看有哪些文件在等待处理。对每一个文件，\`read_raw_file\`
会把文件本身转成你能直接用的形式：照片会变成你可以直接看的图片（如果很大会先缩小——
不会丢细节，反正模型本来也用不到多出来的像素）；PDF 或表格会变成提取出来的纯文本。
你拿到的从来不是需要自己解码的 base64 原始字节。\`search_raw_file\` 和其他列表结果都不
包含文件内容，只有名称、种类、mime 类型和到达时间——要真正看到内容，对那一个文件调用
\`read_raw_file\`。

## Retrying safely / 安全重试

If a call times out or the connection drops, it's safe to retry it with the exact same
\`__idempotency_key__\` — you'll get back the original result, not a duplicate.

如果某次调用超时或连接断开，可以用同一个 \`__idempotency_key__\` 原样重试——拿到的是
第一次的结果，不会变成重复的一条。
`
}
