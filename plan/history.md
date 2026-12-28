# 架构变更记录

> 按时间倒序，最新在最上面。**只追加，不改写旧条目** —— 旧决定被推翻时，写一条新记录说明推翻了什么、为什么，旧条目保留原样。
>
> 给 AI 的用法：开始任何工作前先读这份记录的前几条，弄清楚当前生效的是什么、哪些旧文档已经过时。

## 当前状态（2026-12-27）

| 文档 | 状态 |
|---|---|
| `plan/plan.md` v1.5 | **生效** —— 顶层设计与开发阶段以它为准 |
| `plan/history.md` | **生效** —— 本文件 |
| `CLAUDE.md` | **生效** —— 2026-12-23 按 v1.3 重写；同日追加「Claude 自己合并 PR」规则；2026-12-24 记下 AI 工具协议形式的决定 |
| `plan/backlog.md` | **生效** —— 2026-12-23 按新阶段 1（数据底座）重写；2026-12-25 加上 Stage 2（积木引擎）的条目，同日 2.1-2.9 全部合并，Stage 2 完成；同日加上 Stage 3（低摩擦录入）的条目（3.1-3.5）；同日 1.7（向量索引与实体归一，OpenAI embeddings）做完合并，3.3 解除阻塞；同日 3.1-3.4 全部做完合并（raw_file/provenance 接回 Writer；batch_create 批量录入工具；resolve_entity/index_entity 把 1.7 暴露成工具；低置信度可以把写操作推去 pending）——用户指示不用逐条确认，直接把 Stage 3 剩下的做完；3.5（粉面王真实数据录入）确认机制已通但卡在真实数据，留 todo，原因见下方条目；同日加入 3.6–3.17（基础界面与多门店），并删除 3.5，改由用户用自带的 AI 喂入真实数据，作为阶段验收；同日 3.6（商户/门店/用户模型与初始化）做完合并（`063b9b3`）；同日 3.7（订单明细与各渠道售价）做完合并（`76ccb98`）；2026-12-26 3.8（每张核心表都有 provenance）做完合并（`96e038d`），3.9（登录与权限）做完合并（`ed867e3`），3.17（AI 接入：接自己的 AI）做完合并（`f4aef2d`），3.10（Web 界面骨架）做完合并（`d72fbee`），3.11（商户/门店/成员管理）做完合并（`b16ed99`），3.12（实时更新）做完合并（`bf094b9`），3.13（待处理队列、历史与撤销）做完合并（`7e31c74`），3.14（浏览与编辑数据）做完合并（`690aa7e`），3.15（总览页）做完合并（`3c54f0f`），3.16（导入页）做完合并（`fa0af3c`），3.18（本机建店与启动脚本）做完合并（`bf59fde`），3.19（本机接入 AI 免令牌）做完合并（`34aec72`），3.20（单位换算与出成率）做完合并（`3f54cfd`），
3.21（把照片和文件交给 AI）做完合并（`9656523`），3.22（AI 和人都能看懂的错误）做完合并（`b990ad7`）——3.18–3.22 全部完成；2026-12-27 用户点名在 Stage 3 验收前先改三处 UI，加入 3.23–3.25，3.23（总览页始终显示下一步）做完合并（`4f87f6f`），3.24（数据页默认只显示常用类型）做完合并（`a3adb85`），3.25（本机模式隐藏成员和权限）做完合并
（`e69e957`）——3.23–3.25 全部完成；3.27（测试用自己的数据库）做完合并（`9568835`），3.26（已有商户目录定义自动更新）做完合并（`a9bbe84`）——3.26、3.27 全部完成，用户报告的数据安全问题已处理；2026-12-27 3.28–3.40 全部完成；3.37（选项、加料与套餐）先出方案，用户确认后实现；同日加入 3.41–3.46（老板看得懂的界面），3.41 的样稿已经用户确认并合并，3.46 完成，3.42 起按样稿实现；2026-12-28 3.43（首页三块、按菜拆分，真实数据上的并发计算与合并刷新）做完合并（`ac0b8ff`），3.47（AI 撤回自己的提议）做完合并（`48a7f52`）——3.47 的另外两条（同值提议自动顶替、按来源整份拒绝）留给新条目 3.51；同日新增 3.50（首页与售价核对页的查询去重）、3.51（3.47 遗留两条），顺序改为 3.50 → 3.48 → 3.49 → 3.51 → 3.44 → 3.45 |
| `plan/features.md` | 生效 —— 功能想法清单，不分阶段 |

---

## 2026-12-28 — 合并 3.43 与 3.47；新增 3.50（查询去重）、3.51（3.47 遗留两条）

**3.43（本条之前未记）**：真实数据打回后的修复——`getNeededAttention` 把每道菜的算价改成并发（一次最多 8 道同时算），真实数据从 3–13 s 降到约 1–1.2 s；页面改成 `placeholderData: keepPreviousData`，刷新时先留着上一次的结果；`useLiveUpdates.ts` 把 `overview` 这个 query key 的刷新合并到 500 ms 一次，不再一次写入触发一次刷新。首页菜品表按 `dish_components` 的从属关系剔除套餐，先显示 8 道（没算全的排前面），其余收进「全部」。预估价等确认的原料不再重复算进「缺」。「没有配方」的菜合并成一条。缺用量多出一个「填用量」按钮，一次性把同一种原料在所有用到它的配方行里的「适量」都填上。措辞改回样稿自带的问句，并修了一个真实 bug：人读的列表接口回的是数据库原始的驼峰字段名，不是目录用的下划线字段名，导致「问供应商前先看看能不能自己猜出来」这一步一直猜不出来。表头对齐漏加的 class 也修了。遗留：真实数据上仍是约 1.1 s，不一定稳定在 1 秒以内；不是重复查询，是到 WSL 里 Postgres 的来回次数，当时留给以后要么扩连接池要么加缓存（缓存要小心 rule 6/9，先不做）——**下面证明其实是重复查询**。
**现在**：#73、#74 都已合并（主分支 `ac0b8ff`、`48a7f52`）。
**新增**：3.50——测出 `getNeededAttention` 其实发了 2599 次查询，去重后只需 354 次，单位换算表一张表就被重复读了 154 次；同样的问题也在 `/change-records/first-prices`；两页都要求真实数据 1 秒内打开，首页改成按自取价从高到低取前 8 道（主菜自然排前面，不写死分类名）。3.51——3.47 没做完的两条（同一个 AI 对同一个值重新提议时自动顶替、「等你确认」按来源整份拒绝）留着，不丢。
**顺序**：3.50 → 3.48 → 3.49 → 3.51 → 3.44 → 3.45。
**说明**：没有新依赖、没有迁移。
**影响**：`plan/backlog.md` 3.43（提交 `ac0b8ff`）、3.47（提交 `48a7f52`）、新增 3.50、3.51。

---

## 2026-12-28 — 3.47（第一条）：AI 能撤回自己还没被决定的提议

**做了什么**：`change_records.status` 新增 `withdrawn`（迁移，只加不改，`0034_withdrawn_status.sql`）；`Writer.withdraw(id, by, now?)` 仿照 `reject()`，只在 `status='pending'` 且 `proposedBy === by` 时才把它改成 `withdrawn`——不是对数据的决定，规则 8 不涉及。新增 AI 工具 `withdraw_changes`（`src/tools/changes.ts`，和 `list_changes` 同一处），按 `id`、`entity_type_key`、`raw_file_id`（经 `patch->>'provenance_id'` 关联到 `provenance.raw_file_id`）筛选，始终只限定在调用者自己尚未被决定的提议上，拿不到的永远不报错，只是不在结果里。`list_changes` 的 `status` 枚举、Pending 页的状态翻译（`pending.status.withdrawn`）同步加上；Pending 页本来就按状态字符串通用渲染历史，不用改代码。
**没做的**（本条验收文字之外，留给以后，已经在 3.47 条目里标注）：同一个 AI 对同一个值重新提议时自动顶替自己原来那条待确认的（而不是摆在一起）；「等你确认」按首次售价的来源文件分组、整份可以一起拒绝并撤销——这两条需要先定义"同一个值"的自然键、以及现有 `pendingFirstPrices` 分组逻辑的重新设计，留到 3.47 的后续或单独条目。
**说明**：没有新依赖。迁移只加枚举值，向前兼容。
**影响**：`plan/backlog.md` 3.47（提交 `48a7f52`，另外两条移到 3.51）。

---

## 2026-12-28 — 新增 3.49：平台优惠

**起因**：用户说明三鲜泡粉在某平台标价更高是故意的，因为有平台优惠，之后会让 AI 把各平台的活动和优惠录进来。Void 现在没有地方记。
**改了什么**：`plan/backlog.md` 加入 3.49，先出方案，用户确认后实现。顺序改为 3.43 → 3.47 → 3.48 → 3.49 → 3.44 → 3.45。
**另外**：台式牛肉面保留但停售；仓库公开的问题用户说先不处理，Claude Code 不要改可见性或历史。

---

## 2026-12-28 — 录入各平台现行菜单；新增 3.47、3.48；3.43 打回

**做了什么**：用户的 AI 从 Otter（Uber Eats、DoorDash、Grubhub、Picnic、自取）、饭团和熊猫的后台读出现行菜单，录进真实数据库：新菜 17、套餐 1、渠道 2、选项组 15 及其选项，菜单分类和中英文介绍改成现行的；10 道已停售的菜和套餐标为暂停。原料没有动，因为现在没有办法停用。
**没有录入**：201 条现行平台售价和选项加价。原因见 3.47：9 月的 158 条还在等确认，AI 撤不回来，混在一起会让用户一键确认到旧价。**3.47 做完后由用户的 AI 撤回旧的、录入新的，Claude Code 不要代做，也不要清空或重建数据库。**
**新增**：3.47 AI 撤回自己的提议；3.48 停用过期的东西；Unsorted 四条。
**3.43 打回**：真实数据上 49 行长页、右边仍然空白，打开要 3–13 秒，用词不是样稿的。逐条写在 3.43 里。
**顺序**：3.43 → 3.47 → 3.48 → 3.44 → 3.45。
**隐私**：仓库是公开的，`plan/proposals/3.41-home.html` 和 3.37 方案里有真实成本和进货价，等用户决定：改成私有，或者清掉。

---

## 2026-12-27 — 3.42：「等你确认」取代「待处理」

**改了什么**：
- 页面按决定分组，不再一行一条：同一份资料里的首次售价算一件事，同类的新录入算一件事；导航和首页的数字也是决定的个数（`src/writer/decisions.ts`，`GET /change-records/decisions`）。每条修改只出现一次；依赖别的待确认内容的，先只报个数。
- 售价表先说规律（哪个平台比自取贵多少），再标出不合规律的菜。点一个价格可以改，也可以先不确认。
- **就地改数字**：`POST /change-records/:id/revise`。原来那条留作「没有要」，另生成一条由老板改过的待确认记录，来源记为手工修改；只能改这条里本来就有的数字，算出来的数字（单价）跟着重算。
- **整步撤销**：`POST /change-records/put-back`。确认或拒绝过的内容回到「等你确认」，不是消失；历史照样保留。
- 换料加价为 0 不再标「低于成本」，改为看整道菜或整个套餐加上它以后是否低于成本；收钱的加料仍和自己的成本比。
**规则 8 收紧**：待确认的报价如果会顶替正在用的价格，现在必须单独确认，显示「现在 → 新的」，批量接口也会拒绝。以前只有售价和过敏原这样。
**没有解决、已记入 Unsorted**：AI 有把握时录入的报价仍然直接生效，即使顶替了在用的价格，需要用户决定怎么改。
**推翻 / 取代**：3.13、3.33、3.39 的待处理页面；「不能批量处理」的列表没有了。背后的 Writer 规则不变。一次最多处理的条数由 200 改为 1000。
**说明**：没有新依赖，没有迁移。
**影响**：`plan/backlog.md` 3.42（提交 `ef9102f`）。

---

## 2026-12-27 — 3.46：双击就能打开，没启动时会说清楚

**改了什么**：
- `Start Void.cmd` 的窗口只显示进度，启动完自己关掉；Void 在后台运行，没有窗口（`scripts/launch.mjs`）。再双击一次只会打开浏览器；如果代码更新过，就先停掉旧的，升级数据库，再启动新的。
- 停止的方法有两个：设置里的「停止 Void」，或者新文件 `Stop Void.cmd`。数据库不停，因为 AI 会直接用它。
- 首页第一次打开时问一次：要不要桌面图标、要不要开机自动启动。以后在设置里改。两者都只是普通快捷方式（桌面、「启动」文件夹），不装服务，不用管理员权限。图标叫 Void Restaurant，因为代码编辑器 Void 已经占用了「Void」这个名字。
- 代码更新后还没启动过 Void 时，每个 AI 工具都用中英文回答同一句话：先启动一次 Void，再试（`src/db/migration-state.ts`）。AI 进程只检查，从不升级数据库。数据库没开时的提示也改成中英文。
**推翻 / 取代**：3.18 的「另开一个窗口跑 `npm run dev`」。老板用的是构建好的页面，由一个进程在 `http://localhost:3000` 提供，不再是 5173；`npm run dev` 只用于开发。改代码不会再影响正在运行的 Void，重新双击才会换成新代码。
**说明**：没有新依赖，没有迁移。运行状态和日志在 `app/.void/`（不进 Git）。
**影响**：`plan/backlog.md` 3.46（提交 `4f44641`）。

---

## 2026-12-27 — 规则 13 补充：简单、好用、用满宽度；首页样稿

**起因**：用户指出总览「右边都是空白的，内容一直往下」，并定了方向：「目前阶段 UI 要简约简单，但基本的 usability 得有」「要看起来使用起来方便」。
**改了什么**：规则 13 加两条（简单好用；宽屏并排、手机不横向滚动）；新增首页样稿 `plan/proposals/3.41-home.html`（用 2026-12-27 的真实数据，按钮只作演示，不会保存），3.41 其余页面照它的样式出；3.43 按样稿改成三块；没有数据的内容不显示。
**影响**：`plan/backlog.md` 3.41、3.43。

---

## 2026-12-27 — 新规则：老板看到的每个页面都要一看就懂（3.41–3.46）

**起因**：用户第一次打开装有真实数据的 Void，问「什么叫待处理」「这是给用户看的，还是内部开发用的」。168 条待处理其实只有三个决定；总览约 150 行缺口，其实是十几个原因在每个套餐里重复。功能没错，页面是按我们的表组织的，不是按老板的问题组织的。
**用户的要求**：「UI 和布局和功能要非常 intuitive」。
**改了什么**：
- `CLAUDE.md` 加规则 13：先结论和下一步，用老板的话，按决定分组，说清按了会怎样，同一页不自相矛盾。
- `plan/backlog.md` 加入 3.41–3.46。3.41 先出可点击的样稿，**用户确认后才写代码**；3.42 等你确认；3.43 首页；3.44 按老板的方式找东西；3.45 其余页面的用词；3.46 启动方式和「数据库还没更新」的提示。
**没有改的**：规则 8（AI 写入须确认、改已有售价逐条确认）和规则 9（来源与撤销）不变，只改呈现方式。
**同日录入第二批真实数据**：菜单分类 7、菜品 35、套餐组成 58、选项组 18、选项 51、菜品与选项组的关联 61、选项用料 38、原料 3、写着「适量」的配方行 8，已生效；平台售价 134、选项加价 24、渠道抽成 4，等用户确认。**数据库里是真实数据，不要清空或重建。**
**影响**：3.23（总览）、3.24（数据页）、3.33 和 3.39（待处理页）的界面会被 3.42–3.44 取代，背后的规则和接口保留。

---

## 2026-12-27 — 3.40：批量修改

**改了什么**：
- 新工具 `batch_update`（`src/tools/batch-update.ts`）：一次修改同一类型的多行，每行只写要改的字段。每行都走和单条 `update_*` 相同的 `proposeRow`，风险等级、冲突检查、来源、撤销没有第二套规则；一行出错只影响它自己。
- `id` 可以是 id、准确的名字，或一组能认出这一行的字段（报价 = 原料 + 供应商，必要时加单价）。对所有没有名字的类型通用，没有为报价写特例。匹配到多行时报错，列出各行的不同之处。
- 先找齐所有行再开始改，所以同一次提交里改名不会影响后面按名字找行。同一行出现两次会报错。
- 导入页也显示这些修改，标明「新建」或「更新」；失败的修改重试时仍是修改。
- 迁移 `0033`：`import_runs.operation`（默认 `create`）和 `import_run_rows.change_record_id`，只加列。
**说明**：改报价的包装数量或包装价仍须确认，和单条修改一样（3.35 的规则，因为会影响单价）。
**影响**：`plan/backlog.md` 3.40（提交 `2d15b4e`）。

---

## 2026-12-27 — 3.28–3.39 验收；新增 3.40

**做了什么**：在独立环境用同一份旧数据验收新版：第一批 360 行、第二批（菜单分类、选项、加料、套餐、平台售价、渠道费用、「适量」用料）全部录入，成本与旧表相符。新增 3.40：批量修改。
**补充**：3.37 方案里说「加牛肉的用量加价、江西兄弟套餐的内容没有数据」，旧表「菜品定价」其实都有：加牛肉 140 g、$4.50；江西兄弟套餐 = 江西三鲜脊骨泡粉 + 江西香辣牛肉泡粉 + 饮料 ×2，$34.99。由用户的 AI 录入，不需要改代码。
**影响**：`plan/backlog.md` 3.40。
**提交**：（提交后补上）

---

## 2026-12-27 — 3.39：待处理页显示名称

**改了什么**：
- 新增 `src/entities/describe.ts`：把一批变更记录里的每个 id 对应到名称。没有自己名字的行，用它关联的东西来称呼（报价 =「牛油 · Ding Ho Foods」）；还没批准的行，从提出它的变更里取名。按目录定义工作，新增实体类型不用改这里。
- 新端点 `GET /change-records` 返回变更和名称；`/change-records/history` 也附带名称。待处理页改用它，不再走 `list_changes` 工具；文件内容不再随列表传到浏览器。
- `list_changes` 用同一套名称，所以 AI 看到的叫法和页面一致。
- 页面上的类型、字段名取自目录，等待原因和提出者改为中英文文字。查不到的 id 显示「找不到的记录」。
**影响**：只改读取和显示，没有迁移，不改任何数据。`plan/backlog.md` 3.39（提交 `5f80398`）。

---

## 2026-12-27 — 3.37：选项、加料与套餐

用户确认了 `plan/proposals/3.37-choices-add-ons-combos.md` 的四点建议。

**改了什么**：
- 配方就是默认那一份，选项只记差别。新实体：`option_group`、`option`、`option_change`、`option_price`、`dish_option_group`、`dish_component`（套餐内容）、`order_line_option`（订单所选）。
- 新块 `composeDish`（`src/blocks/dish-choices.ts`）回答「选了这些之后，这份菜由什么组成」。成本、售价、过敏原都从它算，所以三者不会对不上。没有选项的菜，成本一位小数都没变。
- `dish_cost`、`dish_allergens` 多接收一个 `choices`；新增 `dish_price`（菜品售价 + 选项加价）和 `dish_options`（每个选项多出的成本和加价）两个块。
- 选项加价按「渠道+门店 → 渠道 → 门店 → 通用」取价。必选组必须选，不选按默认算；没有默认就列为缺失。
- 首次加价和首次售价在同一张表里一起批准；替换已有加价仍须逐条确认。
- 菜品页可以选选项，下面的成本、售价、过敏原跟着变。AI 新增 `get_dish_options`，`get_dish_cost` 可带选项。
- 迁移 `0032`：只加表。

**实现时定下的细节**：
- 不知道的不当成 0：加料没写用量、换料没录加价，都标为缺失并点名。默认选项和不加东西的选项（辣度、忌口）没录加价时按免费算。
- 要去掉的东西不在配方里，等于没变化；要换掉的东西不在配方里，成本标为不完整。
- 套餐按所含的菜分别选选项；同一道菜放两行，就可以各选各的。
**推翻 / 取代**：3.7「加料、辣度只存自由文本」；原文仍然保留。规则 8 中「首次售价可一起批准」的表格，现在也包括选项加价。
**影响**：`plan/backlog.md` 3.37（提交 `cb0bad6`）。

---

## 2026-12-27 — 3.38：渠道费用

**改了什么**：
- 新表和实体 `channel_fee`：渠道、门店（留空为全部门店）、抽成百分比（30 表示 30%）、每单固定费用、生效日期。每次新增都要确认。
- 只增不改：费率变动就新建一条带生效日期的记录，旧记录不能修改（录错可以撤销）。同一渠道、门店、时刻只能有一条，由数据库约束保证。
- 新块 `channel_fee`（`src/blocks/channel-fee.ts`）：按下单时刻取当时有效的费率，门店自己的优先。没有记录就报错，不当成 0%。
- 只写日期的 `effective_at`（渠道费用和菜品渠道售价）从当地零点开始生效，按门店时区，没指定门店用商户时区。以前按 UTC，波士顿会提前到前一天晚上生效。
- 只存储，不算毛利；毛利属于第 4 阶段。
- 迁移 `0031`：只加表。
**推翻 / 取代**：`effective_at` 只写日期时按 UTC 零点解释（3.7）。
**影响**：`plan/backlog.md` 3.38（提交 `7514ce2`）。

---

## 2026-12-27 — 3.36：菜品资料，以及没有配方的菜

**改了什么**：
- 菜品加上菜单分类（新实体 `menu_category`，用户自定义）、中英文介绍、暂停出售、手工声明的过敏原。
- `recipe_id` 可以为空。没有配方的菜成本是「还算不出」，列为缺配方，不再报错。
- 菜品可以改填 `ingredient_id`，直接卖买来的东西（罐装可乐），成本取原料的报价。配方和原料不能同时填（数据库约束）。
- 新块 `dish_allergens`（`src/blocks/allergens.ts`）：沿子配方推算过敏原并指出来自哪个原料，写「适量」的也算；与手工声明并列，不一致就提示，不替人决定。推算结果不入库。页面和 AI 工具都写明「没列出不代表不含」。
- 手工声明过敏原属于规则 8：须逐条单独确认。
- 总览不再提醒暂停出售的菜。
- 编辑表单只提交改过的字段，清空就是清除；以前改个名字也会把售价和过敏原一起提交，于是进待确认。过敏原也能在表单里编辑了。
- 迁移 `0030`：只加表、加列、放宽。
**推翻 / 取代**：菜品必须有配方；3.14 表单「提交全部非空字段」。
**影响**：`plan/backlog.md` 3.36（提交 `4adf9e5`）。

---

## 2026-12-27 — 3.35：原料分类，报价记录完整

**改了什么**：
- 新实体 `ingredient_category`（表 `ingredient_categories`），由用户自己定义，不预设。原料加 `category_id`。
- 数据列表页：每个引用字段都可以按名字筛选，也能筛「未填」；引用显示名字而不是 id。表单里引用改为下拉选择。都由目录生成，对所有实体生效。
- 报价加上品牌、规格、货号、整包数量、整包价、起订量、是否估计价、备注。
- 有整包价时，单价由 `src/blocks/pack-price.ts` 算出（50 lb、$8.51 → 0.1702/lb），表单、AI、批量录入都经过 Writer 的同一处。一起填的单价可以是四舍五入后的数，对不上就报错；单独改单价会报错并提示改整包价。
- `quoted_at` 可以为空。日期不明的首选报价永远排在有日期的后面，列表里也排最后。
- 迁移 `0029`：只加表、加列、放宽。
**推翻 / 取代**：报价必须有日期；`price_per_unit` 必须手填。
**影响**：`plan/backlog.md` 3.35（提交 `5f5ff72`）。现有报价的日期没有改动。

---

## 2026-12-27 — 3.34：没写数量的原料看得见，成本分「完整」和「目前已知」

**改了什么**：
- 配方行可以没有数量，但必须在新字段 `quantity_note` 写原话（「适量」「半块」）；有数量就必须有单位。两条都是数据库约束。
- 成本缺东西时不再报错，而是返回已知部分：`complete: false`、`costSoFar`、`missing`（没写数量、没报价、缺换算，一次列全）。`totalCost` 只在完整时有值，否则为空——任何地方按这个名字取值都不会拿到偏低的数字。
- 其他块统一经 `runCalculationField` 取值：View 在该行标 `_incomplete`；触发器不做比较并报出原因；输出模板拒绝渲染。
- 原料新增 `costs_nothing`（不计成本）：成本为 0，不需要报价，用量不明也不算缺失。之后修改它须人工确认，和改报价同级。
- 3.33 的首次售价表：成本不完整时按已知部分判断，低于它就一定低于成本。
- 按用量换算配方时，没法换算的行单独列出。
- 迁移 `0028`：只放宽、只加列。
**推翻 / 取代**：2.4、3.14 中「缺报价就算不出成本」；`GET /dishes/:id/cost` 不再返回 422；总览的 `dishesWithUncomputableCost` 改名 `dishesWithIncompleteCost`；View 里缺报价的行由 `_error` 改为 `_incomplete`（`_error` 只留给真正的错误）。
**影响**：`plan/backlog.md` 3.34（提交 `ba3c969`）。现有数据里供应商「自备」的 0 元报价没有动，由老板决定是否改用「不计成本」。

---

## 2026-12-27 — 3.33：首次售价可以看着整张表一起批准（规则 8 的一处细化）

**改了什么**：
- 「待处理」页把所有首次售价排成一张「菜品 × 渠道」的表，带一份成本、现有售价和每个价格的来源，勾选后再确认一次即可一起批准。
- 「首次」指那个位置目前没有生效的价格。某渠道已有统一售价时，单独给一家门店定价算修改。菜品自身的第一个售价也算首次。
- 提示三种情况，默认不勾选：低于成本；与这道菜的其他售价相差 1.5 倍以上；同一位置有两个售价。成本算不出时显示「还算不出」，不当作没问题。
- 批准时在事务里锁住这道菜再核对一次，所以两个人同时批准同一位置，也只有一个算首次。
- `CLAUDE.md` 规则 8 加上这一段。普通的批量批准仍然不接受任何售价；修改已有售价、任何过敏原改动仍须逐条确认。
**顺带处理**：开发服务器漏了 `/settings/` 的转发（3.30 新加的接口在开发模式下会打不开），补上，并加测试检查每个接口都能转发到。
**推翻 / 取代**：3.13 中「任何售价都只能逐条批准」。
**影响**：`CLAUDE.md` 规则 8；`plan/backlog.md` 3.33（提交 `74ff881`）。

---

## 2026-12-27 — 3.32：相关的行一次录入，来源精确到位置

**改了什么**：
- 新工具 `create_records`：一次调用创建多种实体的行，顺序不限，默认**全部成功或全部不写**，失败时列出每一行的问题。`batch_create` 仍是逐行独立。两者共用 `src/tools/records.ts`。
- 引用字段接受 id、准确名字（任一语言）、或同一次调用里的 `"@key"`（那一行写 `__key__`）。`create_*` / `update_*` 也接受名字。名字对应多行时报错并列出候选，从不猜。
- 每行可写 `__source_location__`（表、行、段落）和 `__raw_file_id__`。没写就不记位置——以前自动记的「row N」是调用里的序号，不是原表的行号。
- 来源可以是链接：`raw_files` 新增 `url`，`content` 变为可空（迁移 `0027`，只放宽、只加列，约束要求两者至少有一个，且必须是 http/https）。批量工具可直接传 `source_link: {title, url}`，同一地址复用同一条来源。配方页每行显示来源，点击打开原文档。
- `create_*` / `update_*` 默认只返回 id 和状态，`__full_result__: true` 才返回整条记录。
**顺带处理**：引用了待确认行的行也会待确认（原因 `refers_to_pending_row`）；批量批准时，两者按任意顺序勾选都能一起通过。
**推翻 / 取代**：3.2 中「batch_create 自动记 `row N` 作为位置」；3.1 中「原始文件必须有内容」。
**影响**：`plan/backlog.md` 3.32（提交 `3eafbac`）。

---

## 2026-12-27 — 3.31：AI 能检查自己录入的结果

**改了什么**：
- 新工具 `get_dish_cost`（按菜名或 id，逐行列出原料、用量、报价、供应商；算不出来时**一次列全**所有缺的东西）和 `get_needed_attention`（总览页同一份清单）。
- 成本错误改为结构化：`src/blocks/missing.ts` 的 `MissingCostInput`（缺报价 / 缺单位换算，带名字）。`calculateCost` 不再遇到第一个缺口就停。总览页和菜品页用它显示名字并逐条链接，不再出现裸 id。
- `search_*` 返回 `{ total, limit, offset, rows }`（原来是数组，满 100 行就悄悄截断），支持 `__query__`（名字部分匹配）、`__limit__`、`__offset__`；行里带 `names`，说明各个 id 指的是谁。`list_changes` 也带名字。
- `resolve_entity` 自动索引名字，返回 `{ method, note, candidates }`。没有 `OPENAI_API_KEY` 或服务不可用时退回按拼写匹配（`src/vector/text-match.ts`），并在 `note` 里说明。已确认的别名也参与匹配。
**关键决定**：名字的向量不在写入时生成，而在 `resolve_entity` 被调用时补齐新增和改过的名字。写入不必等待外部服务、也不会因它失败；新增、改名、撤销、旧数据回填走同一条路径，不会不同步。
**为什么**：AI 能录入一切却看不到结果；`BEEF BRISKET BNLS` 查不到已有的牛腩，因为从没人调用 `index_entity`。
**验证**：真实库副本上，`BEEF BRISKET BNLS` 首位是牛腩（有密钥 0.89，无密钥按拼写 0.84）；天津黄汤牛肉拉面和台式牛肉面报出缺的是牛油的报价。
**推翻 / 取代**：1.7 / 3.3 中「索引由调用方显式触发」；3.14 中「`search_*` 工具保持精确匹配、上限 100 行」。
**影响**：`plan/backlog.md` 3.31（提交 `42b1233`）。没有迁移，没有新依赖。

---

## 2026-12-27 — 3.30：AI 连接跟着当前商户走

**改了什么**：MCP 进程不再在启动时固定商户，每次工具调用都重新解析（`createMcpServer` 改收一个「解析上下文」的函数）。还没设置好也能启动：工具会回答「先在浏览器里完成设置」，设置完成后自动可用，并通知 AI 应用刷新工具列表（每 5 秒检查一次是否换了商户，进程随 AI 应用关闭而结束）。商户换了，下一次结果会附一句提示，说明之前记住的 id 作废。新增 `get_connection` 工具，回答当前连的是哪个商户、有哪些门店。令牌模式不变：令牌本来就只属于一个商户，令牌无效仍然拒绝启动。
**顺带补上的缺口**：`users.local_ai_tenant_id` 一直只有读、没有写——「在设置里选择 AI 使用的商户」从没有入口。新增 `POST /settings/local-ai/use-this-business` 和设置页按钮；点「接入 Claude Desktop」也等于选定本商户。
**为什么**：清空数据库重新设置后，运行中的 MCP 进程仍拿着旧商户 id，所有工具都报 `no entity type "store"`，只能重启 Claude Desktop。
**验证**：用真实的 `stdio.ts` 进程在临时空库上走完：未设置 → 设置 → 清空 → 重新设置 → 两家商户未选 → 切换，全程同一个连接。
**推翻 / 取代**：3.19 中「MCP 连接在启动时确定商户，终生不变」。
**影响**：`plan/backlog.md` 3.30（提交 `d8580a0`）。没有迁移。

---

## 2026-12-27 — 3.29：菜品成本按卖出一份算，不再按整锅算

**改了什么**：`dishes` 新增 `recipe_quantity`（默认 1，必须大于 0）和 `recipe_unit`（空 = 配方自己的产出单位），表示卖出一份用掉多少配方（迁移 `0026`，只加列）。新增 `src/blocks/dish-cost.ts` 的 `calculateDishCost`，作为「一道菜的成本」唯一的定义（规则 5）：菜品页、总览、以及新增的 `dish_cost` 计算积木（供视图、触发器、输出使用）全部走它。`calculateCost` 仍是配方级积木，问多少算多少。结果带上 `portion`，页面上直接写明按多少配方算的。视图的逐行计算现在可以用行自己的 `id`。目录字段说明（`description`）会显示在表单和 AI 工具定义里。
**为什么**：一锅 15 个的茶叶蛋显示成本 $1.64，应约为 $0.11。
**验证**：真实库副本上茶叶蛋为 $0.1095；配方产出为 1 份的菜不变。
**推翻 / 取代**：3.14 中「不带参数时按配方的整个产出量计」的默认行为。
**影响**：`plan/backlog.md` 3.29（提交 `c7fec81`）。

---

## 2026-12-27 — 3.28：含日期的待确认变更可以批准了

**改了什么**：`change_records.patch` / `previous_values` 是 jsonb，没有日期和二进制类型——写进去的是 `Date`，读出来是字符串，`Writer.approve` 原样塞给时间列就抛 `value.toISOString is not a function`。新增 `hydrateStoredValues`（`src/writer/service.ts`）：批准、撤销、冲突检查凡是读这份 JSON 的地方，都先按目录字段类型还原（日期 → `Date`，二进制 → `Buffer`）。冲突检查里的金额改为按数值比较，`5` 和 `5.00` 不再算冲突。批量批准/拒绝时，一条出任何错只报它自己的错，不再让整个请求 500；单条批准遇到数据库约束错误也返回看得懂的 400。
**为什么**：首次真实录入时，用户无法批准任何报价、菜品售价、订单或支出。
**验证**：在真实库的副本上，队列里那 6 条真实报价原样批准成功，无需重新录入。
**推翻 / 取代**：无。没有迁移，不改动任何已有数据。
**影响**：`plan/backlog.md` 3.28（提交 `c16cf00`）。

---

## 2026-12-27 — 首次录入真实旧数据；据此新增 3.28–3.38

**做了什么**：用户作为测试用户，让自己的 Claude 通过 MCP 工具把 Google Drive 里的旧资料录入真实 `void` 数据库：供应商 8、原料 80、报价 108（其中 6 条估价待确认）、配方 16（用料 134 行）、渠道 6、菜品 8，每条都带来源。**从现在起库里是真实数据，不能再清空、重新播种或改写。**
**没有录入**：平台售价（受 3.28 影响，无法批准）、套餐与加料、平台抽成、菜单描述、清洁用品与耗材、兰州牛肉拉面、江西腌萝卜成品（配方不完整）、房租等月度预算。
**改了什么**：Stage 3 新增 3.28–3.38，按紧急程度排序。3.33 提出细化规则 8：首次录入的售价可整表核对后一次批准，修改已有售价仍须逐条确认——实现时同步改 `CLAUDE.md`。
**为什么**：这是 Stage 3 验收标准的第一次实际执行；验收要求「任何妨碍录入的地方都变成新的 backlog 条目」。
**推翻 / 取代**：下一条中「目前没有真实数据」的状态。
**影响**：`plan/backlog.md` Stage 3。
**提交**：（提交后补上）

---

## 2026-12-27 — 清空真实 `void` 数据库（一次性操作，不是代码变更）

**做了什么**：用 `pg_dump`（经 WSL）把真实 `void` 数据库完整备份到
`C:\void\backups\void-backup-2026-12-27.dump`（50MB，`pg_restore --list` 核实过可读，
279 个条目），确认备份有效后，`TRUNCATE` 了 `public` schema 下的全部 36 张表
（`CASCADE`，含 `businesses`/`users`/`memberships`/`sessions` 等），`drizzle` schema
的迁移记录表和 `pgboss` schema（任务队列）都没有动——前者是因为清空数据不等于清空
迁移历史，后者是因为任务队列是基础设施，不是"商户数据"，清空范围只按需要来，不扩大。
清空前确认过这个数据库里的 4756 个商户全部是自动化测试和手动验证留下的（含种子脚本的
演示商户 `粉面王 NoodleFan`、`11111111-...`），不是真实数据——用户在请求里也明确说了
"目前没有真实数据"。清空后重启 `npm run dev`，确认 `/setup/status` 返回
`{"needsSetup":true}`，即用户重新打开时会看到"店铺名称"页面。

**为什么**：用户直接要求——"目前没有真实数据，请先备份，再清空我实际使用的数据库，
让我重新打开时看到'店铺名称'页面"，是 3.27（测试库隔离）修复之后的收尾操作，不是
3.27 本身的一部分。

**推翻 / 取代**：无——是清空被测试污染的数据，不是推翻任何设计决定。

**影响**：无代码变更，不对应任何 backlog 条目。备份文件已加入 `.gitignore`
（`backups/`），不会被提交。

---

## 2026-12-27 — 3.26：已有商户的目录定义也跟着默认改动自动更新

**改了什么**：`registerAllEntityTypes`（`src/business/service.ts`）过去只在建商户那一刻跑
一次——3.22 修的那个 bug（`ingredient.allergens` 的目录类型登记成 `'string'`，而这一列其实
一直是 `text[]`）只让*新建*的商户拿到正确类型，建在那次修复之前的商户，目录里这一行从此永远
是错的，没人会去手动发现。`Catalog.registerEntityType`/`addField`/`addRelation`/`registerUnit`
（`src/catalog/service.ts`）改成按 `(tenant, key)` upsert，不再是单纯 insert——对已经有这些行
的商户重新登记不会报错，而是把这一行更新成当前代码的样子。新增 `syncCatalogDefaults(db)`，
在服务器启动时（`src/index.ts`，开始接请求之前）对每一个已有商户重新跑一遍登记。这条只碰
目录元数据（这个字段"是什么类型"的描述），绝不碰核心表里的实际数据，所以不存在丢数据的
风险；商户自己注册的实体类型/字段用的是自己的 key，这条机制只重新登记内核自己那份固定的
默认 key 列表，不会碰到它们。

**为什么**：用户直接点名——"程序更新了默认的数据类型定义时，已有商户也要自动更新，不能丢
数据"。

**推翻 / 取代**：无。

**影响**：`plan/backlog.md` 3.26 → `done`（提交 `a9bbe84`）。

---

## 2026-12-27 — 3.27：测试用自己的数据库，再也碰不到真实数据

**改了什么**：用户发现 `npm test` 和 `npm run dev` 走的是同一个 `DATABASE_URL`——自动测试
随手创建、从不清理的商户，一直写进用户自己真正在用的那个 `void` 数据库里；实测发现里面已经
堆了 4756 个商户。新增 `TEST_DATABASE_URL`（同一台 Postgres、不同库名，默认 `void_test`），
`src/env.ts` 新增一道检查：只要 `TEST_DATABASE_URL` 和 `DATABASE_URL` 指向同一个库就直接
抛错拒绝启动——`npm run dev` 也不例外，不只是测试时才查。Vitest 自己给每个测试进程设的
`process.env.VITEST` 被用作开关：是测试时，`env.ts` 对外导出的 `DATABASE_URL` 悄悄换成
`TEST_DATABASE_URL` 的值，`src/db/client.ts` 和建立在它之上的一切（所有测试文件的 `db`）
不用改一行代码就自动连到测试库。新增 `scripts/ensure-test-db.mjs`（Postgres 自带的
`POSTGRES_DB` 只会自动建主库，`void_test` 得自己建）和 `scripts/migrate-test-db.ts`，
`pretest` 钩子换成先跑这两个再 `vitest run`，不再碰真实数据库的 migrate。

**为什么**：用户直接指出的数据安全问题——测试绝不能碰生产/真实数据这条线此前完全没有。

**推翻 / 取代**：无——是补一道此前完全没有的隔离，不是改已有设计。

**影响**：`plan/backlog.md` 3.27 → `done`（提交 `9568835`）。跑测试前后直接核对
真实库的 `businesses` 行数（4756 → 4756，不变）验证过隔离确实生效。顺带发现一个被大数据量
掩盖的既有测试间污染问题（`tests/local-ai-settings.test.ts` 偶发 403），记在 backlog 的
Unsorted 里，不在这条里顺手修。

---

## 2026-12-27 — 3.25：本机模式隐藏成员和权限

**改了什么**：`SettingsPage.tsx` 原来不分模式一律渲染 `MembersSection`（邀请成员、设置
owner/staff 角色）。本机模式（3.18/3.19）下任何请求都直接解析成那一个本机 owner，和会话、
登录完全无关——这个页面能"添加成员"、"设置密码"，但本机模式下这些操作对谁能访问什么毫无
实际作用，反而暗示这里存在一套其实已经被特意去掉的登录系统。改成 `{!localMode &&
<MembersSection />}`，`localMode` 来自已有的 `useAuth()`（3.18 就暴露了这个字段，
`NavShell` 已经在用它隐藏"退出登录"按钮）。

**为什么**：开始 Stage 3 验收前用户点名要改的三处之一——"本机模式隐藏成员和权限"。

**推翻 / 取代**：无——`role !== 'owner'` 的整页兜底、Business/Stores/Connect-AI 三个区块都
没动。

**影响**：`plan/backlog.md` 3.25 → `done`（提交 `e69e957`）。3.23–3.25 全部完成，用户点名要改的
三处 UI 到此做完——可以开始 Stage 3 验收了。

---

## 2026-12-27 — 3.24：数据页默认只显示常用类型，其余收进"高级"

**改了什么**：`DataPage.tsx` 的 `EntityTypePicker` 原来把 `catalog.listEntityTypes()` 返回的
全部类型平铺成一个按钮列表——目前共 24 种，里面混着积木引擎自己的定义
（`feature`/`view`/`trigger`/`output`/`entity_alias`/`unit_conversion`/`yield_ratio`）、系统
记账用的 `raw_file`/`provenance`，以及本该通过父记录查看、不该单独平铺浏览的子行
（`recipe_line`/`dish_price`/`order_line`）——老板想找 `ingredient`/`dish` 得先扫过这一堆。

新增 `ADVANCED_ENTITY_TYPES`，一张"已知内部/工程类型"的黑名单（上面这 12 个），不在这张名单
里的一律进"常用"列表直接显示；"高级"区默认收起，点一下"显示高级类型"才展开。刻意用黑名单
而不是白名单——以后任何新注册的实体类型（不管是下一阶段加的，还是用户自己的 AI 通过 graph
层临时建的）默认进"常用"可见列表，不需要为了让它显示而改前端代码；只有明确属于"系统/工程"
这一类的才需要加进黑名单。

隐藏不等于不可达：`OverviewPage.tsx` 的"需要处理"区块点进 `order_line` 这类被收进高级区的类型
时，走的是直接设置 URL 的 `type` 参数跳转，`DataPage` 一见 `type` 已经有效就跳过选择器直接显示
对应表格——这条路径本来就不经过选择器，这次改动不影响它。

**为什么**：开始 Stage 3 验收前用户点名要改的三处之一——"数据页只留老板常用的类型，其他收进
'高级'"。

**推翻 / 取代**：无。

**影响**：`plan/backlog.md` 3.24 → `done`（提交 `a3adb85`）。

---

## 2026-12-27 — 3.23：总览页在开店期间始终显示下一步

**改了什么**：`OverviewPage.tsx` 的开店清单（3.11/3.15）原来一旦五项检查里有任何一项不再是零，
就永久切换成完整仪表盘——一个已经建好门店、但还没录供应商/报价/配方/菜品的商户，看到的是一堆
零的仪表盘，而不是"接下来该做什么"的提示。判断条件从"五项全部为零"（`every(data === false)`）
改成"还有任意一项为零"（`some(data === false)`），清单会一直显示到全部五项都有数据为止。
清单顶部新增一行"下一步：XXX"（`nextStepIndex` 取第一个未完成的步骤），对应的列表项本身也加粗，
而不是让五条一样粗细的待办项混在一起，逼人自己找哪一条该做。

**为什么**：这是用户在开始 Stage 3 验收（用真实厨房数据喂给自己的 AI）之前，直接点名要改的
三处之一——"新店的总览页要显示下一步该做什么"。原来的"一次性清单"设计只覆盖了"完全空"这一种
情况，没覆盖"部分录入"这个显然更常见的中间状态。

**推翻 / 取代**：无——只改了判断条件和多加一行提示，没有改变清单本身的五个步骤或完成后切到
仪表盘的逻辑。

**影响**：`plan/backlog.md` 3.23 → `done`（提交 `4f87f6f`）。

---

## 2026-12-26 — 3.22：AI 和人都能看懂的错误

**改了什么**：之前任何写入工具（`create_<entity>`/`update_<entity>`/`batch_create`）都不检查
`patch` 里的字段是否真的在目录里登记过、类型对不对，直接扔给 Writer/Drizzle/Postgres——出了
问题就是原样把底层报错抛出来：`"source" is not a column of this entity type"`（未知字段名，
`writer/registry.ts` 的 `toColumnValues` 抛的裸 `Error`）、`value.map is not a function`
（`allergens` 目录里登记成 `type: 'string'`，但真实列是 Postgres `text[]`，工具 schema 让 AI
传字符串，Drizzle 的数组列序列化器拿到字符串去调 `.map` 直接崩）、以及裸的数据库 constraint
名字。

新增 `src/tools/validate.ts` 的 `validatePatchAgainstCatalog`：在 `create`/`update`（以及
`batch_create` 每一行）写入之前，对照目录登记的字段逐个检查——未知字段名报错且列出所有合法
字段名；每种目录字段类型（`string`/`number`/`boolean`/`date`/`ref`/`binary`/`array`）对应一条
清楚说明"应该是什么样"的消息。`number` 类型的检查刻意要求十进制字符串（如 `"3.00"`），不接受
JS 浮点数——这不只是形状检查，是规则 1（"金额和重量永远是 numeric，绝不是 float"）在工具边界
上的直接体现：现有代码库里所有金额/数量字段本来就全部传字符串，这里只是把隐含约定变成显式报错。
不检查"必填字段缺失"——目录的 `required` 表示数据库列 NOT NULL，不等于"调用方必须传"：好几个
必填列（比如 `raw_file.received_at`）有数据库默认值，真缺了默认值的必填列最终还是会在数据库层
报 `23502`，被下面这层翻译接住。

`schemas.ts` 的 `fieldType` 枚举新增 `'array'`（一列文本值，对应真实的 Postgres `text[]`
列）——和 `'json'`（无约束的 jsonb，view/trigger 自己定义形状，比如 `view.fields` 本身就是个
数组，不该被当成"必须是对象"）区分开。`catalog_fields.type` 在数据库里是不带 CHECK 约束的裸
`text` 列，所以加这个新类型不需要迁移。`core-entities.ts` 的 `ingredient.allergens` 从
`type: 'string'` 改成 `type: 'array'`；`tools/generate.ts` 的 `jsonSchemaType` 给 `'array'`
生成 `{type: 'array', items: {type: 'string'}}`，同时把 `'number'` 对外的 JSON schema 类型从
`{type: 'number'}` 改成 `{type: 'string'}`——工具定义本身如实说明"这是十进制字符串"，比事后
报错更早地堵住 AI 发错形状的路。

`src/tools/execute.ts` 新增 `toToolError`：`executeTool` 现在整体包一层 try/catch，把任何逃出
来的错误都转成 `ToolError` 再抛出——调用方（HTTP 的 `POST /tools/:name`、MCP 的
`CallToolRequestSchema` 处理器）本来就已经在用 `instanceof ToolError` 判断该不该把消息原样返回
给调用者，这一层改动不用碰那两处代码，直接让这个判断在所有情况下都成立。转换规则：已经是
`ToolError` 的直接放行；带 5 位 SQLSTATE `code` 的真实 Postgres 错误，先按 constraint 名字查一张
`CONSTRAINT_MESSAGES` 映射表（目前覆盖 backlog 点名的两个——`orders_store_channel_
platform_order_id_unique` → "这个订单已经导入过了"，`recipe_lines_exactly_one_reference` →
"配方行需要恰好一个原料或子配方"——以及另外几个已知约束），查不到就按 SQLSTATE 代码给一句通用
但安全的话（`23505`/`23503`/`23514`/`23502`）；这个库里每个自定义错误类（`WriterError`、
`CostAggregationError` 等）都在构造函数里设了自己的 `.name`，消息本来就是写给调用方看的，原样
放行；只有 `.name` 是内建 JS 错误名（`Error`/`TypeError`/...）或完全未知的东西，才落到最保险的
通用兜底文案，同时在服务端 `console.error` 记一笔方便调试。`batch_create` 的逐行 catch 块也换成
同一个 `toToolError`，不再自己拼 `error.message`——原来那行同样会把裸错误文本泄出去。

新增 `tests/tool-errors.test.ts`：覆盖未知字段名（报字段名+列出合法字段）、`allergens` 传成
字符串被拒绝、传成数组成功、数组里混进非字符串元素被拒绝、金额字段传浮点数被拒绝、`ref` 字段
类型检查、`update` 只校验实际传的字段、两个具名 constraint 的翻译、以及"没有任何裸 Postgres
错误/TypeError/堆栈文本泄漏出来"——这几条分别在直接调用 `executeTool`、HTTP
（`POST /tools/create_ingredient`、重复下单订单）、MCP（`create_ingredient` 未知字段/坏
`allergens`）三层各验证一遍，对应 backlog 原文"分别在两种接口上测过"。

**为什么**：backlog 原文点名的三个真实报错，根因各不相同（一个是目录和真实列类型不一致、一个
是完全没有字段校验、一个是没有错误翻译层），所以修法也分三块，但共享同一条原则——规则 8/9 要求
AI 的每次写入都可追溯、可审计，一个调用方看不懂的报错等于逼人去猜，猜错了就是脏数据或者干脆
放弃用这套工具。

**推翻 / 取代**：无。`tests/provenance.test.ts` 里两处原来断言 `update_raw_file`/
`update_provenance` 抛出 `WriterError` 实例的测试，改成断言 `ToolError`（消息不变）——这是本条
目特意要的行为变化：`executeTool` 现在保证只抛 `ToolError`，不是测试写错。

**影响**：`plan/backlog.md` 3.22 → `done`（提交 `b990ad7`）。3.18–3.22 全部做完——backlog 原文
「Once 3.6–3.22 are done, the owner feeds NoodleFan's real kitchen data in through their own
AI」这条验收路径所需的阶段性条目到此为止都已合并。

---

## 2026-12-26 — 3.21：把照片和文件交给 AI

**改了什么**：`list_files_to_import`（3.16 留下的工具）之前只注册在 HTTP 的 `GET /tools` 里，
MCP 的工具列表（`src/mcp/server.ts`）没有它——两个入口各自手写了一份"固定工具"列表，容易像这次
一样悄悄分叉。新增 `src/tools/fixed.ts`，把 `batch_create`/`resolve_entity`/`index_entity`/
`list_changes`/`list_files_to_import` 合并成唯一一份 `FIXED_TOOL_DEFINITIONS`，`index.ts` 和
`mcp/server.ts` 都从这一份数组拼出各自的工具列表，不再各写一遍。

`src/mcp/file-content.ts`（新）：MCP 的 `read_raw_file` 现在把文件内容转成 AI 能直接用的形式，
而不是一串 base64——图片变成真正的 MCP image block（长边超过 1568px 才缩放，这个阈值就是
Claude 自己的视觉管线早就会做的下采样上限，缩放不会丢掉模型本来就用不到的细节，用 `sharp`
重新编码成 JPEG）；PDF 用 `pdfjs-dist` 提取纯文本；CSV/Excel 用 `xlsx`（SheetJS）转成纯文本。
`src/mcp/server.ts` 的 `CallToolRequestSchema` 处理器在 `read_raw_file` 返回后调用这个函数，
拿到内容块就直接用，拿不到（文件内容和声明的 mime type 对不上之类）就照旧退回 JSON 文本，不会
让整次调用失败。

`src/tools/execute.ts` 新增 `omitBinaryFields`（和已有的 `encodeBinaryFields` 并列）：
`search`/`list` 结果把二进制字段整个去掉，而不是转成 base64 塞进去——backlog 原文
「`search_raw_file` 和列表结果永远不包含文件内容，只有细节」。这个改动命中两条独立的代码
路径：AI 的 `search_<entity>` 工具（`executeCoreTool` 的 `search` 分支），和人看的
`GET /entities/:entityTypeKey` 列表路由（`index.ts`，`web` 的 `listEntities` 用的就是它）——
两边都要修，因为它们各自直接查数据库、没有共用同一段"去掉二进制"的代码。单行读取
（`read_<entity>`／前端的 `readEntityRow`）不受影响，仍然按原样返回完整内容。

导入页（`ImportPage.tsx`）：文件选择框加了 `multiple`，页面本身变成一个拖放区，一次拖进多个
文件会排队依次上传（遇到重复文件暂停、确认或跳过后继续处理队列里剩下的，不会因为一个文件卡住
整批）。
一批上传完（没有正在处理、没有卡在重复确认）会出现一句话——「接下来对你的 AI 说」＋一句可
直接复制的话（"Read the new file in Void" / 中文对应句，按文件数量自动换单复数），附一个复制
按钮。

**为什么**：backlog 验收案例是「老板把一张超过 3 MB 的手机拍发票照片拖到导入页，对 Claude
Desktop 说"读一下 Void 里新的文件"，AI 能找到它、看到图、把各行录进去，而且都能追溯回这张
照片」——这需要三件事同时成立：AI 能发现这个工具（之前 MCP 那边发现不了）、AI 拿到的是真正
能看懂的图片/文字而不是一串编码过的字节、以及一个人类好操作的拖放入口加上不用自己去想该跟 AI
说什么的提示句。三条缺一都走不完这条验收路径。

`pdf-parse`（最初选的 PDF 库）被换成了 `pdfjs-dist`：`pdf-parse` 自己的 `index.js` 顶层代码
会在 `module.parent` 是假值时跑一个读磁盘上内置示例 PDF 的"调试自测"——动态 `import()` 下
`module.parent` 正好总是假值，于是每次都报一个看着像真的、其实无关的 `ENOENT`。绕过它直接导入
`pdf-parse/lib/pdf-parse.js` 能避开这段代码，但它绑的 pdf.js 是 2016 年的老版本，实测对本次
新写的测试用的最小合法 PDF 仍然不稳定地报"bad XRef entry"（同样的字节，脚本里单独跑能过，
在 vitest worker 里跑不过）——于是直接换成它背后真正维护的库 `pdfjs-dist`，两种环境下都稳定
通过。

**推翻 / 取代**：无——这次动的是 MCP 怎么包装 `read_raw_file`/`search_raw_file` 已有的结果，
以及把两份重复的固定工具列表合并成一份，没有改动 `tools/execute.ts` 的核心读写逻辑。

**影响**：`plan/backlog.md` 3.21 → `done`（提交 `9656523`）；3.22（AI 和人都能看懂的错误）接
下来要做。

**提交**：`9656523`

---

## 2026-12-26 — 3.20：单位换算与出成率，人和 AI 都能用

**改了什么**：`registerUnitConversion`/`registerYieldRatio`（2.1/2.3 留下的积木）之前只有测试在
调，没有任何真实商户真的拥有过一条换算或出成率记录。`src/blocks/unit-conversion.ts` 新增
`STANDARD_UNIT_CONVERSIONS`（克/千克/磅/盎司；毫升/升/液量盎司/杯/夸脱/加仑；个/打，9 条，
都是精确十进制字符串，rule 1）和 `registerStandardUnitConversions`，在
`createBusinessWithFirstStore` 里和其它目录默认值同一个事务里调用一次——新建商户自动拥有，不用
额外步骤。已存在的商户由新迁移 `0025`（对 `catalog_unit_conversions`/`catalog_entity_types`/
`catalog_fields` 都用 `ON CONFLICT DO NOTHING`/`WHERE NOT EXISTS`，可以在已经手动加过部分数据
的库上重复安全执行）原样补齐。新增 `src/catalog/unit-conversion-entities.ts`，把
`unit_conversion`/`yield_ratio` 注册成普通目录实体类型（rule 3/rule 10——不是新写一套专门的
工具代码，而是复用已有的通用 create/update/search 生成机制），`factor`/`ratio`
字段单独标 `riskTier: 'confirm'`，于是创建新换算或出成率自动通过，改一条已有的则总要人工确认
（rule 8，和「改价格要确认」同一个道理：悄悄漂移的成本输入和悄悄漂移的价格一样危险）。
`src/writer/registry.ts` 加上这两个实体类型到物理表的映射，二者就能走生成的
`create_unit_conversion`/`update_unit_conversion`/`create_yield_ratio`/`update_yield_ratio`
工具了。

`src/blocks/yield-loss.ts` 新增纯函数 `ratioFromQuantities(rawQuantity, usableQuantity)`——
backlog 要求「按大白话问出成率：『买 10 磅、能用 8 磅』，并显示算出来的比例」，这个函数就是
那个除法（可用 / 原料，精确除法，不经过浮点数），原料页面的出成率表单和 AI 指南里都复用同一个
算法，保证两边算出来的数永远一致。原料页面（`IngredientDetail.tsx`）新增两个区块：「单位换算
（本原料专用）」——列出已注册的换算、一个新增表单（源单位/目标单位/系数）；「出成率」——显示
当前比例（没有就显示「视为 100% 无损耗」），表单按「买入量/可用量/单位」三个输入框实时算出
比例再提交，而不是让人自己拿计算器除。`DishDetail.tsx` 的成本错误提示（2.4/3.14 留下的）原来
只把缺报价的原料 id 显示成文字，现在解析出原料 id 后渲染成一个按钮，点一下直接跳转到那个原料
的页面——backlog 原文「成本算不出来时，准确说明缺什么、并链接到补充的地方」，之前只做到了
「说明缺什么」，这次补上「链接到补充的地方」。`src/mcp/guide.ts` 新增一节，讲清楚什么时候该加
换算（只对某个原料成立的密度/包装规格，带上 `ingredient_id`，否则会漏到别的原料）、什么时候
该加出成率（会掉重量的处理步骤），以及创建自动过、改已有的要走人工确认这条规则。

**为什么**：backlog 验收案例写得很具体——「80 g 用 $3.00/lb 报价的原料，不用任何手动设置就能
算出手算的那个数」「出成率 80% 会把成本相应抬高」「按箱报价的原料会显示缺什么，补上箱规格后（
人工或 AI 都行）就能算了」——这三条背后其实是同一个缺口：2.1/2.3 两个积木写好了却没有任何
默认数据、任何界面、任何 AI 指引让人真的用上它们，有木有数据库表不等于有产品功能。

**推翻 / 取代**：无——`convertUnit`/`scaleToYield`/`applyYieldLoss` 的算法本身一行没改，这次
只是把它们接上默认数据、Writer、界面和 AI 指南。

**影响**：`plan/backlog.md` 3.20 → `done`（提交 `3f54cfd`）；3.21（把照片和文件交给 AI）接下来要做。

**提交**：`3f54cfd`

---

## 2026-12-26 — 3.19：本机接入 AI 免令牌

**改了什么**：`src/mcp/stdio.ts` 的 token 判定抽成 `src/mcp/session.ts` 的
`resolveMcpSession`：有 token 就照旧用 token（本机模式也一样，token 优先级不变）；没有 token
且处于本机模式（复用 3.18 的 `isLocalMode`），改走 `src/mcp/local-ai.ts` 的
`resolveLocalAiTenant`——先解出本机身份（复用 3.18 的 `resolveLocalModeUser`），查它拥有的
非演示商户：恰好一个就直接用；多个就看 `users.local_ai_tenant_id`（新增的可空列，新建的迁移
`0024`，Settings 里选的）；一个都没有，或者选的那个已经不是它拥有的，就拒绝启动并打印清楚的
错误。业务判断拆成纯函数 `pickLocalAiTenant`（0/1/多个三种分支）单独测试，不依赖哪个身份会被
解出来——整个测试套件并行跑的时候，哪个「本机老板」被解出来是不确定的，纯函数测试才能稳定。
这个连接的 actorId 固定是字面量 `'local-ai'`，永远不是 token 或登录用户——MCP 上本来就没有
approve/reject/undo 工具（`src/mcp/server.ts`/`guide.ts` 本来就没暴露），所以免 token 本身
不会削弱 rule 8。`businesses` 新增 `local_ai_last_connected_at`（本机 AI 真正握手成功后由
stdio.ts 自己写入，同一次迁移里加的列），Settings 的「Connect your AI」区块在本机模式下轮询
显示「已接入 / 尚未接入」。

新增 `src/mcp/claude-desktop-config.ts`：定位 Claude Desktop 自己的配置文件（Windows
`%APPDATA%\Claude\claude_desktop_config.json`，macOS 对应路径，其它平台不支持，提示走
README 手动配置），读不出来的 JSON 一律拒绝改动（不猜、不覆盖），改之前先备份，只合并/删除
`mcpServers.void` 这一个条目，其它条目原样保留。写入的 entry 直接用 `process.execPath` 调
`node`，带上 `--require`/`--import` 两个绝对路径指向 `node_modules/tsx/dist` 下的文件，和
`tsx` 自己命令行工具底层的调用方式完全一样——不经过 `npm`/`npx`，因为手测发现过 `npm run mcp`
会往 stdout 打印非协议文本，污染 MCP 的 stdio 流。同时把 `src/env.ts` 改成相对它自己文件的
位置加载 `.env`，而不是相对当前工作目录——手测发现 Claude Desktop 启动这个子进程时工作目录
不是这个代码库，`.env`（进而 `DATABASE_URL`）加载不到。Settings 新增三个 owner-only 接口：
`/settings/local-ai/connect`、`/disconnect`、`/status`，本机模式之外一律 403（非本机模式下
还是得带 token，走原来「高级」里手动创建令牌那条路）。`ConnectAiSection.tsx` 按
`useAuth().localMode` 分流：本机模式只显示"接入/取消接入 Claude Desktop"按钮和连接状态，不出现
任何令牌相关的 UI；非本机模式下原来创建令牌的表单和配置片段原样保留，挪进一个折叠的`<details>`
"高级"区块里。`README.md`「接入你自己的 AI」一节重写：本机模式的一键流程作为主要说明，手动建
token 那条路降级成"高级"小节，并更新了里面的示例 JSON（絶对路径、不经过 npm）。

**为什么**：3.19 验收要求「点一下按钮、重启 Claude Desktop 就能用，不碰文件、不要 token」，
同时 rule 8（AI 永远不能自己批准）不能因为免了 token 就被削弱；backlog 原文还点名了两个手测时
发现的真实 bug（`.env` 按工作目录加载、`npm run mcp` 污染 stdout），这次直接从根上改掉，而不是
绕过去。

**推翻 / 取代**：无——3.17/3.9 的 token 流程在非本机模式下完全不变；README 里原来
`npm run mcp --prefix ...` 的示例配置被替换为直接调 `node` 的版本（原来的写法仍然能跑，只是
有 3.19 描述的那两个隐患，不再作为首选写法）。

**影响**：`plan/backlog.md` 3.19 → `in review`；3.20（单位换算与出成率）接下来要做。

**提交**：`34aec72`

---

## 2026-12-26 — 3.18：本机建店与启动脚本

**改了什么**：实现了上一条记录定下的本机模式。`src/local-mode.ts` 统一定义 `isLocalMode`
（`HOST` 回环且 `DATABASE_URL` 指向本机）和 `isAllowedLocalRequest`（校验 `Host`/`Origin`
头，拒绝跨站请求）——HTTP 层（`index.ts` 的全局中间件）和未来 3.19 的 MCP 连接共用同一个
判定，不会出现两边定义不一致。`src/auth/local-owner.ts` 新增一个固定邮箱的「本机老板」哨兵
账户：`resolveLocalModeUser` 优先找唯一的真实 owner（排除演示账户和哨兵自己），找不到或有多
个（歧义）就退回哨兵，哨兵也没有就返回 null；`ensureLocalOwnerUser` 按需幂等创建哨兵，密码
是随机值，永远不会被用来登录。`src/auth/actor.ts` 的 `resolveActor` 在会话 cookie 缺失或过期
时，仅本机模式下才退回这个本机身份，带 Bearer token 的请求不受影响（AI 永远不是本机老板）。
`src/setup/service.ts` 的 `performSetup` 不再依赖「用户数是否为零」，改成检查「是否存在非演示
的商户」（更准确地回答「建店是否已经完成」，不会被歧义的本机身份判定影响）；用 Postgres
advisory lock 防止并发提交建两个商户。建店表单只问餐厅名字，门店名、时区、界面语言全部从浏览
器探测后静默提交，连同新老板自己的 `locale` 一起写入——否则登录后界面语言会被哨兵账户的默认
值（中文）盖掉，手测时发现过这个问题。`Start Void.cmd` 作为双击启动脚本：检测端口 3000 是否
已有服务（有就只开浏览器，不重复起进程）、没装依赖就先 `npm install`、再起 `npm run dev` 并轮
询健康检查，失败时留住窗口显示中英文报错。

**手测**：真实起了一个全新的本机 Postgres 库（测试用，验证完已删除），走了一遍：双击脚本等价的
启动流程 → 打开浏览器只看到「餐厅名字」一个输入框，没有登录、邮箱、密码、id 或终端 → 填完直接
落在总览页，导航栏里没有退出登录按钮 → 刷新页面仍然直接进入总览（不再问一次）。中途发现过两个
真实 bug 并已修：(1) `web/vite.config.ts` 的开发代理白名单漏了 `/setup`，导致建店页请求打到了
Vite 自己的服务器而不是后端；(2) 建店时没有把浏览器探测到的界面语言写进本机老板账户的
`users.locale`，导致登录后界面语言被自动按本机老板的默认语言（中文）重置。

**推翻 / 取代**：无——上一条记录已经写明要推翻的旧设计（邮箱密码建店页、基于 TCP 来源地址的
「仅限本机」校验）。

**影响**：`plan/backlog.md` 3.18 → `done`；3.19 的本机 AI 连接会直接复用
`src/local-mode.ts` 的 `isLocalMode` 判定。

**提交**：bf59fde

---

## 2026-12-26 — 本机开发阶段不需要账户登录；简单易用优先

**改了什么**：本机模式（只监听本机、数据库也在本机）下没有登录页、邮箱、密码，打开直接进入；系统自动使用一个内置的本机老板身份，批准和历史仍有记录人。首次使用只问餐厅名字。Stage 3 加一条总要求：更强与更简单之间选更简单。
**为什么**：用户看到登录页后指出开发阶段不需要账户，并强调能简单轻松用上很重要。
**推翻 / 取代**：下一条中「HTTP 接口仍需登录或 token」（仅限本机模式），以及 3.18 原先的邮箱密码建店页和 30 天登录。3.9 的登录代码保留：监听地址一旦不是本机，自动要求登录。AI 永远不能批准，不变。
**影响**：`plan/backlog.md` 3.18、3.19。
**提交**：bf59fde（这条本身先直接提交到了 main，未推送；3.18 实现分支是在它之后拉的，squash
合并时一并带上了这次文字改动，所以指向同一个提交）

---

## 2026-12-26 — 一切操作都能在界面完成；本机接入 AI 不需要令牌

**改了什么**：Stage 3 新增 3.18–3.22：双击启动与首次使用的建店页面、本机 AI 免令牌一键接入、单位换算与出成率可录入、照片交给 AI 读取、看得懂的报错。写明一条要求：老板的日常使用不应需要命令行、复制 id 或改配置文件。
**为什么**：用户试用时发现建店要用命令行、接入 AI 要令牌和手改配置，要求开发阶段不用令牌、全部通过界面使用。同日用虚构数据完整演练录入流程，发现 3.20–3.22 的缺口。
**推翻 / 取代**：3.9 与 3.17 中「AI 接入必须带 token」——仅限本机 MCP 连接。HTTP 接口仍需登录或 token；监听地址不是本机时仍需 token；AI 永远不能批准，这一条不变。
**影响**：`plan/backlog.md` Stage 3；正式部署前须重新启用令牌。
**提交**：e750cb4

---

## 2026-12-26 — 3.16：导入页

**改了什么**：

- 新增两张表（`src/db/import-schema.ts`）：`import_runs`（一次 `batch_create` 调用，
  若带了 `raw_file_id`）、`import_run_rows`（该次调用里每一行的结果快照：
  `status: 'approved'|'pending'|'error'`、`row_id`、**未经类型转换的原始行数据**
  `row_data`——不是转换后的 patch，这样失败的行能原样重新提交给 `batch_create`，不用担心
  Buffer 之类的字段在 jsonb 里序列化出问题）。两张表都**不经过 Writer**：`change_records`
  本身也不是目录注册的实体类型（grep 验证过），`import_runs`/`import_run_rows` 是
  Writer 自己的记账，不是用户/AI 可提议的业务数据，走普通 Drizzle insert，不进
  `writeRegistry`，也不进语义目录。`import_runs.raw_file_id` 是跨 schema 文件的外键——
  drizzle-kit 不能跨文件解析 ESM 的 `.js` 后缀 import（`0016_daffy_grey_gargoyle.sql`
  里 `orders.store_id` 的老办法），所以字段上不写 `.references()`，外键约束手工加进生成的
  迁移 SQL。`raw_files` 新增可空的 `content_hash` 列（目录里登记成普通 `string` 字段），
  只由导入页自己的上传代码路径写入——规则 4 说原始文件"来者不拒"，AI 自己调
  `create_raw_file` 时不受这个限制。
- `src/tools/batch.ts`：`batch_create` 带 `raw_file_id` 时，在现有的逐行循环前后分别插入
  一条 `import_runs` 和一批 `import_run_rows`，并调一次 `notifyChange`
  （`entityTypeKey: 'raw_file'`，一次 batch 一次通知，不是逐行通知）。`raw_file_id`
  指向一个不存在的 `raw_file`（陈旧 id、AI 编造的 id）之前会是一条没捕获的 Postgres 外键
  违反异常、直接变成 500——手动验证时真的踩到了自己写错 id 的这个坑，补了一次存在性检查，
  清晰地抛 `ToolError`。
- 新增 `src/import/service.ts`：状态推导完全从真实数据算出，不发明"AI 说完成了"这种假信号——
  `getImportFiles` 对每个 `raw_file`：没有任何 `import_run_rows` → `waiting`；否则把每一行
  的快照状态解析成"当下"的结果（`approved`→已录入，`error`→失败，`pending`→去
  `change_records` 按 `row_id`+`operation='create'` 查它现在的真实状态——3.13 的待处理队列
  可能早就批准/拒绝/撤销了它，不能永远停在录入那一刻的快照）；任意一行失败 → `has_errors`，
  否则任意一行还在等 → `partly_entered`，否则（全部录入、零失败、零待定、至少一行）→
  `done`。`getImportFileDetail` 额外把"已录入"的每一行解析出它现在的真实记录——复用
  `writer/registry.ts` 的通用按实体类型查表机制（`read_<entity>` 工具用的同一套），不是
  为"从原始文件找到它生出的记录"专门写一遍查询。`findDuplicateRawFile`/`validateUpload`
  （类型白名单 + 20MB 上限）只服务导入页自己的上传按钮。
- 新增 `src/tools/imports.ts` 的 `list_files_to_import` 固定工具（跟 `list_changes`
  同一种不生成、手写的工具，因为读的不是目录实体类型）：列出还没"完成"的文件
  （`waiting`/`partly_entered`/`has_errors`），"读取内容"复用已有的通用 `read_raw_file`，
  不是再加一个工具。
- `src/tools/execute.ts` 发现一个预先存在的真 bug：`read_<entity>`/`search_<entity>`/
  `create_<entity>`/`update_<entity>` 对 `binary` 类型字段（如 `raw_file.content`）返回的
  是裸 `Buffer`，`JSON.stringify` 会把它序列化成 `{type:'Buffer',data:[...]}` 的整数数组——
  技术上无损但 AI 用不了，而且入口的 `coerceFieldTypes`（base64→Buffer）早就是对称处理的，
  出口却没有对称的处理。加了 `encodeBinaryFields`，四处返回点都接上了。手动验证时又踩到
  第二层：`'create'`/`'update'` echo 的 `record.patch` 来自 `change_records.patch`
  （jsonb 列）——Postgres jsonb 没有二进制类型，插入一个 Buffer 会被
  `Buffer.prototype.toJSON()` 序列化、读回来也只是普通对象 `{type:'Buffer',data:[...]}`，
  不再是真 Buffer，`Buffer.isBuffer()` 对它恒为否。`encodeBinaryFields` 补了对这种"反序列化
  过的 Buffer 形状"的识别，不只认真 Buffer。没有回填历史上已经写入 `change_records.patch`
  的旧数据——那是一份审计日志的显示问题，不是业务数据本身错了。
- 新端点（`src/index.ts`）：`GET /import/files`（列表+状态+计数）、
  `GET /import/files/:id`（详情，含每行结果与它生出的记录）、
  `GET /import/files/:id/content`（按 `raw_file` id 直接出原始字节，跟已有的
  `GET /provenance/:id/file` 同一套写法，但导入页拿到的是 `raw_file` id，不一定有
  `provenance` 行）、`POST /import/upload`（薄包装：校验类型/大小、算 sha256、查重复，
  都通过后原样转调跟 AI 完全一样的 `create_raw_file` 工具——规则 10，不是另起一条上传专用
  的业务逻辑）、`POST /import/files/:id/retry-row`（按存的原始 `row_data` 重新调一次
  `batch_create`，生成一条新的 `import_run`，不是改写失败的那一条——保留完整的重试历史）。
- 前端新增 `web/src/pages/ImportPage.tsx`：上传（隐藏的 `<input type="file">`，
  `FileReader` 读成 base64 直接 POST 给 `/import/upload`——没有单独的 multipart 上传
  端点）、文件列表（状态徽章+行数）、文件详情（原始文件预览 + 逐行结果表，失败行可
  "重试"）。`web/src/api/client.ts` 新增对应的客户端函数，`DuplicateUploadError`
  单独处理 409（`request()` 通用封装只透出 `error` 字符串，接不到 `duplicate` 这个结构化
  字段，所以这几个上传相关函数直接用 `fetch`，不走通用封装）。`useLiveUpdates.ts` 补
  `raw_file`→`['import','overview']` 的查询键映射。`web/src/i18n/translations.ts` 新增约
  30 组 `import.*` 键。
- `web/vite.config.ts` 的开发代理踩到了一个新花样的同一类老毛病（3.11/3.12/3.14/3.15）：
  `/overview`、`/import` 这两个 API 前缀**正好**也是前端自己的页面路由名——裸路径
  `/import`（没有子路径）被代理直接转发到后端，后端没有这条裸路由，落到生产构建的静态
  文件兜底，开发模式下硬刷新/直接输入 `/import` 网址就看到一片空白（请求到的是旧
  `dist/index.html`，引用的是不存在的旧哈希文件名）。手动验证时就是这么发现的。修法：
  这两条改成带斜杠的 `/overview/`、`/import/`——真正的 API 调用永远有子路径，裸页面路径
  不再被误伐。`/overview` 这个同类缺口是 3.15 就已经存在、这次顺手一起修的，不只是
  `/import` 自己的。
- `src/db/seed-noodlefan.ts` 的 `wipeTenant`：新增两张表带来新的外键（`import_runs`→
  `raw_files`），再插两行删除，顺序放在已有的 `provenance`/`raw_files` 删除之前——跟
  3.15 遇到的 `sessions_user_id_fkey` 是同一类问题，这次是提前预判、不是出错后再补。

**测试**：`tests/import.test.ts`（9 个用例：四种文件状态的推导、`pending`→批准/拒绝后的
状态变化、详情页解析出真实记录、`list_files_to_import` 过滤掉已完成、`content_hash` 查重、
上传校验的单元测试）、`tests/import-endpoints.test.ts`（5 个用例：上传、按 id 取字节、
查重复与强制上传、类型校验在工具调用前拦截、重试）、`tests/batch.test.ts`
新增一个用例（未知 `raw_file_id` 清晰报错而不是 500）、`tests/provenance.test.ts`
补一个断言（`create_raw_file` 自己回显的 `patch.content` 必须是 base64 字符串，不是
序列化过的 Buffer）。`npm run typecheck`（根目录与 `web` 两份）、`npm run build`、
全量 `npm test`（229/229；`tests/auth.test.ts` 的限流用例偶发超时是已知的并行测试抖动，
单独跑通过，跟这次改动无关）均过。

**手动验证**（开发服务器 + 真实 NoodleFan 种子数据，用设置页自己生成的 API token 当 AI 的
身份调工具）：上传一张图片，页面显示"待读取"；用 `list_files_to_import`/`read_raw_file`/
`batch_create`（真实 HTTP 调用，带 Bearer token，不是绕过 HTTP 直接调函数）模拟 AI 处理
两个文件，列表页在**没有手动刷新**的情况下实时从"待读取"变成"已完成"，行数计数同步更新——
验证了 3.12 的实时更新确实接到了这次新加的页面上；打开有错误的文件详情页，失败行显示准确
的错误原因，点"重试"后生成新的一行、文件行数计数相应变化；上传同一个文件第二次，正确弹出
"似乎已经上传过"提示，可以取消或坚持上传；中英文切换下文案都正确。验证后清理了测试用的 API
token 与登录 session（`wipeTenant` 的已知缺口，3.15 就记过），重新播种 NoodleFan。

**范围内留白，记到了 `plan/backlog.md` 的 Unsorted**（都不是这一项本身该解决的）：
`content_hash` 查重只覆盖导入页自己的上传路径，AI 直接调 `create_raw_file` 不受查重保护；
3.15 的 `getNeededAttention`/`getSystemStatus` 没有借着这次新加的真实信号去填上"导入失败
的行"这项需要关注、把"最近接收文件"换成真正的"最近一次成功导入"——那是总览页自己的改动，
不是导入页该顺手做的。

**提交**：`fa0af3c`

---

## 2026-12-26 — 3.15：总览页

**改了什么**：

- 新增 `src/blocks/timezone.ts`——不引入任何日期/时区库（新依赖要在 PR 里说明理由，
  CLAUDE.md 有规定），用 `Intl.DateTimeFormat` 读两遍的"双重换算"技巧
  （`zonedWallClockToUtc`）把某个门店自己时区下的墙钟时间换算成它对应的 UTC 时刻：先把
  墙钟时间当成 UTC 猜一次，再看这个猜测的时刻在目标时区里读出来是几点，两者的差距就是
  猜测偏了多少。`startOfDayInZone`/`dateOnlyToStartOfDayInZone`/`resolveRangeBounds`（`to`
  永远是不含的右端点）在此基础上解出"今天"/"最近 7 天"/"最近 30 天"/自定义范围各自的
  UTC 边界。刻意没有处理"回拨"那一小时的歧义——按天分桶的销售额场景可以接受这个缺口。
- 新增 `src/blocks/sales.ts` 的 `salesSummary` 计算积木（挂进 `calculationBlocks`，
  `src/features/calculation.ts` 加了 `sales_summary` 这个 block key）。"毛销售额"
  （rule 5，一个指标一个定义）明确定义成 `order_lines.line_total` 之和，不是
  `orders.subtotal`——后者可能是 `NULL`，而"售出数量"必须来自永远有值的
  `order_lines.quantity`，两个指标从同一张表取数才不会互相矛盾，这个定义本身写成了
  `sales.ts` 里的代码注释（"公式必须能展示给用户看"）。因为不同门店可能在不同时区，没有
  一个所有门店共享的"今天"UTC 边界——"全部门店"是按门店各自分别查询、在 JS 里求和，不是
  一条跨门店查询再在行内算时区边界；数据量假设（几家门店，不是几千家）让这个简单做法够用，
  已在测试里验证"全部门店"确实等于"各门店分别查询"之和。
- 新增 `src/overview/service.ts`：
  - `getNeededAttention`——待确认变更数、逐个菜品调 `calculateCost` 收集的"成本无法计算"
    列表（带 id/中英文名/错误信息）、`quotes.preferred` 全为否的原料列表、
    `order_lines.dish_id IS NULL` 的计数。backlog 原文列的"导入失败的行"**没有**做——
    `raw_files`（provenance-schema.ts）目前没有任何状态列，没有真实信号就不编一个假的，
    已记入 Unsorted。
  - `getDataSummary`——五张核心表各自的行数 + 最近更新时间（取该表自己的
    `MAX(created_at)` 和 `change_records.applied_at` 按 `entity_type_key` 取最大值两者
    中较晚的一个）。
  - `getSystemStatus`——数据库（`select 1`）、任务队列（`src/jobs/boss.ts` 新增的
    `isBossRunning()`）、实时连接（`src/events/listener.ts` 新增的
    `isEventListenerConnected()`，只读当前状态、不会为了回答这个问题去主动建一个 LISTEN
    连接）、`lastFileReceivedAt`（`raw_files.received_at` 的最大值，老老实实叫"最近接收
    文件"，不冒充"最近一次成功导入"）。
  - 店铺范围：ingredients/recipes/dishes/quotes 这些表根本没有 `store_id` 列，"按门店"
    这个开关只对销售额和"未匹配订单明细"有意义，其余三个区块天然是全租户范围——这是刻意的
    范围决定，不是漏做。
  - 最初还写了一个独立的 `getRecentActivity`（配一个新端点、一份新的 query 校验）——写完才
    意识到这跟已有的 `list_changes` 工具（3.17）完全重复（同样按 `proposed_at` 倒序、不带
    过滤），于是整段撤回，总览页的"最近动态"直接复用现成的 `listChanges()` 客户端函数
    （rule 10，不为同一件事再写一条积木）。
- 新端点（`src/index.ts`）：`GET /overview/needed-attention`（可选 `?store=`）、
  `GET /overview/data-summary`、`GET /overview/system-status`、
  `GET /overview/sales`（`range=today|7d|30d|custom`，`custom` 必须带 `start`/`end`，否则
  400）。`web/vite.config.ts` 的开发代理路径白名单照 3.11/3.12/3.14 的老毛病又漏了一次——
  这次是漏加 `/overview`，手动验证时四个区块全部"悄悄查不到数据"（React Query 报
  `data cannot be undefined`而不是网络错误）才发现，已经补上。
- 前端重写 `web/src/pages/OverviewPage.tsx`：3.11 遗留的"检查清单"只在五项 `hasAnyRows`
  检查**全部**为否时显示（只要有一项有数据就切到真实看板——这样更符合"全新商户看到清单，
  不是一页全零"这句验收文字），同时顺手修掉它的 `goTo` 函数只设置 `entity` 查询参数、而
  `DataPage.tsx`（3.14）实际读的是 `type` 这个死链接 bug。看板用全局
  `useBusinessStore()`（导航栏自带的门店下拉）提供的 `storeId`/`stores`，没有再给总览页
  单独做一套门店选择器。"未匹配订单明细"没有专门的"只看未匹配"列表可跳（`listEntityRows`
  只支持精确匹配过滤，表达不了 `IS NULL`），退而链接到通用的 `order_line` 列表，已记入
  Unsorted。`web/src/events/useLiveUpdates.ts` 补上 `order`/`order_line`→`['overview']`、
  `change_record`→多追加 `'overview'` 的查询键映射，总览页所有查询都用
  `['overview', <区块>, tenantId, ...]`前缀，一次失效全部命中。
- 翻译：`web/src/i18n/translations.ts` 新增约 40 组 `overview.*` 键（中英文各一份）。

**测试**：`tests/sales.test.ts`（6 个用例，含 America/New_York UTC-5 的午夜边界场景、
"全部门店=各门店之和"的跨时区双门店场景、无 `store_id` 的订单正确被排除）、
`tests/overview.test.ts`（4 个用例）、`tests/overview-endpoints.test.ts`（3 个用例）。
`npm run typecheck`（根目录与 `web` 两份）、`npm run build`（抽查浏览器包没有混进
`node-postgres`/`drizzle-orm/pg-core`）、全量 `npm test`（212/212）均过。

**手动验证**（开发服务器 + 真实 NoodleFan 种子数据）：待关注事项的两类跳转
（菜品/原料直接跳到对应详情页，未匹配订单明细跳到通用列表）；数据概览五行计数与更新时间；
销售额的今天/最近 7 天/最近 30 天/自定义范围全部手算核对；门店选择器切换；系统状态三项
`正常`、"最近接收文件"显示`从未`；通过真实 Writer 路径（而不是种子脚本那种绕过 Writer 的
直接插入）新建一张订单+明细，总览页在数据概览的订单数和销售额的"今天"两处都在数秒内自动
刷新，不需要手动刷新页面——验证了 3.12 的实时更新确实接到了这次新加的区块上。
种子数据本身没有可用于手算核对的订单明细（见下方 Unsorted），验证时手工插入/又清理了一批
测试用的 `order_lines`。

**范围内留白，记到了 `plan/backlog.md` 的 Unsorted**（都不是这一项本身该解决的）：
`raw_files` 没有状态列，"导入失败的行"这项需要关注没法做；"未匹配订单明细"没法深链到只看
未匹配的那个子集；种子脚本给的订单一条明细都没有，导致销售额和未匹配检测没法直接对着种子
数据手算验证。

**提交**：`3c54f0f`

---

## 2026-12-26 — 3.14：浏览与编辑数据

**改了什么**：

- 新增 `src/entities/service.ts` 的 `listEntityRows`——`search_<entity>` 这个 AI 工具（精确匹配、
  上限 100 行）和新的人类可用列表端点，共用同一段查询拼接逻辑（规则 2），不是分别写两份。
  `tools/execute.ts` 的 `'search'` 分支改成调这个函数，行为跟之前完全一致。
- 新端点（都走 `requireActor`，不限店主）：
  - `GET /catalog/entity-types`——列出目录里全部已注册的实体类型及其字段定义，前端的
    "选择数据类型"页面和通用表单都靠它，不是把实体类型清单写死在前端。
  - `GET /entities/:entityTypeKey`——在 `listEntityRows` 之上加了中英文部分匹配（`ILIKE` 命中
    `name`/`name_zh`/`name_en` 这几个"看起来像名字"的字段）、真分页（`limit`/`offset`/总数）、
    按任意目录字段排序或精确过滤。`search_*` 工具本身的协议（精确匹配、100 行封顶、不提示
    还有更多）完全没动。
  - `GET /recipes/:id/scale`、`GET /dishes/:id/cost`——直接调 2.3/2.4 的 `scaleToYield`/
    `calculateCost`，不走 View 机制：View 每行只能挂一个标量计算结果，装不下"配方展开成一组
    原料行"这种数组形状的结果，没有为了塞这一个用例去改 View 的契约。
  - `GET /provenance/:id`（去掉 `rawFile.content` 的 JSON 摘要）与
    `GET /provenance/:id/file`（原始字节，`content-type`/`content-disposition`）——前端不能用
    普通 `<a href>` 或 `<img>` 直接打开，因为这条路由需要 `x-tenant-id` header 和 session
    cookie，改成拿 Blob 再 `URL.createObjectURL`。
- `views/service.ts` 的 `executeView` 单行计算失败不再拖累整个列表：外层包了 try/catch，失败
  的那一行只在自己的 `_error` 字段里带上错误信息，其余行照常返回。backlog 原文点名的这一条。
- 前端：`DataPage.tsx` 作为容器，读 `type`/`id`/`mode` 这三个查询参数（没有改 `Router.tsx`，
  沿用它现成的基于查询参数的路由）；`EntityTypePicker`→`EntityTable`（通用搜索/排序/分页列表，
  新建）→`EntityForm`（通用创建/编辑表单，按目录里的字段类型渲染）或某个实体类型的定制详情页
  →`GenericDetail`（没有定制布局的实体类型走这条，验证"运行时新注册的实体类型不用写代码也能
  浏览编辑"）。三个定制详情页：
  - `IngredientDetail`：供应商报价列表（按 `ingredient_id` 过滤查询 `quote`，标出当前采用）
  - `RecipeDetail`：配方明细（原料或子配方，客户端把 id 解析成名字）、按目标用量换算控件
  - `DishDetail`：对应配方（点击跳转，同时设置 `type`+`id` 两个查询参数，不能只改 `id`）、
    各渠道价格、当前成本（命中 `CostAggregationError`/单位换算失败时，从错误信息里提取原料
    UUID 解析成名字再展示，而不是甩一串 UUID 给店主）
  - `ProvenancePanel`/`ChangeHistory`（复用 3.13 已有的组件）贴在每个详情页底部，"每条记录链接
    回它的来源和历史"
- `EntityForm.tsx` 的 `detectArrayFields`——手动测试时发现 `ingredient.allergens` 目录里登记的
  类型是 `'string'`，但实际列是 Postgres `text[]` 数组（见下，已记入 Unsorted）；没有照着这一
  个字段名写死特判，而是在渲染时通用地检测"这个字段的运行时值是不是数组"，是的话按逗号分隔的
  文本编辑、提交时再拆回数组，对任何类似字段都适用。
- `web/vite.config.ts` 的开发代理路径白名单补上 `/catalog`、`/entities`、`/recipes`、
  `/dishes`、`/provenance`——跟 3.11/3.12 发现的 `/businesses`、`/events` 漏加是同一类疏忽。
- 测试：`tests/entities.test.ts`（13 个用例）覆盖 `listEntityRows` 本身（中英文部分匹配、真分页
  带总数、精确过滤、没有名字字段的实体类型也能正常列出）和六个新 HTTP 端点；
  `tests/view.test.ts` 新增一个用例，构造一个原料完全没有报价的"坏"菜品，断言 View 仍然返回
  全部行，健康的行照常算出成本，坏的那行只是 `cost` 缺失、`_error` 里带着那个原料的 id。
  `npm run typecheck`、`npm run build`（抽查 `pg`/`drizzle-orm/pg-core` 没有混进浏览器包）、
  全量 `npm test` 均过。
- 手动验证（开发服务器 + 真实 NoodleFan 种子数据）：原料列表的中文名搜索、供应商报价列表、
  过敏原数组字段的编辑—提交—进入待处理队列—批准，全程确认是真的 JSON 数组在走，不是被拼成
  字符串；配方页的按目标用量换算（4 份时子配方正确展开成基础原料并按比例放大）；菜品页的"对应
  配方"跳转、当前成本区块在真实种子数据上命中了一个单位换算缺口（下方 Unsorted 记录），正确
  显示"成本无法计算"+具体原料名，且不影响列表里另一个菜品；非定制实体类型（供应商）走通用列表
  /表单的完整创建流程。

**范围内留白，记到了 `plan/backlog.md` 的 Unsorted**（都不是这一项本身该解决的）：
`ingredient.allergens` 这类字段在目录里缺一个真正的"数组"类型；`wipeTenant` 在用户有 session
时删不掉对应的 `users` 行；种子脚本从没注册过任何单位换算，导致两个 fixture 菜品现在都无法
真正算出成本（跟已经记录的"缺报价"是两个不同的缺口）。

**提交**：`690aa7e`

---

## 2026-12-26 — 3.13：待处理队列、历史与撤销

**改了什么**：

- `writer/service.ts` 的 `propose`/`approve`/`reject`/`undo` 全部重写成 `db.transaction` 包住，
  `approve`/`reject`/`undo` 一开始就对那条 `change_records` 行 `SELECT ... FOR UPDATE` 上锁
  （drizzle 的 `.for('update')`）——"同一条待处理变更被同时点两次批准"时，第二个事务会卡在
  这把锁上，等第一个事务提交后再读到的 `status` 已经不是 `pending`，于是干净地报错，而不是
  把同一个 `apply` 跑两遍。`propose` 的"自动批准"分支和"写进 pending"分支也都包进了同一个
  事务，连带 3.12 的 `notifyChange`（见下）。
- 冲突检测（新 `WriterConflictError`，继承 `WriterError`，HTTP 层映射成 409 而不是普通
  `WriterError` 的 400）：`approve` 在真正 `apply` 之前，把这条变更自己涉及的字段在数据库里
  的当前值跟 `previousValues`（propose 时拍的快照）逐字段比较，对不上就说明"这条变更等待确认
  期间，同一行的同一个字段被别的东西改过"，拒绝覆盖，报冲突而不是静默覆盖。`undo` 同理，拿
  当前值跟这条变更自己的 `patch`（它当初写进去的值）比较——如果对不上，说明"撤销这条变更之后
  又有更新的变更改过这一行"，同样报冲突。`create` 操作的撤销也走同一套比较（当前值 vs
  `patch`），不需要另开一条路径。
- 新增 `writer/individual-confirmation.ts`：把 rule 8 的"改价格、改过敏原、推送到外卖平台，
  永远要求单独确认"单独抽成一个不依赖 drizzle/pg 的纯函数 `requiresIndividualConfirmation`
  ——范围定为 `dish_price`（任何操作，因为这张表是 append-only，一次 create 就是一次改价）、
  `dish.price`（另一个会动到售价的地方）、`ingredient.allergens`；供应商报价
  （`quote.price_per_unit`）虽然也是 confirm 档，但报价本来就常改，不算 rule 8 点名的这三类
  "护栏"，仍可批量批准。"推送到外卖平台"目前代码里没有对应的实体类型（rule 12 的范围还停在
  只读导出），所以这条暂时没有可挂的检查点——写了注释说明，不是漏掉。这个判断之所以单独成
  一个零依赖文件，是因为前端 `PendingPage.tsx` 要原样引用同一个函数（不能引用
  `writer/service.ts` 本身，那会把 drizzle/pg 一起打进浏览器包）。
- HTTP 层（`src/index.ts`）新增 `POST /change-records/:id/undo`（店主专属，跟已有的
  approve/reject 同一个模式）、`POST /change-records/bulk-approve`、
  `POST /change-records/bulk-reject`（各带 `{ids: string[]}`，逐个独立处理、逐个汇报成功或
  失败，一个冲突不连累其它——bulk-approve 额外对每个 id 先查 `requiresIndividualConfirmation`，
  命中就直接报错跳过，不调用 `approve`）、`GET /change-records/history`（任何登录成员都能看，
  不像批准/拒绝/撤销那样限店主）。新增 `writer/schemas.ts` 的 `bulkIdsInput`。
- 3.12 的 notify 机制接进了变更本身：`propose` 写入 pending、`approve`、`reject`、`undo` 都在
  同一事务里 `notifyChange(tx, {entityTypeKey: 'change_record', ...})`——"AI 提的改价申请实时
  出现在待处理队列里"就是靠这个；前端 `useLiveUpdates.ts` 的映射表加了
  `change_record: ['pending-changes']`。
- 前端新增 `web/src/pages/PendingPage.tsx`：按状态（待处理/已批准/已拒绝/已撤销）筛选列表
  （复用已有的 `list_changes` 工具，没有新开只读端点），每行展示旧值→新值、提出者、时间、
  `risk_reasons`；待处理的行除非命中 `requiresIndividualConfirmation` 否则带勾选框，批量批准/
  拒绝；已批准的行给"撤销"按钮；每行可展开"历史记录"（调 `GET /change-records/history`）。
  `NavShell.tsx` 的"待处理"导航项加了一个实时数字角标（跟 `PendingPage` 共用同一个
  react-query key，一条 `change_record` 的 `changed` 事件两边一起刷新）。`api/client.ts` 新增
  对应的请求函数，批量请求的输入复用后端的 `bulkIdsInput`（rule 2）。
- **范围内留白，写在这里而不是猜测实现**：backlog 原文要求"链接到它的源文件和行"
  （provenance）。读了 `db/writer-schema.ts` 确认 `change_records` 目前没有任何字段关联到
  `provenance` 表——要做这件事需要加列和迁移，是比这一项本身更大的改动，这次先不做，已经
  记到 `plan/backlog.md` 的 Unsorted 里。
- 测试：新增 `tests/pending-queue.test.ts`（10 个用例，覆盖 backlog 验收原文的每一句）——两个
  并发 `approve` 只有一个成功，行值最终只被改一次；`approve` 在无关字段被动过时不报冲突，
  在变更自己涉及的字段被动过时报 `WriterConflictError`；`undo` 在这一行被更新的变更碰过之后
  报冲突；`undo` 正确恢复旧值，`history()` 里能同时看到原始变更和撤销；
  `requiresIndividualConfirmation` 的分支全覆盖；一条新的 pending 变更确实广播到
  `change_record` 这个 3.12 的实时频道；四个 HTTP 端点测试（bulk-approve 正确跳过
  个别确认项、bulk-reject、undo 端点的 200/409、history 端点）。手动起了开发服务器，用
  "接入自己的 AI"页面现发的真实 API token 当 AI 的身份，对 NoodleFan 的真实数据调
  `update_ingredient`/`update_quote` 工具制造 pending 变更，在浏览器里全程不刷新页面确认：
  变更实时出现在待处理队列、导航角标跟着变、批准后数据库里的值确实改了、撤销后确实改回去了、
  批量批准正确放过普通变更而跳过标了"须单独确认"的那条。

**提交**：`7e31c74`

---

## 2026-12-26 — 3.12：实时更新

**改了什么**：

- 一条 Postgres 频道 `void_events`（`src/events/notify.ts`）承载所有租户、所有实体类型的变更
  通知——`LISTEN`/`NOTIFY` 本身不分频道作用域，过滤放在服务端做（见下）。payload 只装
  id：`{tenantId, entityTypeKey, operation}`，从不带业务值（比如改了价格，频道上只看得到
  "dish 变了"，看不到新价格是多少）。
- "notify 和写操作同一个事务"——`Writer.apply`/`Writer.remove`（`writer/service.ts`）原来是
  裸的 insert/update，现在包进 `db.transaction`，写完表立刻在同一事务里 `pg_notify`；两者
  要么一起提交，要么一起回滚，不会出现"写操作没提交，但浏览器已经被告知要去 refetch"。
- 图层（`graph/service.ts`）一直绕过 Writer（不在 `writeRegistry` 里），所以自己单独补了同样
  的"同一事务"处理——从 `pool.connect()` 取一个连接，手动 `BEGIN`/`COMMIT`/`ROLLBACK`，把
  insert/update 和 pg_notify 捆在一起，`createNode`/`createEdge`/`updateNode` 都补了。
- `src/events/listener.ts`：一个常驻进程里独一份的 `ChangeListener`，专门开一个不进连接池
  的 `pg.Client` 来 `LISTEN`（拿去做 `LISTEN` 的连接不能再还回池里复用）。断线（网络抖动或
  数据库本身重启）自动按固定间隔重连；单例写法照抄 `jobs/boss.ts` 的 `startBoss`/`stopBoss`
  ——幂等，HTTP 服务器和测试都能调用而不会重复启动。
- `src/events/hub.ts`：`ChangeListener` 和多个浏览器连接之间的中间层，按租户订阅。同一
  `(tenantId, entityTypeKey)` 在一个合并窗口（默认 150ms）内的多次变更只广播一次
  "changed"——不这样做的话，3.2 的批量录入工具一次插几十行，会在浏览器那边炸出几十次
  refetch。`ChangeListener` 自己的 `disconnected`/`connected` 事件会让 hub 分别广播全局的
  "offline"/"resync"：监听连接掉线时告诉所有浏览器"不是实时的了"，重连后告诉它们"全量
  refetch 一次"——NOTIFY 本身没有重放能力，断线期间错过的通知没法补发，"恢复后不丢任何
  东西"靠的是重连必做一次全量 refetch，而不是靠记住漏了什么。
- `GET /events`（`src/index.ts`）：按租户的 SSE 端点。浏览器原生 `EventSource` 既不能设
  `Authorization`，也不能设自定义 header（包括 `x-tenant-id`），所以这里绕开了
  `requireActor`/`resolveActor`，直接读 session cookie，租户 id 从查询参数拿，再对着
  `memberships` 表核对——跟 `requireActor` 核对的是同一张表，只是入口不同。用
  `hono/streaming` 的 `streamSSE`，每 15 秒发一次 `ping` 注释防止代理（包括 Vite 的开发代
  理）把它当空闲连接断掉。
- 前端 `useLiveUpdates`（`web/src/events/useLiveUpdates.ts`）：每个租户一条 `EventSource`。
  "changed" 事件按 `entityTypeKey` 查一张小映射表决定要 invalidate 哪个 react-query key
  前缀（目前只有 `store`→`stores`，因为大多数列表页还没做，3.14 之后会继续往这张表里加）；
  查不到映射的实体类型，直接 invalidate 全部查询——范围比严格必要的大，但目前缓存的东西还
  很少，代价很小，换来的是"不会漏发"。每次连接或重连（含首次连接）都做一次全量
  invalidate，"resync"/"offline" 事件也分别触发全量 invalidate / 切到"未连接"提示。
  `NavShell.tsx` 顶部加了 `.shell-not-live` 提示条，接的就是这个 hook 的 `live` 状态。
- 开发环境的 Vite 代理列表（`web/vite.config.ts`）补上了 `/events`——跟 3.11 发现的
  `/businesses` 漏加是同一类疏忽，这次提前查了一遍清单。
- 测试：`tests/live-updates.test.ts` 五个用例，不经过真正的 SSE/HTTP 往返（避免测试依赖
  `streamSSE` 内部 15 秒心跳定时器），直接测 `ChangeListener`+`EventHub`+`Writer`/`GraphLayer`
  这条链路本身：同租户的 Writer 写操作能收到通知、另一租户收不到；20 个并发写操作合并成 1
  次广播（用更大的合并窗口让这条断言在 CI 负载下仍然确定性成立，而不是依赖 150ms 这个生产
  参数本身）；图层的写操作也会通知；真的把 LISTEN 连接的后端进程 kill 掉
  （`pg_terminate_backend`）能观察到 "offline" 然后 "connected" 后的 "resync"；`GET /events`
  的 401/400/403/200 四种情况。手动开两个浏览器标签验证：标签 A 新建门店，标签 B 的门店列表
  不刷新页面就实时出现新门店；手动触发后端进程重启（`tsx watch` 检测到文件改动后原地重启），
  确认连接能自动恢复。

**提交**：`bf094b9`

---

## 2026-12-26 — 3.11：商户、门店与成员管理

**改了什么**：

- "创建和编辑商户：名称、货币、时区、默认语言"——新增 `GET /business`/`PATCH /business`
  两个端点（店主专属，走已有的 `x-tenant-id` 作用域，没有另开一个 `:id` 路径参数去猜别的
  商户）。`POST /businesses`（新建第二个商户，自己当店主）刻意不走 `resolveActor`——跟
  `GET /auth/me`、`POST /me/locale` 一样，这是身份层面的事，不是"当前商户"里的事，新商户
  这时候根本还没有 membership 可核对。`business/service.ts` 把 `initialiseBusiness`
  （CLI/种子脚本用，同时建新用户）和新的 `createBusinessForOwner`（已登录用户用，只挂一个
  新 membership）拆成共用同一段"建商户+首家门店+注册目录"的逻辑，不是复制一份。
- "添加、编辑、停用门店"——门店本来就在 3.6 注册进了目录、挂在 Writer 上
  （`write-registry.ts`），所以 `create_store`/`update_store`/`search_store` 这几个工具
  已经是现成的；没有为此新开专用端点，"停用"就是 `update_store` 传 `active: false`
  （规则 10：功能是积木拼出来的）。
- "添加、移除成员，设置角色；最后一个店主不能被移除"——`business`/`user`/`membership`
  刻意不在 Writer/目录体系里（`write-registry.ts` 原有注释说"等 3.9/3.11"，就是这一条），
  所以新增 `GET/POST /members`、`PATCH /members/:userId`、`DELETE /members/:userId`，和
  `/tokens` 一样是手写端点，不是生成的工具。最后一个店主的保护同时覆盖"移除"和"降级为
  员工"两种操作——降级和移除一样，都会让商户变成零店主。**范围决定**：v1 没有邀请邮件
  （和 3.9 的"密码重置没有邮件"是同一个约束），添加成员时如果这个邮箱还没有 Void 账号，
  店主要在表单里直接给一个初始密码、自己去告诉对方；邮箱已经有账号（同一个人也在另一个
  商户里，3.6 确认过这是真实场景）就直接复用，密码字段被忽略。
- "Connect your AI" 页面——复用 3.9 的令牌创建/撤销，`api_tokens` 新增 `last_used_at` 列
  （`resolveApiToken` 每次真正解析出一个有效令牌就顺手盖个时间戳），列表页"最近连接"就是
  读这一列；新令牌创建后展示的 JSON 配置片段和 3.17 `README.md` 里的那段一样，是模板不是
  实际值——本机 void/app 的绝对路径只有用户自己知道，复制按钮失败（剪贴板权限被拒）时
  静默兜底，片段本身还在页面上，手动复制一样能用。
- "开店清单"——放在总览页（3.15 真正的总览页面还没做，这里先只加清单，其余仍是占位文案）。
  每一步是不是"done"就是对应 `search_<entity>` 工具一次"有没有超过 0 行"的查询，复用现成
  工具，不是新端点；每一步点进去会带 `?entity=<key>` 跳到"数据"页——那也还是占位页（3.14
  还没做），但链接已经指对了地方，等 3.14 读这个查询参数就会真正生效，比现在什么都不链接
  要诚实。
- 修了两个测试浏览器时发现的真实 bug：(1) `web/vite.config.ts` 的开发代理列表漏了
  `/businesses` 和 `/business`/`/members`，导致新建商户在开发模式下直接 404——已经补上；
  (2) `BusinessSection` 的编辑表单用 `useState(businessName)` 只在挂载时取一次初始值，
  切换商户后（同一个组件实例，只是 prop 变了）表单还显示着上一个商户的名称——加了
  `GET /business` 端点让表单改成真正按当前商户拉取数据（而不是盲填），并把表单单独拆成
  一个按 `tenantId` 做 `key` 的子组件，商户一切换就整个重新挂载，不用手写额外的
  `useEffect` 去同步。

**验收**：见 `plan/backlog.md` 3.11 的验收条款；`tests/auth.test.ts` 新增一组用例
（创建第二个商户并成为其店主；两个商户之间数据不串——门店各自独立；店主能读写商户信息、
员工不能；员工打不开成员相关的任何端点；添加全新成员、改角色、移除成员的完整流程；添加
已有账号的成员时复用该账号；没填密码时新成员添加失败；最后一个店主不能被移除也不能被
降级，但第二个店主存在时第一个可以被移除；令牌列表能看到"最近连接"从空变为有值）。
170/170 测试通过，typecheck（后端+前端）通过，`vite build` 通过。用 built-in browser 走完
整条路径：登录、打开设置页、员工账号看到"该页面仅限店主访问"、创建门店并停用/启用、添加
员工成员、创建 API 令牌并看到可复制的配置片段、创建第二个商户后切换器和表单都正确只显示
新商户自己的数据，再切回第一个商户也正确变回来（上面(2)这个 bug 修复前后都实测对比过）。

**提交**：`b16ed99`

---

## 2026-12-26 — 3.10：Web 界面骨架

**改了什么**：

- `app/web/` 下新增 React + Vite 前端（Vite 6、React 18、`@tanstack/react-query` 5——都是
  CLAUDE.md 栈表早就定好的选择，这是第一次真正用上）。路由没引入新依赖：栈表没提路由库，
  五个固定一级页面 + 两个查询参数，手写一个基于 `history.pushState` 的小 router
  （`web/src/router/Router.tsx`）比引入一整套路由库更轻。
- 登录页（`POST /auth/login`，复用后端 `loginInput` 这同一个 Zod schema 做客户端校验，
  不是另起一份）；导航栏（总览/待处理/数据/导入/设置，对应 3.11–3.16 的页面，这里先是
  占位页）；商户/门店切换器（门店复用已有的 `search_store` 工具，没有为此新开端点——
  "功能都是积木拼出来的，不是硬编码"这条对前端一样适用）；语言切换（中文/英文）。
- "选择存在 URL 里"：`?business=<id>&store=<id|all>` 两个查询参数，`BusinessStoreProvider`
  负责把 URL 校准到一个真实存在的值（缺失的、属于别的商户的、名字对不上任何门店的，都会
  被校正，而不是空着）。开发过程中发现一个真实的竞态 bug：门店列表还在异步加载时就把
  "查不到，先当作 all"的临时结论写回了 URL，URL 里原本有效的门店 id 就被 `useEffect`
  自己写掉的 "all" 覆盖——修法是只在门店列表真的加载完、且该 id 确实不在其中时，才判它
  无效；加载中先原样保留，等结果出来再判。用built-in browser 实测过这条路径修复前后的
  区别（刷新页面，之前门店选项会跳回"所有门店"，现在能保住）。
- "语言跟着人走，不是跟着浏览器走"：`users` 表加 `locale` 列（可空补成默认值 `'zh'`，
  check 约束只认 `'zh'`/`'en'`），`GET /auth/me`（session cookie 验证登录状态，不需要先
  选商户——这正是"刷新页面"要解决的问题：得先知道这个 cookie 是谁、属于哪些商户，这件
  事本身不能假设已经选好了商户）和 `POST /me/locale`（改当前登录用户自己的语言偏好）
  两个新端点都因此刻意不走 `resolveActor`——它们回答的问题，或者压根用不到的东西，正是
  "商户选了没有"本身。
- `src/index.ts` 新增生产环境下的静态文件托管：`@hono/node-server/serve-static`（已有
  依赖的另一个子路径，不是新依赖）托管 `web/dist`，注册在所有 API 路由之后，查不到的
  GET 一律回退到 `index.html`（SPA 路由在刷新时才不会 404）。只在 `web/dist` 真实存在时
  才注册，开发模式（Vite 自己的开发服务器）和测试（没跑过 `vite build`）都不会碰到它。
- `npm run dev` 现在用 `scripts/dev.mjs` 同时拉起 API（`tsx watch`）和 Vite 开发服务器
  （没引入 `concurrently`——两个子进程十几行代码能写完，没必要为这一处加依赖）；
  Vite 开发服务器把 `/auth`、`/tools`、`/tokens`、`/change-records`、`/me`、`/health`
  代理到 API 进程，同源，不用管 CORS。`npm run build` 产出 `web/dist`；`npm run typecheck`
  现在顺带跑 `tsc -p web`；CI 新增一步 `npm run build`。

**验收**：见 `plan/backlog.md` 3.10 的验收条款；用 built-in browser 实测过完整流程——
NoodleFan 种子账号登录成功；导航在总览/待处理/数据/导入/设置之间切换，URL 跟着变但
business/store 参数保留；门店切换器正确列出"所有门店"和"主店"；语言切换器选英文后界面
立即变成英文；刷新整个页面后——商户、选中的门店、语言、登录状态——全部原样恢复；375px
视口下导航换行、切换器堆叠，可用不裁切；直接访问 API 端口（不经 Vite）也能加载到同一个
打包好的前端，验证了"生产环境下同一个 Hono 进程托管"这条。新增
`tests/auth.test.ts` 内的一组用例（`GET /auth/me` 不需要 `x-tenant-id`；未登录时 401；
返回的形状和登录一致；修改语言后立即生效且能在下一次 `/auth/me` 里查到；非法语言值被
拒绝）。160/160 测试通过，typecheck（后端+前端两个 tsconfig）通过，`vite build` 通过。

**提交**：`d72fbee`

---

## 2026-12-26 — 3.17：AI 接入——接自己的 AI

**改了什么**：

- 幂等键：`change_records` 加 `idempotency_key`（可空）和一个部分唯一索引（`(tenant_id,
  entity_type_key, idempotency_key)`，只在 `idempotency_key` 非空时生效）。`Writer.propose`
  先按这三个字段查一遍已有记录，有就直接返回那条，不再插入；插入本身也包了一层
  catch，专门接 Postgres 的唯一约束冲突（code `23505`），防的是两次并发重试之间的竞态——
  先查后插天然有这个缝隙，唯一索引本身兜底，catch 只是把兜底的结果变成和先查到一样的
  返回值，而不是让第二次重试直接报错。每个 create/update 工具新增 `__idempotency_key__`
  元字段（和 3.4/3.8 的 `__low_confidence__`/`__entered_by__` 同一套双下划线约定），
  `batch_create` 里每一行也能带自己的键。
- `proposed_by` 不再是一句笼统的 `'ai'`：`ToolContext` 新增 `actorId`，`index.ts` 的
  `/tools/:name` 从 `resolveActor` 解出的 actor 派生（token 是 `token:<id>`，session 是
  `user:<id>`），`executeCoreTool`/`batch_create` 都优先用它。这样"它提交过的变更现在是
  什么状态"才能真的按调用方过滤，而不是所有 AI 调用混在一起。
- 新增 `list_changes`（`src/tools/changes.ts`）：按 `status`/`entity_type_key`/
  `proposed_by`/`limit` 查 `change_records`，最新的在前。不是生成的工具（`change_records`
  不是业务数据，catalog 里没有它的 entity type），和 `batch_create`/`resolve_entity` 一样
  按固定名字分发。backlog 原文里"还缺什么、还没完成"这条没有做成单独工具——现有的
  `search_<entity>` 已经能查出数据缺口（比如 `search_quote` 按 ingredient_id 查不到就是
  缺报价），只有"它提交过的东西后来怎样了"这半句是真正缺的能力，就是 `list_changes`。
- MCP 适配层：`src/mcp/server.ts` 用 `@modelcontextprotocol/sdk`（新依赖——市面上的 AI
  桌面应用要接外部工具走的就是这个协议，CLAUDE.md 2026-12-24 定的"AI 工具走 HTTP 定义"
  没变，MCP 只是把同一套 `generateToolDefinitions`/`executeTool` 包了一层协议转换，没有
  第二套实现）暴露的低层 `Server`：`tools/list` 就是 `generateToolDefinitions` 的结果转成
  MCP 的 Tool 形状（两边的 `inputSchema` 本来就是同一个 JSON Schema 形状，不用转换），
  `tools/call` 直接丢给 `executeTool`，`ToolError` 变成 MCP 的 `isError` 内容而不是让整个
  调用失败——和 HTTP 那边返回 400 而不是 500 是同一个道理。`src/mcp/stdio.ts` 是
  `npm run mcp` 的入口：读 `VOID_API_TOKEN`，用 `resolveApiToken` 解出
  `tenantId`（AI 自己选不了商户），接 `StdioServerTransport`——backlog 明确写了"同一台
  电脑上的 AI 桌面应用"，stdio（子进程）比搭一层 HTTP/SSE 桥接更直接地满足这句话，也更
  符合"薄薄一层，不是第二套实现"。
- 连接指南：`src/mcp/guide.ts` 的 `generateConnectionGuide`，挂成 MCP 的
  `void://guide` 资源。实体和字段列表是从 catalog 现查的（哪天加新 entity type 不用改这个
  文件）；录入顺序、创建前先 `resolve_entity`、不确定就标 `__low_confidence__`、缺值别编、
  重试用 `__idempotency_key__`、做完查 `list_changes` 这些是手写的，中英双语都写了。
- `README.md` 新增"接入你自己的 AI"一节，中英双语：创建 token、Claude Desktop 配置
  JSON 示例、重启后应该看到什么、以及"它能创建和提交变更，但永远批不了"这条是 Writer
  自己强制的，不是 MCP 特意加的限制。
- `npm audit` 新增的几条都是 `@modelcontextprotocol/sdk` 的间接依赖指向本来就在
  `plan/backlog.md` 未分类区登记过的同一批（`@hono/node-server`、`drizzle-orm`、`zod`、
  esbuild/`drizzle-kit`），没有引入新的漏洞。

**验收**：见 `plan/backlog.md` 3.17 的验收条款。新增 `tests/idempotency-and-changes.test.ts`
（6 个用例：同一个幂等键重复 `propose` 只留一条记录；两个并发的重试请求也只落一条，验证
唯一索引真的兜住了竞态；`__idempotency_key__` 端到端生效；同一个键在不同 entity type 下
互不影响；`list_changes` 按 status/entity_type_key/proposed_by/limit 过滤，最新在前；
`proposed_by` 能反映真实调用方而不是写死的 `'ai'`）；新增 `tests/mcp.test.ts`（8 个用例，
用 `@modelcontextprotocol/sdk` 真正的 `Client` 通过 `InMemoryTransport` 连到真正的
`Server`——这就是验收条款里"第二个、脚本化的 MCP 客户端"：列出的工具和 HTTP 一致；
`call_tool` 创建一个供应商；低置信度的 batch 落进 pending 并能被 `list_changes` 查到；
工具列表里没有任何 approve/reject 工具；对不存在的工具报错但连接本身不受影响；
`void://guide` 资源是从当前 catalog 生成的；MCP 上的幂等键重试不产生重复；通过 MCP
提出的价格变更依然要 Writer 自己的确认机制，不是只有 HTTP 那层在挡）。156/156 测试通过，
typecheck 通过。

**提交**：`f4aef2d`

---

## 2026-12-26 — 3.9：登录与权限

**改了什么**：

- 新表 `sessions`（登录会话，cookie 值只存哈希，不存明文——和密码一样"一次性拿到、此后只存哈希"的处理）和 `api_tokens`（按商户发放的 AI 访问令牌，`name`/创建者/`revoked_at`，同样只存哈希，明文只在创建那一刻返回一次）。两张表都和 `users`/`businesses` 同在 `business-schema.ts`，拿到了真正的 Drizzle FK，不用像 `quotes.provenance_id` 那样手工加。
- `src/auth/actor.ts` 的 `resolveActor`：先看 `Authorization: Bearer <token>`，有就按 token 解析（`tenantId` 由 token 自己决定，忽略 `x-tenant-id`）；没有才看 session cookie，解出 `userId` 后拿请求头的 `x-tenant-id` 去查 `memberships`——查不到就 403，不是"表头说了算"。`requireOwner` 把"只有登录的 owner 能批准/管理 token"这条规则做成一个断言函数：`kind: 'token'` 的 actor 没有 `role` 字段，结构上就过不了这个检查，不是靠一个 if 记得去挡。
- `src/index.ts` 的 `/tools`、`/tools/:name` 从"读 `x-tenant-id` 头就信"改成都走 `resolveActor`；新增 `POST /auth/login`（邮箱+密码，失败和"没这个用户"返回同一句话，防止探测邮箱是否注册；按邮箱做了登录失败限流，`src/auth/rate-limit.ts`，15 分钟内 10 次）、`POST /auth/logout`、`GET/POST /tokens`、`POST /tokens/:id/revoke`（三个都要求 owner session）。
- 新增 `POST /change-records/:id/approve` / `.../reject`，只是 `Writer.approve`/`reject` 套一层 owner-only 的壳——完整的待确认队列（列表、批量、历史、undo）是 3.13 的工作；这里只做到让 3.9 自己的验收条款（"token 批准价格变更会被拒"）能对着一个真实存在的端点测试。
- `env.ts` 加 `HOST`，默认 `127.0.0.1`；`index.ts` 的 `serve()` 带上它。新增 `npm run user:reset-password`（`src/db/reset-password.ts`）：没有找回密码邮件，"3.6 的命令也能重置密码"就是指这个。
- `README.md` 的 curl 示例改成先 `POST /auth/login` 拿 cookie，再用 `-b`/`-c` 带着它调用其余接口。

**验收**：见 `plan/backlog.md` 3.9 的验收条款；新增 `tests/auth.test.ts`（9 个用例，走真实 HTTP：没有 session/token 一律 401；登录成功设 cookie 并列出所属商户；密码错和邮箱不存在返回同一句话；连续登录失败触发限流；A 商户的 session 带 B 商户的 id 返回 403；owner 能访问自己商户的数据；staff 能 propose 但批准返回 403；owner 能批准一个 pending 的价格变更，批准后生效；token 能 propose 一次价格变更但批准返回 403——即使同时带着 owner 的 session cookie；撤销 token 后立即失效）。142/142 测试通过，typecheck 通过。

**提交**：`ed867e3`

---

## 2026-12-26 — 3.8：每张核心表都有 provenance

**改了什么**：

- `provenance_id`（可空，FK 手工加在迁移里，原因同 `quotes.provenance_id` 的跨文件限制）补到 `ingredients`、`suppliers`、`recipes`、`recipe_lines`、`dishes`、`channels`、`orders`、`expenses`，以及 3.6–3.7 新加的业务表 `stores`、`order_lines`、`dish_prices`——共 11 张表，各自在 catalog 里登记对应的 `provenance_id` 字段（`type: 'ref'` 指向 `provenance`）。至此除 `businesses`/`users`/`memberships`（没接 catalog/Writer，没有可挂的机制）以外，每张核心表都有 provenance。
- `batch_create`（3.2）原本就按实体类型通用地判断"这张表有没有 `provenance_id` 字段"，所以给 11 张表补字段后它不用改代码就直接对每张表生效——这正是 3.8 自己那条"verify that per table"，验证的是既有机制，不是新功能。
- 新增"手工录入"的 provenance 信号：`__entered_by__`，和 3.4 的 `__low_confidence__`/`__confidence_note__` 一样是双下划线的元字段，加在每个 `create_<entity>`/`update_<entity>` 工具的 schema 上。`tools/execute.ts` 新增 `extractProvenanceSignal`（剥离该字段）和 `attachProvenance`（字段存在、patch 里还没有 `provenance_id` 时才生效；`raw_file_id` 优先于 `__entered_by__`——批量导入里一行同时传两者按前者算）。给出 `__entered_by__` 时，该次写入的 `change_records.proposed_by` 也改用这个人的标识，不再写死 `'ai'`。`batch.ts` 的每行逻辑改为调用同一个 `attachProvenance`，不再自己重复一份 raw_file 专用代码。
- UPDATE 也接入同一机制：人工改一个值、带上 `__entered_by__`，这个字段的新 provenance 会覆盖旧的（旧 provenance 指向的是错误值的来源，新值理应有自己的来源）；不带 `__entered_by__` 的更新则完全不动 `provenance_id` 列（Writer 的 `update` 本来就是按 patch 里出现的列做部分更新，不是整行覆盖）。

**验收**：见 `plan/backlog.md` 3.8 的验收条款；新增 `tests/provenance-every-table.test.ts`（3 个用例：11 张表各批量建一行、都挂到同一个 raw_file 并能通过 `provenance.resolve` 解回该文件和行号；手工录入一个供应商，`__entered_by__` 解回这个人和时间；已经自带 `provenance_id` 的行，`__entered_by__` 不生效）。133/133 测试通过，typecheck 通过。

**提交**：`96e038d`

---

## 2026-12-25 — 3.7：订单明细与各渠道售价

**改了什么**：

- 新表 `order_lines`（订单、菜品、数量、实收单价、小计——下单时冻结，rule 6；没匹配上菜品的平台条目 `dish_id` 留空，原始文字存 `raw_text`）和 `dish_prices`（菜品 + 渠道 + 可选门店 + 生效日期；和 `quotes` 一样按惯例只追加新行，不改旧行）。
- `orders` 加 `platform_order_id`（可空，按门店+渠道唯一，防止报表重复导入出现两条订单）、`subtotal`/`tax`/`tip`/`discount`/`platform_fees`/`net_payout`（都可空、都是 `numeric`）。
- `store_id` 为空时唯一约束不生效（Postgres 的 NULL 不等于 NULL）——这是 3.6 把 `store_id` 设成可空、以后再收紧的直接后果，写进了代码注释里，不是新问题。
- `dish_price` 和 `order_line` 像其它核心表一样接入 catalog 与 Writer 注册表；`dish_price` 的 `createRiskTier` 设成 `confirm`（不只是 `price` 字段）——因为这张表插入新行就是改价格的方式，和 `dish.price` 这种可变字段不一样。
- 新增 `src/blocks/pricing.ts` 的 `resolveDishPrice`：门店+渠道 → 渠道 → `dishes.price` 的查价顺序，写法仿 `blocks/cost.ts` 的 `loadPreferredQuote`（同样是"当前生效值"的查找，不是新模式）。
- 加料/辣度等 modifier 不建模，只存成 `order_lines.modifier_text` 的自由文本；建模问题记进了 `plan/backlog.md` 的 Unsorted。

**验收**：见 `plan/backlog.md` 3.7 的验收条款；新增 `tests/order-lines-pricing.test.ts`（5 个用例：同一菜品在 pickup 和 Uber Eats 不同价；查价顺序门店>渠道>菜品底价；改 dish_price 是 confirm-tier；两行订单冻结实收价格，事后改菜单价不影响已记录的订单；重复导入同一平台订单只留一条）。130/130 测试通过，typecheck 通过。

**提交**：`76ccb98`

---

## 2026-12-25 — 3.6：商户 / 门店 / 用户模型与初始化

**改了什么**：

- 新表 `businesses`（= 租户，`id` 就是别处的 `tenant_id`，故意不带自己的 `tenant_id` 列）、`stores`（属于一个商户，`tenant_id` 指向 `businesses.id`）、`users`（故意不按租户区分，一个人可以属于多个商户）、`memberships`（用户 ↔ 商户，`role` 为 `owner` 或 `staff`）。
- `orders`、`expenses` 加 `store_id`（可空，向前兼容；FK 手工加在迁移里，原因同 `quotes.provenance_id` 的跨文件限制）。
- `store` 和核心表一样接入 catalog 与 Writer 注册表；`business`、`user`、`membership` 故意不接入——加商户/用户/成员是权限操作，不是业务数据写入，还没有 pending/risk-tier 的意义（等 3.9/3.11）。
- `initialiseBusiness`（`src/business/service.ts`）：一个事务里建好商户、第一家门店、owner（含密码哈希），并注册全部 catalog 实体类型。`npm run business:create` 是命令行包装；`src/db/seed-noodlefan.ts` 改成调用同一个函数（带上固定的 `NOODLEFAN_TENANT_ID` 作为 `businessId`），不再自己重复注册 catalog 的那一串调用——这正是 3.6 要防止的"两处会跑偏"。
- 密码哈希用 Node 内置 `crypto.scrypt`（`src/auth/password.ts`），没引入新依赖；3.9 做登录校验时直接复用。
- 开工前按 3.6 自己留的提示（"待用户确认"）问过用户：商户 = 租户、门店在其下、配方/报价/原料在商户内共用——用户确认就是这个意思，设计不用改。

**验收**：见 `plan/backlog.md` 3.6 的验收条款；新增 `tests/business.test.ts`（6 个用例，覆盖一次调用建好商户/门店/owner、新商户的 `GET /tools` 和已有商户列出同样的工具、加第二家门店后订单可按门店区分、`store_id` 在没传时仍为空、一个用户属于两个商户时互不可见、门店只停用不删除）和 `tests/password.test.ts`（4 个用例）。125/125 测试通过，typecheck 通过。

**提交**：`063b9b3`

---

## 2026-12-25 — 更正：内置 AI 之前，数据由用户自带的 AI 喂入（plan v1.5）

**改了什么**：

- 写明一条原则：**Void 是数据核心，AI 是用户自带的**。内置 AI（阶段 7）之前，默认由用户用自带的 AI，通过 Void 对 AI 的支持功能把数据喂进来。Claude 是第一个接入的 AI，不是唯一的一个。
- 新增 3.17「接入用户自带的 AI」，排在 3.9 之后：在现有工具上加一层 MCP 适配、给 AI 读的使用指南、可自查的状态工具、防重复写入。
- Stage 3 的录入方式改回「用户把发票、配方、报表交给自己的 AI，AI 通过生成的工具写入」。界面的作用是查看、核对、改正、批准，不承担大批量手工录入。3.14 去掉快速连续录入等要求，只留简单的新增 / 编辑表单；3.16 去掉不用 AI 的 CSV / 粘贴导入；3.9 补充：同时带 token 和登录 cookie 时以 token 为准，AI 在用户已登录的浏览器里操作也不能批准。
**为什么**：上一条把用户说的「由我来录入」误解成「不靠 AI 手工录入」，用户已更正。
**推翻 / 取代**：下方「Stage 3 加入基础界面与多门店」中「用户自己录数据需要能手动填、能从表格导入」的部分。该条其余内容，包括删除 3.5、录真实数据不是 Claude Code 的任务，仍然有效。2026-12-24「AI 工具用纯 HTTP，不用 MCP server」：HTTP 接口保留，在其上加 MCP 适配——当时写的条件「等真的需要接 MCP 客户端」现已满足。
**影响**：`plan/backlog.md` 3.9、3.11、3.14、3.16、3.17 和 Stage 3 验收；`plan/plan.md` 阶段 3。
**提交**：`669c7b0`（补填——这条写下时提交已经存在，只是占位符还没填）

---

## 2026-12-25 — Stage 3 加入基础界面与多门店（plan v1.4）

**改了什么**：
- 删除 3.5（由 AI 录入粉面王真实数据）。改为**用户本人用 app 录入厨房数据**，作为 Stage 3 的最终验收，不是 Claude Code 的任务。
- Stage 3 新增 3.6–3.16：商户 / 门店 / 用户模型与初始化、订单明细与各渠道售价、全部核心表的来源字段、登录与权限、网页框架、商户与门店管理、实时更新、待确认队列、数据查看与编辑、总览页、导入页。
- 定义三个概念：**用户**可以属于多个商户；**商户**就是租户（`tenant_id`），拥有共用的原料、供应商、报价、配方、菜品；**门店**属于一个商户，订单和支出发生在门店，售价可按门店和渠道不同。
- 实时更新用 Postgres `LISTEN/NOTIFY` + SSE，不引入 Redis。
- AI 的 API token 只能提议，永远不能批准；只有登录的人能批准。

**为什么**：用户要求有基础界面看数据摘要和状态、能实时反映变化、能管理商户，并指出一个老板可能有好几家店。先做这些，是因为用户自己录数据需要能手动填、能从表格导入，也需要能存（新租户目前没有初始化方法）、能核对、能批准（待确认的改动目前没有任何入口可以批准）。同时发现两处会让录入返工的缺口：订单没有菜品、数量和金额；每道菜只有一个售价。

**待用户确认**：「商户 = 租户、门店在其下，配方和报价由商户内各门店共用」是写需求时做的选择，不是用户原话。要改必须在 3.6 开工前改。

**推翻 / 取代**：Stage 3 原先「不包含看板和文件上传界面」的边界；下方「3.5：机制已经齐了」一条中「3.5 留在 todo、由外置 AI 录入」的安排。毛利、预测、预警、可配置图表仍留在阶段 4–5；plan v1.3「权限隔离：界面推后」——基础登录与角色提前到阶段 3。

**影响**：`plan/plan.md` 升到 v1.4；`plan/backlog.md` Stage 3；Unsorted 中「provenance_id 只在 quotes 上有」升为 3.8。
**提交**：41991e3

---

## 2026-12-25 — 3.5：机制已经齐了，卡在真实数据，不是代码

Stage 3（3.1-3.4）全部做完合并之后，按用户指示（"go ahead complete all
stage 3, dont ask me"）继续往下做到 3.5——但 3.5 和前四条性质不一样：它的
验收标准是"用 3.1-3.4 建好的工具，把粉面王真实的食材、供应商、报价、配方、
菜品、渠道、订单、开支录进去，替换掉 `seed-noodlefan.ts` 里那份示意性的
fixture 数据"（backlog 原文）。这个 session 没有粉面王真实的经营数据，也
不应该编造看起来"真实"的数据去冒充录入完成——那样会违反 rule 9（每一个值
都必须能追溯到真实的发票、报表或者人），也背离这一条验收标准本身的意义。

**确认机制本身是通的**：3.1-3.4 自己的测试已经把整条链路走了一遍——
`create_raw_file` → `batch_create`（带逐行 provenance 和逐行置信度信号）→
`resolve_entity` → confirm 级字段落 `pending` → `create_quote` 带着
`provenance_id`——全程走生成的工具接口，没有一处手写 SQL。缺的不是工具或
机制，是粉面王真实的那些数据。

**发现的真实缺口**（记到 Unsorted，不是悄悄绕过）：`provenance_id` 目前只
在 `quotes` 上有（1.4 最早接的那一条）——`ingredients`/`suppliers`/
`recipes`/`dishes`/`channels`/`orders`/`expenses` 这七张核心表都没有。真
录入粉面王数据时，除了 quote 以外的每一行都没地方记它的来源——rule 9 今天
实际上只在 quote 上成立。不是 3.5 顺手能改的一行代码：是七张表各自一列 +
目录字段，每张都要单独决定是必填还是先留 nullable（和 `quotes.
provenance_id` 自己当年的做法一样）。

**做的决定**：3.5 留在 `todo`，在 backlog 里它自己的验收标准下面直接写明
"卡在真实数据，不是代码"——按 `plan/plan.md` §三的设计（这个项目自己的
历史记录已经确认过），Stage 6 之前，真正往这个 app 里喂数据的 AI 层是
用户自己另开的 Claude session，通过 `GET /tools`/`POST /tools/:name` 调用
——不是这个改代码的 session。等用户（或者他自己那个外置 AI session）真的
对着跑起来的 app 录完数据，再回来把 3.5 标 `done`。

**提交**：15ca234（纯文档改动，直接提交到 main，没有开 PR）

---

## 2026-12-25 — 3.4：调用方可以把写操作标成低置信度（risk_reasons）

**问题**：rule 8 的 risk tier 之前完全是目录里的静态配置（这个字段/这个
实体类型是 auto 还是 confirm）——没有"这次这一条数据，产出它的人/AI有多
确信"这个维度。OCR 识别出来的价格，哪怕 `price` 字段本身在目录里是 auto，
抽取 AI 自己标的"不确定"也应该单独让这一条等人确认，而不是把 `price`
字段在目录里整体改成 confirm（那样会让所有其它、确信的价格写入也跟着
变慢）。

**做了什么**：

- `Writer.propose` 新增两个可选输入：`lowConfidence`（boolean）和
  `confidenceNote`（自由文本）。`lowConfidence: true` 只会把这次写操作的
  risk tier 往 `confirm` 推，永远不会把目录本来就标 `confirm` 的字段拉回
  `auto`——`resolveRiskTier` 改成同时看目录和这个信号，两者任一说
  `confirm` 结果就是 `confirm`。
- `change_records` 加一列 `risk_reasons`（jsonb 字符串数组，新迁移
  `0015_risk_reasons.sql`，单步新增列，不需要回填）——记录"为什么"落到
  confirm：`'catalog_risk_tier'`、`'caller_flagged_low_confidence'`，或两个
  都有；给了 `confidenceNote` 且确实落到 confirm 时，再追加一条
  `'caller_note: ...'`。只在真正需要人去看 pending 时才写这些，auto 通过
  的写操作这一列是 null。
- **接到生成的工具上**：每个 `create_<entity_type>`/`update_<entity_type>`
  工具的输入 schema 现在多两个固定字段 `__low_confidence__`/
  `__confidence_note__`（双下划线前后缀，保证不会和任何目录字段撞名）——
  `tools/execute.ts` 在把输入变成 patch 之前先把这两个摘出来
  （`extractConfidenceSignal`，和 `coerceFieldTypes` 一样是"字段相关的
  通用处理放一个地方"的做法），再传给 `Writer.propose`。`batch_create`
  （3.2）里每一行也能单独带这两个字段——一批 50 行里 OCR 不确定的那一行
  单独等确认，不连累其它 49 行，也不会悄悄自动过。

**没做的**：没有在目录里加任何新字段或新实体类型——这整个机制是纯粹的
"调用参数 + Writer 内部逻辑"，不是目录数据，因为"这一次这条数据有多确信"
本来就是每次调用才知道的事，不是这个字段/实体类型本身的静态属性。

**验收**：`tests/writer.test.ts`——同一个 auto 的实体类型，一次正常创建
approved，一次带 `lowConfidence: true` 的创建 pending，`riskReasons` 分别
是 `null` 和 `['caller_flagged_low_confidence', 'caller_note: ...']`；已经是
confirm 的字段（`allergens`）不需要 `lowConfidence` 也会 pending，原因是
`['catalog_risk_tier']`；两者都给时两个原因都在。`tests/tools.test.ts`
新增一条验证 `__low_confidence__` 能通过生成的 `create_ingredient`/
`update_ingredient` 工具生效。`tests/batch.test.ts` 新增一条验证批量导入
里某一行的 `__low_confidence__` 只影响那一行。

**提交**：496b62a

---

## 2026-12-25 — 3.3：把 1.7 的实体归一暴露成工具（resolve_entity / index_entity）

**问题**：1.7 做的 `resolveEntity`/`indexEntity` 是 `src/vector/service.ts`
里两个普通 TypeScript 函数——只有这个代码库自己的代码能调用。rule 4 说
"AI 永远不直接对核心表写 SQL——它调用从目录生成的工具"，在这两个函数被
暴露成工具之前，驱动录入的外置 AI（Stage 7 之前，用户自己那个 Claude
session）根本没有办法用上实体归一这件事——这正是 3.3 要补的那一块。

**做了什么**：新增两个固定工具（和 3.2 的 `batch_create`一样，不是按实体
类型生成的——归一这件事对所有实体类型都是同一套机制，不是每种类型一个）：

- `resolve_entity`：`{entity_type_key, text, limit?}` → 直接透传给
  `resolveEntity`，返回带相似度分数的候选行。本身不写任何东西——"低置信
  度候选不会自动合并/自动创建"这条验收（1.7 已经靠 `resolveEntity` 本身
  只读来满足）在这里不需要额外代码，只是把同一个只读函数开放出来。
- `index_entity`：`{entity_type_key, entity_id, field_key, text}` → 透传给
  `indexEntity`，让某一行的某个字段变得可以被 `resolve_entity` 找到。刻意
  没有挂到 `create_<entity_type>`/`batch_create` 上自动触发——维持 1.7 自己
  的决定（"不要耦合到 Writer 的写操作"，类比 2.8 不自动把 Trigger 挂上
  pg-boss 调度）；调用方自己决定哪个字段的内容值得被索引。
- "合并后两个原始字符串都保留，且可撤销"——这条也不需要新代码：1.7 已经
  把 `entity_alias` 接进了 Writer（`createRiskTier: 'confirm'`），已经是
  可撤销的。3.3 要做的只是让 AI 能先看到候选，决定权仍在 AI/人。

**验收**：`tests/resolve.test.ts`——创建"牛腩"并索引后，用"beef brisket"
去 `resolve_entity` 能找到同一个 ingredient，相似度 > 0.9（用 stub 的
embedding，不是真调 OpenAI——和 1.7 自己的 mock 测试一个道理，真实跨语言
匹配能力已经在 1.7 的真 API 测试里验证过）；明显无关的向量相似度 < 0.1；
两个工具本身都不会往核心表写任何东西；未知实体类型会被两个工具一致拒绝。

**提交**：9bc2314

---

## 2026-12-25 — 3.2：批量录入工具（batch_create）

**做了什么**：新增一个固定工具 `batch_create`（不是像 create/read/update/
search 那样按实体类型生成的）——接受 `{entity_type_key, raw_file_id?,
rows: [...]}`，对每一行调用 `Writer.propose`，效果等同于逐行调用
`create_<entity_type>`。这是 Stage 3 引言里说的"CSV 批量导入和拍照发票
AI 抽取，从这个代码库的角度看是同一回事"——两者都只是"一批行，归属于
同一份原始文件的证据"，所以只做一个工具，不是每种来源格式一个。

- 挂在 `tools/execute.ts` 的 `executeTool` 里，按工具名精确匹配
  `'batch_create'`，不走 `parseToolName` 的 `<operation>_<entity_type>`
  约定（用动态 `import('./batch.js')` 避免和 `execute.ts` 之间的静态循环
  依赖——`batch.ts` 需要从 `execute.ts` 拿 `coerceFieldTypes`/`ToolError`）。
  `GET /tools` 里和生成的工具列在一起，照样能被发现。
- 只接受已经在 `writeRegistry` 里的实体类型（核心表/feature 等），graph
  层的实体类型直接拒绝——`batch_create` 是"批量走 Writer"，graph 层本来
  就没有 Writer 这一步。
- 每一行独立 try/catch：一行失败（缺字段、字段名打错）只记一条
  `{index, status:'error', error}`，不影响其他行，也不会让整批调用抛出。
  返回状态用 Writer 自己的词汇（`approved`/`pending`/`error`），没有另造
  一套"created/pending/error"——backlog 条目里的"created"按"Writer 判定
  为 approved"理解，避免同一个状态出现两种叫法（rule 5 的精神）。
- **归属到 raw_file**（接住 3.1）：给了 `raw_file_id` 时，如果该行自己没带
  `provenance_id`，且目标实体类型确实有 `provenance_id` 字段（目前只有
  `quote`——rule 4 描述里提到"扩展到其它核心表列是后续工作，不受这里阻
  塞"，所以没有 `provenance_id` 字段的实体类型就是单纯跳过这一步，不是
  bug），就先用 Writer 给这一行建一条 `provenance`（source: raw_file，
  locator 是"row N"），再把新 provenance 的 id 塞进这一行的 patch。

**验收**：`tests/batch.test.ts`——50 行 ingredient 一次性导入，50 条
change_records；3 行里 1 行字段名写错，其余 2 行照样成功且各自状态正确；
同一批里不同字段各自的 risk tier（如 dish 的 price 走 confirm）仍然分别
生效；给 `raw_file_id` 的一批 quote，每一行的 provenance 都能精确追回同
一个 raw_file；对 graph 层实体类型的调用直接报错。

**提交**：5daeaad

---

## 2026-12-25 — 3.1：raw_file / provenance 接回 Writer，二进制走 base64

**问题**：`create_raw_file` / `create_provenance` 这两个生成的工具之前会落到
`tools/execute.ts` 的 graph 分支（因为两者当时不在 `writer/registry.ts` 的
`writeRegistry` 里），而不是它们在 `provenance-schema.ts` 里的真实表——证据
会被当成 graph 节点存掉，`quotes.provenance_id` 也就指不到真实的 provenance
行。这是在拆 Stage 3 时发现的（见上面 "Stage 3 拆成 backlog 条目" 那条）。

**改动**：

1. `raw_file`、`provenance` 加进 `writeRegistry`——和 feature/view/trigger/
   output/entity_alias 一样的待遇：走 Writer，拿到统一的 change_records 审计
   和 rule 8 的 risk tier（两者 `createRiskTier` 维持默认 `auto`——rule 8 要
   人确认的是"写进核心表的内容"，不是"证据被存下来"这件事本身）。
2. **immutable 的强制**：rule 4/9 说原始文件"永不修改"，`provenance/service.
   ts` 自己的注释也说"故意不提供 delete"——但单纯注册进 `writeRegistry` 会让
   通用的 `update_raw_file`/`update_provenance` 工具第一次变得"能用"，这是
   新引入的违反硬规则的途径。没有为此加一个 catalog 字段（这两个类型是目前
   唯一需要它的），而是在 `writer/service.ts` 的 `Writer.propose` 里加一个
   `IMMUTABLE_ENTITY_TYPES` 集合——`update` 操作命中就直接抛 `WriterError`。
   如果以后有第三个类型需要同样的约束，再把它提升成 catalog 数据（类似
   `createRiskTier`）更合适。
3. **二进制怎么过 JSON 接口**：`raw_file.content` 是 `bytea`。没有新开一条
   二进制上传路由，而是让它以 base64 字符串的形式随 JSON 走——catalog 的
   `fieldType` 加一个新值 `'binary'`，`tools/generate.ts` 按 OpenAPI 的惯例
   生成 `{type: 'string', format: 'byte'}`，`tools/execute.ts` 原来专门管
   `date` 字段 ISO 字符串转 `Date` 的那个函数（改名 `coerceFieldTypes`）顺手
   把 `binary` 字段的 base64 转成真正的 `Buffer`，再交给 Writer。选 base64
   而不是独立的文件上传端点，是因为本阶段的"photo-sized"量级（几百 KB 的
   发票照片）放大 33% 还是能接受的；真遇到更大的文件（比如视频）再考虑单独
   的二进制路由，不是现在的问题。

**没做的**：没有给 `provenance.note` 加 catalog 字段（当前没有用例需要它，
维持之前的选择）；`raw_file`/`provenance` 的 `createRiskTier` 代码上没有显式
写 `'auto'`，因为那本来就是默认值，只在注释里说明。

**验收**：`tests/provenance.test.ts` 新增两个测试——(1) 完整走生成的工具
`create_raw_file → create_provenance → create_quote`，带一个 300KB 的二进制
payload，核对存下来的字节和原始字节完全一致，`quote` 的 `provenance_id` 精确
指回那条 provenance 行；(2) `update_raw_file`/`update_provenance` 必须抛出
`WriterError`。

**提交**：9cf8ba0

---

## 2026-12-25 — 1.7：向量索引与实体归一

**做了什么**：`src/vector/service.ts`——`embedText`（调 OpenAI `text-embedding-3-small`，
用原生 `fetch`，没装 `openai` 这个包——这一步需要的只是"把文本变成向量"这一个 HTTP 请求，
装整个 SDK 不好在 PR 里justify）、`indexEntity`（算好向量存进 `entity_embeddings`，同一个
entity+field 再次调用是覆盖，不是堆重复行）、`resolveEntity`（拿查询文本的向量，用
drizzle-orm 自带的 `cosineDistance` 在同 tenant、同 entity_type_key 范围内找最近邻，按
`1 - distance/2` 转成 0~1 的相似度分数返回候选，不做任何自动合并）。

`src/db/vector-schema.ts` 两张新表：`entity_embeddings`（向量本身，不登记进目录、不走
Writer——跟 2.8 的 `trigger_firings` 一个道理，是机制自己留的记账，不是人/AI 要编辑的业务
数据）；`entity_aliases`（一次解析结果变成的"合并"，登记成目录实体类型 `entity_alias`，
`createRiskTier` 写死 `confirm`——不管匹配置信度多高，合并两个身份这个动作永远要人确认）。

**关键设计——"低置信度不自动合并"怎么落地**：`resolveEntity` 本身是只读的，从不创建、不合并
任何东西，只返回打了分的候选——"要不要采信这个候选"完全交给调用者（人或外置 AI）决定。
真正提交一次合并，是单独、明确地调 `create_entity_alias`，走 Writer，`confirm` 等级写死。
这样"低置信度不自动合并"这条验收标准，靠 `resolveEntity` 的只读性质 + `entity_alias` 的
固定风险等级就天然满足了，不需要等 3.4（规划中、还没建的"置信度升级"通用机制）先做完——
原本以为这里会卡住，想清楚之后发现根本不需要那个机制。

**没有建的（留到真正用得上再建）**：pgvector 的 HNSW/IVFFlat 索引——粉面王这个规模（几百行）
顺序扫描 + 算余弦距离足够快，加索引是过早优化；需要同步调 OpenAI 还是走 pg-boss 异步算
（2.8 刚搭好这条路）——`indexEntity` 目前是同步的显式调用，不挂在任何 Writer 写入上自动触发
（跟 2.8"建 Trigger 不自动注册进 pg-boss"一个道理），异步化留给真正慢到有问题那天。

**测试**：`tests/vector.test.ts`——一组用 mock 过的 `fetch` 做的纯逻辑测试（排序、覆盖式
重建索引、tenant/entity_type 隔离、key 缺失时报 `VectorError` 而不是裸的 fetch 错误、
`entity_alias` 创建永远进 `pending`），外加一个单独、不 mock、真的打 OpenAI 的测试
（`describe.skipIf(!process.env.OPENAI_API_KEY)`，CI 没配这个 secret 会自动跳过，本地
因为 key 已经放进 `.env` 了会真的跑）——验证"牛腩"和"beef brisket"真的被判成同一个东西，
置信度分数 > 0.5。这是唯一真正验证 1.7 验收标准的测试，其余都只是测我自己代码的机制对不对。

**影响**：`src/db/vector-schema.ts`、`src/catalog/vector-entities.ts`、`src/vector/service.ts`
（新建）；`src/env.ts`（加 `OPENAI_API_KEY`，设成 optional——大部分脚本/测试不需要关心它，
真的调用时 `VectorError` 会报清楚缺了什么）；`src/writer/registry.ts`（注册 `entity_alias`）；
`src/db/schema.ts`、`drizzle.config.ts`、`drizzle/0014_vector_index.sql`、
`src/db/seed-noodlefan.ts`（`wipeTenant` + 目录注册）；`.env.example`（记录这个变量，值留空）；
`tests/vector.test.ts`（新建）。`npm test` 100/100（93 原有 + 7 新增，含真实 OpenAI 调用）、
`npm run typecheck`、`npm run seed` 全部跑过。

**CI 跑的时候，本地没发现的两个坑**：
1. CI 的 runner 把没设的环境变量呈现成空字符串 `""`，不是 `undefined`——`OPENAI_API_KEY`
   的 schema 写了 `.optional()`，但 `.optional()` 只在值是 `undefined` 时放行，空字符串还是
   会被 `.min(1)` 挡住。改成先把 `""` 预处理成 `undefined` 再校验。
2. `tests/vector.test.ts` 里 mock 了 `fetch` 的那组测试，本地全过是因为本地 `.env` 里真的有
   一把 key——`embedText` 在调 `fetch` 之前会先检查 key 存不存在，mock 了 `fetch` 不等于
   mock 了这道检查。CI 没有这个 secret，三个测试全挂在"key 没设"而不是测试本身的逻辑上。
   改成那组测试自己在 `beforeAll` 里塞一个假 key，不依赖环境里到底有没有真的 key。

**提交**：0422117

---

## 2026-12-25 — 1.7 的 embedding 供应商决定：OpenAI

**推翻 / 取代**：推翻 1.7 条目里 2026-12-24 那条"blocked，等用户选供应商"的记录——用户在
对话里问"claude 不行吗"，查了 Anthropic 官方文档确认 Anthropic 自己不提供 embedding 模型
（官方推荐 Voyage AI），把 OpenAI / Voyage AI / Cohere 三个选项连同各自的 API key 要求说清楚
后，用户选了 **OpenAI**（`text-embedding-3-small`/`-large`）。

**改了什么**：`plan/backlog.md` 的 1.7 条目状态从 `todo (blocked)` 改回 `todo`，写明选的供应商
和需要的环境变量（`OPENAI_API_KEY`，加进 `app/.env`，不提交到 git，并要在 `src/env.ts` 的
schema 里加这个字段）。Stage 3 开头"Open going in"里那条、以及 3.3 条目里的说明，都同步改成
"供应商已经定了，3.3 还要等 1.7 真正建好"，不再说"等用户决定"。

**为什么**：这个决定本来不紧急（1.7 刚排进 backlog 时就说了"skipped for now, resume once a
provider is picked"），但现在 Stage 3 的 3.3（录入时的实体归一）直接依赖它，是这次 Stage 3
scoping 顺带把它从"将来再说"变成"现在就挡路"的。

**影响**：`plan/backlog.md`（1.7、3.3、Stage 3 header 三处文字）。没有动代码——`OPENAI_API_KEY`
真正加进 `.env`/`env.ts` 是 1.7 自己实现时的事，不是这条记录本身要做的。

---

## 2026-12-25 — Stage 3（低摩擦录入）拆成 backlog 条目

**改了什么**：`plan/backlog.md` 新增 `# Stage 3` 小节，共 5 条（3.1–3.5），对应
`plan/plan.md` §四 Stage 3 那一行："批量导入（Excel / CSV / 平台报表）、拍照与发票 AI 抽取、
实体归一、低置信度进待确认队列；目标：粉面王全部数据录入完毕"。

**关键判断——"拍照与发票 AI 抽取"在到 Stage 7 之前不需要 Void 自己有 OCR/视觉模型**：
`plan/plan.md`§三开头就写了"前六个阶段由开发者本人用 Claude 当 AI 层（通过阶段 1 生成的工具
接入）"——Stage 3 的"AI 抽取"不是例外：是另一个 AI 会话（用户自己的）看着照片/报表/表格，
抽取出结构化数据，再通过同一套生成的工具写进来。这意味着"Excel/CSV 批量导入"和"发票拍照
AI 抽取"从这个代码库的角度看是同一个工程问题——"接受一批行，每一批归属到同一个原始文件的
provenance"——不是两条分开的流水线，所以 3.2 只设计了一个通用的批量写入工具，没有按来源格式
拆成两个。

**顺带发现，不是凭空猜的**：排查"外部 AI 该怎么调用工具存证据文件"这条路径时，发现
`create_raw_file`/`create_provenance` 这两个自动生成的工具其实是坏的——`raw_file`/
`provenance` 都没有登记进 `writer/registry.ts` 的 `writeRegistry`，所以调用它们会走进
`tools/execute.ts` 的图层通用分支（`executeGraphTool`），而不是 `raw_files`/`provenance`
真正的表和 `Provenance` service 的 bytea/只增不改逻辑——外部 AI 调用看起来最自然的那个工具，
实际上悄悄走错了地方。3.2 之前先排了 3.1 专门修这个，否则后面所有批量/溯源相关的条目都建立在
一个坏掉的地基上。

**1.7 的卡点现在直接挡在 Stage 3 的路径上**：1.7（向量索引/实体归一）早先因为"要选一个跨
语言 embedding 供应商，这是用户的决定，不能替用户猜"而暂时跳过，当时还不紧急。现在 3.3（录入
时的实体归一——"牛腩"="beef brisket"=供应商的产品编码）直接依赖它，所以这个决定现在真的
挡路了，已经在 Stage 3 的"Open going in"里标出来，并在对话里问了用户要不要现在就定。
3.1/3.2/3.4 不依赖它，可以先动。

**没有决定、留给 3.1 实现时再定的**：照片的二进制内容到底怎么通过 JSON 的 `/tools/:name`
接口传过来（base64 编码进某个字段，解码时跟 `coerceDateFields` 处理日期字段一样加一步转换，
还是干脆开一个独立的二进制上传接口）——`raw_files.content` 目前故意没有登记成目录字段，
所以这个问题目前完全没有代码存在，留给 3.1 的 PR 具体决定并说明原因。

**推翻 / 取代**：无——新增，不是推翻。
**影响**：`plan/backlog.md`（新增 Stage 3 五条，`## Unsorted` 位置不变，仍在 Stage 3 条目之后）。
没有动代码，纯 scoping。

---

## 2026-12-25 — 2.9：输出积木 v1（从计算值生成一行文本，止步于生成）

**模型**：`Output` 跟 2.5/2.7/2.8 的 `Feature`/`View`/`Trigger` 同一套模式——新建 `outputs`
表（`template`: 带 `{{字段}}` 占位符的文本模板，`calculations`: 2.5 的 Calculation block
实例数组），登记成目录里的 `output` 实体类型，登记进 Writer 的 `writeRegistry`——创建/编辑走
同样的 pending/风险分级/撤销路径，四个 AI 工具免费拿到。

**跟 View（2.7）的计算附件比，少了 row_field/row_param**：View 要从"某一行"里取一个字段喂给
计算 block；Output 根本没有"行"的概念——每次渲染时调用方直接传一个扁平的 values，里面既有
模板要用的静态字段（比如菜名），也有计算 block 要用的参数（比如 recipeId）。
`runCalculationBlock` 内部的 Zod schema 本来就会自动挑出它要的字段、忽略其余的，所以整个
values 可以原样传给计算 block，不需要再写一层参数映射。

**占位符替换**：`{{key}}` -> `String(values[key])`，不是通用模板引擎——没有循环、条件、
表达式，因为目前没有任何真实场景需要这些（`plan.md` 的"积木抽象过度"警告又一次适用）。
缺值的占位符直接抛错，而不是悄悄渲染成 "undefined" 或原样留着——渲染要求"同样的输入，同样的
输出"，一个安静的缺口会直接破坏这条。

**验收场景**：按 backlog 原文，对"招牌江西炒年糕"算出当前成本（2.4）后渲染一行采购单文本，
逐字节比对。测试用的是独立的、自己配好报价的夹具（复用
`tests/recipe-expansion.test.ts` 已有的"炒年糕 + 江西腌萝卜子配方"结构），而不是真实 seed 的
那个租户——原因见下面发现的缺口。

**顺带发现，记到了 backlog 的 Unsorted**：真实 seed 数据里，"江西腌萝卜"用到的六种原料只有五
种有报价（牛腩/五花肉/年糕/白萝卜/酱油 有，水/冰糖/盐/白醋 没有）——这意味着现在对真实 seed
租户的"招牌江西炒年糕"配方调 2.4 的成本积木会直接抛 `CostAggregationError`。没有在这一项里
顺手修：给水/冰糖/盐/白醋编一个"看起来真实"的价格是数据决策，不是代码改动。

**"止步于生成"严格按 backlog 写的范围**：没有任何发送到渠道、人、外卖平台的代码——Output
block 只返回渲染好的字符串；Stage 6（rule 12）再决定怎么真正发出去。

**推翻 / 取代**：无。
**影响**：`app/src/db/outputs-schema.ts`（新）、`app/drizzle/0013_outputs.sql`（新）、
`app/src/catalog/output-entities.ts`（新）、`app/src/outputs/service.ts`（新）、
`app/tests/output.test.ts`（新）、`app/src/writer/registry.ts`（新增 `output` 注册）、
`app/src/db/schema.ts`、`app/drizzle.config.ts`、`app/src/db/seed-noodlefan.ts`、
`plan/backlog.md`（2.9 状态改到 done，Unsorted 新增两条发现）。
**提交**：e14c970

---

## 2026-12-25 — 2.8：触发器积木 v1（条件 + 定时，pg-boss 第一次真正用上）

**pg-boss 重新核实**：stack 表里从 Stage 1 起就写着 pg-boss，但一直没真正用过——这一项是第
一个需要它的。合并前查证：仍在积极维护（CI + 覆盖率徽章、按年/月付费的 Pro 版本、Supabase
官方本身是它的赞助商之一），要求 Node ≥22.12、Postgres ≥13（我们是 Node 22/26、Postgres
16+，都满足），自己的队列/调度状态存在同一个 Postgres 实例里（`pgboss` schema），不是第二个
数据存储。`npm audit` 确认加入它之后没有引入新的漏洞（现有的 3 条高/中危漏洞都是
drizzle-orm/zod/@hono/node-server 本来就有的，跟这次改动无关，已记到 backlog 的 Unsorted）。

**模型**：`Trigger` 跟 2.5/2.7 的 `Feature`/`View` 同一套模式——新建 `triggers` 表
（`kind`: 'schedule' | 'condition'，`schedule`: cron 表达式，`condition`: 2.5 的 Calculation
block 实例 + 比较符 + 阈值），登记成目录里的 `trigger` 实体类型，登记进 Writer 的
`writeRegistry`——创建/编辑走同样的 pending/风险分级/撤销路径，四个 AI 工具免费拿到。

两种 kind 都带 `schedule`：'schedule' kind 的 `schedule` 就是字面上"什么时候触发"；
'condition' kind 的 `schedule` 是"多久检查一次"——真正触发与否仍然是条件决定的。这样调度
（`scheduleTrigger`/pg-boss 的 cron）和 worker 分发对两种 kind 完全一样，只在"真正执行时做什么"
这一点上分叉（`src/jobs/triggers.ts` 的 worker 按 `trigger.kind` 读到的值决定调用
`fireScheduleTrigger` 还是 `checkConditionTrigger`，不是调用方指定的）。

**条件怎么读值**：不是裸查核心表，走的是 2.5 的 Calculation block（rule 4）。新增了一个很小的
block `preferred_quote_price`（`src/features/calculation.ts`），直接复用 2.4 成本积木里已有的
`loadPreferredQuote`（这次把它从私有函数改成导出）——"牛腩的成本"就是它当前的优选报价，不需要
再发明一个新的查价逻辑。

**验收场景里"不要在条件持续满足时重复触发"是这一项唯一有真实复杂度的地方**：`triggers` 表新增
了 `last_evaluated_true`（上一次检查条件是否为真），只由 `checkConditionTrigger` 读写，不登记
成目录字段——这是检查机制自己的记账状态，不是人或 AI 直接编辑的业务数据。只在
false→true 的跳变时才真正写一条 `trigger_firings`，并且每次检查都无条件刷新
`last_evaluated_true`，这样"持续满足"和"重新越过"都能正确区分。

**"触发后做什么"严格按 backlog 写的范围止步于"记录触发了"**：新增 `trigger_firings`
表（append-only 日志，不是目录字段/不走 Writer，类似 `change_records` 自己也不是再被另一层
Writer 包一层）。2.9（Output）再决定怎么真正通知人，这里不往前多走一步。

**pg-boss 接入**（`src/jobs/boss.ts`、`src/jobs/triggers.ts`）：一个队列 `trigger-fire`，一个
worker，两种 kind 共用。`scheduleTrigger` 用 `trigger.id` 当 pg-boss 的 schedule key，幂等。
`src/index.ts` 的常驻进程启动时一并启动 pg-boss 并注册 worker——stack 表里"长驻容器……定时
触发器需要常驻进程"说的就是这同一个进程，没有另外起一个 worker 部署目标。

**v1 范围里明确没做的**：
- 创建一个 Trigger（通过 Writer）不会自动把它注册进 pg-boss 的 schedule 表——那样会把通用的
  Writer 跟"trigger 这一种实体类型的副作用"耦合在一起。`scheduleTrigger` 是显式的一步，测试里
  直接调用；真实调用方（将来创建 Trigger 的那条路径）目前还没接上这一步。
- 没有"进程冷启动时把所有已存在的 Trigger 重新对一遍 pg-boss 的 schedule 表"这个 reconcile
  步骤——内核目前也没有"遍历所有租户"的机制可用，而验收场景不需要它，提前建会是没验证过的
  抽象。
- `condition` 只支持一次 Calculation block 调用 + 一个比较符 + 一个固定阈值，不是通用的多条件
  组合/布尔表达式。

**推翻 / 取代**：无。
**影响**：`app/src/db/triggers-schema.ts`（新）、`app/drizzle/0012_triggers.sql`（新）、
`app/src/catalog/trigger-entities.ts`（新）、`app/src/triggers/service.ts`（新）、
`app/src/jobs/boss.ts`（新）、`app/src/jobs/triggers.ts`（新）、`app/tests/trigger.test.ts`
（新）、`app/src/blocks/cost.ts`（`loadPreferredQuote` 改为导出）、
`app/src/features/calculation.ts`（新增 `preferred_quote_price`）、
`app/src/writer/registry.ts`（新增 `trigger` 注册）、`app/src/index.ts`（启动时启动 pg-boss +
注册 worker）、`app/src/db/schema.ts`、`app/drizzle.config.ts`、`app/src/db/seed-noodlefan.ts`、
`app/package.json`（新增依赖 `pg-boss`）、`plan/backlog.md`（2.8 状态改到 done）。
**提交**：283420b

---

## 2026-12-25 — 2.7：视图积木 v1（菜品 + 2.4 成本，不写一行 SQL）

**做了什么**：`View` 跟 2.5 的 `Feature`同一套模式——新建 `views` 表
（`src/db/views-schema.ts`：entity_type_key/fields/calculations/filter/sort），登记成目录里
的 `view` 实体类型（`src/catalog/view-entities.ts`），登记进 `writer/registry.ts` 的
`writeRegistry`。创建/编辑一个 View 同样走 Writer 的 pending/风险分级/撤销路径，
create/read/update/search 四个 AI 工具同样是免费拿到的。

**执行一个 View（`src/views/service.ts` 的 `executeView`）怎么做到"调用链路上一行手写 SQL
都没有"**：读哪些行，用的是 Drizzle 的类型化查询构建器，查哪张表（`resolveTable`）、查哪一列
（新加的 `resolveColumn`，从 `writer/registry.ts` 已有的 `toColumnValues`/`toPatch` 那套
列名映射逻辑里提炼出来的通用版本，避免第三次手写同样的映射）——跟 Writer 用的是同一份注册表。
每一行附加的"计算"（比如"这道菜的成本"）走的是 2.5 的 Calculation block 注册表
（`runCalculationBlock`），而不是 SQL JOIN——因为成本根本不是一列，是算出来的，SQL 没法
"JOIN" 一个不存在的列。

**calculation 条目的形状，刻意设计成只处理一个场景**：`{ block_key, output_key,
result_field, row_field, row_param, static_params }`——"每行只有一个会变的、从本行读出来的
id"（比如 dish 的 `recipe_id`），其余参数（比如 `targetQuantity: '1', targetUnit:
'serving'`）在整个 View 里是固定的。`result_field` 让 executor 自己不需要知道
`cost_aggregation` 返回的是 `{ totalCost, lines }`——它只认 View 定义里写的那个字段名，换成
任何未来的计算 block 都一样能用。没有做成"任意多个行字段 -> 任意多个参数"的通用映射，因为现在
只有一个真实例子（菜品成本），没有第二个例子能验证更通用的设计该长什么样。

**验收场景选的是"每份的成本"，不是"整锅的成本"**：`static_params` 对所有行统一是
`targetQuantity: '1', targetUnit: 'serving'`——这样"炒年糕"（1 份满配方）和"卤肉饭"（20 份一锅
缩成 1 份）在同一张表里比较才有意义，不会出现"一行是整锅成本、另一行是单份成本"这种没法比的
数字。种子数据里两道菜的配方 `yield_unit` 碰巧都是 `serving`，这不是巧合挑出来的，是真实数据
本来就这样记的。

**filter/sort 只做了精确匹配和单字段排序**，不是通用 WHERE DSL（没有 AND/OR/范围/运算符）——
backlog 原文确实把 filter/sort 列成 View 定义的一部分，但验收标准没要求比这更复杂的东西，加一套
通用查询语言只服务一个用不上它的例子就是提前抽象。

**v1 范围里明确没做的**：
- View 的来源 `entity_type_key` 这次只认 `writeRegistry` 里的核心表（跟 Writer 解析实体类型
  走的是同一个 `resolveTable`），不支持图层（1.6/2.6）实体类型——虽然 2.6 刚把图层注册成"像
  其他 block 一样可用"，但没有任何真实 View 需要读图层数据，提前把 View 也通用到图层上同样是
  没有验证过的抽象。等有真实需求再扩展 `resolveTable` 之外的第二条读取路径。
- 一个 View 可以声明任意多个 `calculations`，但每一条仍然只支持一个行派生参数（见上）。

**推翻 / 取代**：无。
**影响**：`app/src/db/views-schema.ts`（新）、`app/drizzle/0011_views.sql`（新）、
`app/src/catalog/view-entities.ts`（新）、`app/src/views/service.ts`（新）、
`app/tests/view.test.ts`（新）、`app/src/writer/registry.ts`（新增 `view` 注册、新增
`resolveColumn` 辅助函数）、`app/src/db/schema.ts`、`app/drizzle.config.ts`、
`app/src/db/seed-noodlefan.ts`、`plan/backlog.md`（2.7 状态改到 done）。
**提交**：9fc12d9

---

## 2026-12-25 — 2.6：数据积木 v1（把图层登记成可引用的积木类型）

**做了什么**：`features` 表加一列 `dependencies`（jsonb，默认 `[]`）——跟 2.5 已有的那个
"主 block"（`block_type`/`block_key`/`params`）并列、是附加的，不是取代。一个 Feature 现在
能声明"我依赖哪些别的 block 实例"，形如
`[{ block_type: 'data', block_key: 'equipment' }]`，和主 block 一样整体读写、整体存进目录
（新增 `dependencies` 目录字段，类型同样是 2.5 刚加的 'json'）。

**新代码只有一处，而且刻意很薄**：`src/features/data-block.ts` 的
`validateDataBlockDependency(catalog, blockKey)`——确认 `blockKey` 真的是目录里登记过的、
图层（1.6）支撑的实体类型（不是核心表，核心表走的是另一条路，`writer/registry.ts` 里那九个
已有条目），不是拍脑袋写的字符串。没有新的存储或查询机制：这个函数只读目录和已有的
`writeRegistry`，不碰 `graph_nodes`/`graph_edges`，也不重新实现 1.6 已经做过的任何事——backlog
原文说得很清楚，"如果这里需要migration之外的新代码，说明 1.6 本身缺了什么，不是再建一层数据层
的理由"，这次确实只加了存在性 + 种类的校验，没碰存储。

**v1 范围里明确没做的**：声明的 dependency 目前只是"存下来、能读回来"——`evaluateFeature`
完全没变，不会自动去解析或读取 `dependencies` 指向的图实体数据。验收标准本身只要求"依赖在
Feature 的存储组合里可见"，没要求"菜品成本这个计算现在真的会用到设备数据"——没有任何真实例子
需要后者，所以没有超前实现。等哪个真实 Feature 需要在计算里真正读某个 Data block 实例的数据
时，再把 `validateDataBlockDependency`（或类似的解析函数）接进 `evaluateFeature` 的执行路径。

**推翻 / 取代**：无。
**影响**：`app/src/db/features-schema.ts`（新增 `dependencies` 列）、
`app/drizzle/0010_feature_dependencies.sql`（新）、`app/src/catalog/feature-entities.ts`
（新增 `dependencies` 目录字段）、`app/src/features/data-block.ts`（新）、
`app/tests/data-block.test.ts`（新）、`plan/backlog.md`（2.6 状态改到 done）。
**提交**：8717309

---

## 2026-12-25 — 2.5：积木与功能模型（以菜品成本为例）

**做了什么**：`Feature`（功能）作为目录注册（rule 3）、按租户隔离、可命名的对象落地——新建
`features` 表（`src/db/features-schema.ts`：key/name/description/enabled/block_type/
block_key/params），在目录里注册成 `feature` 实体类型（`src/catalog/feature-entities.ts`），
并登记进 `writer/registry.ts` 的 `writeRegistry`。这三步意味着：创建/编辑一个 Feature，走的
是和九张核心表完全一样的 Writer 路径（`propose`/`approve`/`undo`），"versioned" 不是另起
一套版本号机制，而是直接复用 rule 8/9 已有的 pending/风险分级/撤销历史；而且因为
`tools/generate.ts` 是纯按目录实体类型生成工具的，`feature` 一旦注册，create/read/update/
search 四个 AI 工具自动就有了，没改一行 tools 层代码。

**Calculation 积木类型，但不是通用公式语言**：`src/features/calculation.ts` 是一个按
`block_key` 查表的固定注册表（现在只有一条：`cost_aggregation`，包到 2.4 的
`calculateCost`），每个 block_key 自己校验自己的 `params` 形状，而不是搭一套"字段 + 运算符 +
引用其他字段"的表达式解释器。`plan.md`"积木抽象过度"那条正是这里要避开的坑——等真的出现第二
个需要跨积木算术的指标时再抽象，不是现在对着一个例子预先设计一门语言。`plan/backlog.md`
Stage 2 开头"Open going in"那条关于 Calculation DSL 的记录原来误写成"(2.6)"，这次顺手改回
"(2.5)" 并补上这次的决定。

**`params` 是目录里第一个 `json` 类型字段**：`catalog_fields.type` 本来就设计成不靠迁移就能
加新值（见 `catalog-schema.ts` 自己的注释），这次加的 `json` 走的是同一条路——Zod 的
`fieldType` 枚举加一项，`tools/generate.ts` 的 `jsonSchemaType` 加一个 `case`，没碰数据库。

**没做的，明确说明**：
- backlog 条目里"editing an official Feature forks the editor's own copy"——这次**没有**实现
  fork 机制（没加 `forked_from_id` 之类的列）。理由：现在还没有任何"官方功能包"可以被 fork，
  Stage 4 才会真的产出官方包；在那之前搭一套 fork 语义就是没有真实需求的预先设计，属于"半成品
  实现"。等 Stage 4 有了第一个官方包，再回来做这个。
- 一个 Feature 现在只包一个 block 实例，不是任意的多 block 组合/流水线——backlog 原文"a
  composition of block instances"留了余地，但目前唯一的例子（菜品成本）只需要一个，提前建多
  block 编排同样是没有第二个例子验证就抽象。

**发现但没在这个 PR 里处理的问题**（已写进 `plan/backlog.md` 的 Unsorted）：
- 图层（1.6，`src/graph/service.ts`）的 `createNode`/`updateNode` 是直接写库，完全没走
  Writer——也就是说图层里 AI 创建的实体/关系，现在完全绕开了 rule 8 的 pending/风险分级和
  rule 9 的撤销历史。这次给 Feature 选的是"走 Writer"而不是"存成图节点"，部分原因就是不想把
  图层这个已有的缺口原样复制一份。
- `seed-noodlefan.ts` 的 `wipeTenant` 这次只给 `features` 加了清空，`catalog_unit_conversions`
  /`catalog_yield_ratios`/`graph_nodes`/`graph_edges` 一直没加（2.1/2.3/1.6 遗留），重新跑 seed
  脚本可能在这几张表里留下同一 tenant 的脏数据。

**推翻 / 取代**：`plan/backlog.md` 对 Stage 2 开头 Calculation DSL 那条备注里的 "(2.6)" 笔误，
改成 "(2.5)"。
**影响**：`app/src/db/features-schema.ts`（新）、`app/src/catalog/feature-entities.ts`
（新）、`app/src/features/calculation.ts`（新）、`app/src/features/service.ts`（新）、
`app/tests/feature.test.ts`（新）、`app/src/catalog/schemas.ts`（`fieldType` 加 `json`）、
`app/src/tools/generate.ts`（`jsonSchemaType` 加 `json` 分支）、`app/src/writer/registry.ts`
（`writeRegistry` 加 `feature`）、`app/src/db/schema.ts`、`app/drizzle.config.ts`、
`app/drizzle/0009_features.sql`（新）、`app/src/db/seed-noodlefan.ts`、`plan/backlog.md`
（2.5 状态改到 done，修正 DSL 备注的条目号，Unsorted 新增两条）。
**提交**：3c54511

---

## 2026-12-25 — 2.4：成本汇总积木

**做了什么**：`src/blocks/cost.ts`——`calculateCost(db, tenantId, recipeId, targetQuantity,
targetUnit)`，Stage 4"炒粉成本多少"验收用例实际会调的那个积木。不自己算任何东西，纯粹把
2.1–2.3 和 1.3 的报价串起来：2.3 的 `scaleToYield`（缩放到目标产量）→ 2.3 的
`applyYieldLoss`（换算成要买的生料量）→ 2.1 的 `convertUnit`（把生料量换算成报价的计量单位）
→ 乘以该原料的首选报价单价。

**"首选报价"查的是哪一条**：`quotes` 表本身的注释早就写了——它是 append-only 的，没有任何
机制在插入新的 `preferred=true` 行时把旧的那行翻成 false（见 `core-schema.ts` 原有注释
"current price is just the newest preferred quote"）。所以这里按 `quoted_at` 倒序取最新一条
`preferred=true` 的，而不是假设每个原料永远只有一条 preferred 行——这是从代码库里已经写明的
设计意图读出来的，不是自己瞎猜的新规则。

**rule 6（历史快照不能变）在这里不是靠运行时检查保证的，是靠"根本不碰"保证的**：这个积木只读
`quotes`/`ingredients`/`recipes`，完全不 import、不触碰 `orders` 表，所以不存在"不小心把这个
积木接到订单成本重算上"的运行时路径——在代码注释里写清楚了为什么不能这么接，而不是加一层事后
检查。

**公式可查（rule 5）**：返回值不是一个裸数字，是 `{ totalCost, lines }`——每一条原料线都带着
用的是哪条报价（`quoteId`）、换算后的量和单价，总价多少完全能从明细反推出来，不是黑箱。

**推翻 / 取代**：无。
**影响**：`app/src/blocks/cost.ts`（新）、`app/tests/cost.test.ts`（新）、
`plan/backlog.md`（2.4 状态改到 done）。
**提交**：7eb3d52

---

## 2026-12-25 — 2.3：出成率积木 + 缩放到任意目标重量

**做了什么**：`src/blocks/yield-loss.ts`，拆成两件分开的事而不是揉成一个函数——

1. **出成率（trim loss）**：`catalog_yield_ratios` 表（rule 3，一个原料一条，可用重量/生重量，
   比如 0.9）+ `rawQuantityFor`/`applyYieldLoss`：把"可用量"换算成"要买多少生料"。没登记过出成率
   的原料按 1（不设损耗）过，不是报错——但登记过的那条必须真的被用上，不能因为"图省事"按 1:1 算，
   这是 `plan/backlog.md` 验收标准原话写的。
2. **缩放到任意目标产量**：`scaleToYield(db, tenantId, recipeId, targetQuantity, targetUnit)`——
   把 2.2 的 `expandRecipe` 结果（按配方原本声明的产量展开）整体按比例缩放到别的目标产量，比如
   "这锅卤肉饭按 20 份写的，我只要 5 份"。这步完全不碰出成率——要生料采购量才另外调
   `applyYieldLoss`，两步组合着用，不是一个函数把两件事焊死。

这两件事为什么要拆开：出成率和"换个目标产量"是两件独立的事——有人只想知道"按这个配方的写法，
缩到 1000 克要多少可用原料"（跟着菜谱操作的厨师），有人要的是"缩到 1000 克之后，到底要去买多少
生料"（下采购单的人）。焊死成一个函数会让前一种用法也被迫算出成率，`plan/plan.md` §十的"组合
优先于写死"在这里直接适用。

**写代码时改过一次算法，否则会有肉眼可见的精度瑕疵**：一开始 `scaleToYield` 先算
`scale = target / yieldQty` 再逐行乘，结果江西腌萝卜从 6500g 缩到 1000g，白萝卜算出来是
`999.99999999999999998` 而不是整数 `1000`——1000/6500 本身是循环小数，Decimal.js 在这一步就得
截断，截断后的 scale 再乘回 6500 就丢了本来应该精确抵消的那部分。改成逐行算
`(line * target) / yieldQty`（先乘后除，而不是先除后乘），对能整除的行只在最后截断一次，五条线
全部精确到整数。不是过度设计，是避免一个本来能避免的精度坑——跟 2.1 里"倒数换算允许循环小数
截断"是不同性质的问题：那边是数学上真的没有精确解，这边本来有精确解，只是算的顺序不对。

**推翻 / 取代**：无。
**影响**：`app/src/blocks/yield-loss.ts`（新）、`app/src/db/catalog-schema.ts`（新表
`catalog_yield_ratios`）、`app/drizzle/0008_catalog_yield_ratios.sql`（新迁移）、
`app/tests/yield-loss.test.ts`（新）、`plan/backlog.md`（2.3 状态改到 done）。
**提交**：12fc3b4

---

## 2026-12-25 — 2.2：配方递归展开领域积木

**做了什么**：`src/blocks/recipe-expansion.ts`——`expandRecipe(db, tenantId, recipeId)`，递归走过
`recipe_lines`，遇到 `sub_recipe_id` 就往下展开，最后合并成"每个原料一行"的扁平列表。Stage 1 已经
有 `src/core/recipe-tree.ts` 的 `getDishRecipeTree`，但那个只是结构性遍历（原样返回每一行，不做
缩放也不做单位换算），本条做的是在那之上真正算出数量。

缩放规则：子配方在父行里被用掉多少，就按"这一行要的量 / 子配方自己声明的 yield"这个比例，缩放子
配方自己所有行（递归）。招牌江西炒年糕用了 200g 的"6500g 一批"江西腌萝卜，200/6500 这个比例套到
腌萝卜的五条原料行上，缩出来刚好是整数（白萝卜 200、水 150、冰糖 24、盐 6、白醋 60）——这是种子
数据本来就设计成能被整除。

这个积木只做"子配方用了多少就按比例缩"这一种缩放，不做"把整道菜缩到任意目标重量"、也不做出成率
（原料生重 vs 可用重）——那是 2.3 的事，建在这个积木之上，`plan/backlog.md` 里原来就是这么分的，
写代码时没有往这边多塞。

合并：同一个原料不管是直接用的还是经过几层子配方间接用的，只要最后都出现了，就合并成一条、按
该原料自己的 `base_unit`（`ingredients.base_unit`，Stage 1 就有）求和，单位不一致时用 2.1 的
`convertUnit` 换算过去再加——这是这个积木真正比 Stage 1 的结构遍历多做的事，不然"展开"就只是
换了个名字的 CTE。现有种子数据里没有一个原料的 `recipe_lines.unit` 跟它自己的 `base_unit`
对不上，没法靠种子数据测到这条路径，所以另外写了两个不碰共享种子脚本、测试内自建数据的用例
（kg→g 换算、同一个原料跨分支合并）。

循环检测：按"当前这条递归路径上见过哪些配方 id"判断，不是全局去重——同一个子配方被两个不相交
的分支各用一次是合法的，只有真正的祖先环才拒绝。`recipe_lines_no_direct_self_reference` 这条
DB 约束已经挡住了"配方直接引用自己"，但挡不住 A 用 B、B 用 A 这种间接环，所以这里补了一层。

**推翻 / 取代**：无。
**影响**：`app/src/blocks/recipe-expansion.ts`（新）、`app/tests/recipe-expansion.test.ts`（新）、
`plan/backlog.md`（2.2 状态改到 done）。
**提交**：f683998

---

## 2026-12-25 — 2.1：单位换算领域积木

**做了什么**：`src/blocks/unit-conversion.ts`——Stage 2 的第一个领域积木。核心是一个纯函数
`convertUnit`：把已注册的换算关系（重量、体积、按原料区分的密度、按原料区分的包装规格）当成一张
图，用图上的边做多跳换算（比如只注册了 lb→g 和 g→kg，lb→kg 照样能算），每条边自动带一条倒数边
（注册 lb→g 后 g→lb 不用再注册一遍）。换算关系本身存成 `catalog_unit_conversions` 表的行（rule
3）——`ingredient_id` 为空代表全局换算，非空代表只对那一个原料成立的密度/包装规格换算，不会串到
别的原料上。

数值运算第一次不能只靠字符串直传了（之前所有 `numeric` 字段都是存字符串、原样读回，没有真正做过
加减乘除）——新增 `decimal.js` 依赖做精确十进制运算，取代什么都不做或者偷偷转 float。

**一个故意记录在代码注释里的坑**：`convertUnit` 换算的是"数量"，不是"单价"。把"$3.46/lb"换成
"每克多少钱"是倒过来的运算（除以换算系数，不是乘），属于 2.4（成本汇总）的事，不是这个积木的事——
写代码时一度想把两种都塞进同一个函数（因为把参数顺序换一下，数字算出来恰好是对的），但这种"恰好
算对"正是以后最容易被人改错参数顺序而不自知的那种坑，所以明确拆开、写了注释说明，没有图省事合并。

**数据库层的一个坑**：`catalog_unit_conversions` 的唯一约束一开始只有一条普通 UNIQUE
(tenant_id, from_unit, to_unit, ingredient_id)，结果两条 `ingredient_id` 都是 NULL 的全局换算
没有被拦住——标准 SQL 里 UNIQUE 约束认为每个 NULL 互不相同，不会冲突。加了一条带
`WHERE ingredient_id IS NULL` 的 partial unique index 补上这个洞；这张表还没发布过，所以直接改写
同一条未发布的迁移，没有另开一条新迁移。

`ingredient_id` 外键和之前 `quotes.provenance_id` 一样手工加在生成的迁移文件里——
drizzle-kit 的 loader 跟不过 `catalog-schema.ts` 到 `core-schema.ts` 的跨文件引用。

**为什么现在做这个顺序**：`plan/backlog.md` Stage 2 的条目本身就写了——先做四个领域积木再做
Block/Feature 模型，避免"积木抽象过度"（`plan/plan.md` §五点名的失败模式）。2.1 是这四个里的第
一个。

**推翻 / 取代**：无。
**影响**：`app/src/blocks/unit-conversion.ts`（新）、`app/src/db/catalog-schema.ts`（新表）、
`app/drizzle/0007_catalog_unit_conversions.sql`（新迁移）、`app/package.json`（新依赖
`decimal.js`）、`app/tests/unit-conversion.test.ts`（新）、`plan/backlog.md`（2.1 验收标准改写
成换算"数量"而不是"单价"，状态改到 done）。
**提交**：964bc41

---

## 2026-12-25 — Stage 2（积木引擎）拆成 backlog 条目

**改了什么**：`plan/backlog.md` 顶部结构从"只有 Stage 1"改成多阶段（`# Backlog` 总标题下
分 `# Stage 1` / `# Stage 2` 小节，Stage 1 内容原样保留，没有改写已完成条目）。新增 Stage 2
共 9 条（2.1–2.9），覆盖 `plan/plan.md` §四 item 2 说的"五种通用积木 v1 + 领域积木（单位换算、
配方展开、出成率、成本）；「功能」成为一等对象"。

顺序是故意的：先做四个领域积木（2.1 单位换算、2.2 配方递归展开、2.3 出成率+任意重量缩放、2.4
成本汇总——全部是代码+真实数据测试，不需要通用积木/功能模型），再做 2.5（Block & Feature
模型），因为 `plan/plan.md` §五明确点名"积木抽象过度"是一个已知失败模式——通用模型应该拿一个
真实需求（这里是菜品成本）验证过之后再设计，不是先把抽象框架搭出来再往里塞东西。2.6–2.9 是
剩下四种通用积木（数据、视图、触发、输出）各自一条，没有像"一次性做完四种通用积木"那样打包，
因为 `CLAUDE.md`"Do not bundle items"的规则同样适用在 scoping 阶段——每种积木的验收标准、
是否要用 pg-boss（触发）之类的实现决定都不一样，打包只会让后面某一条拖慢全部。

**为什么**：用户让 Stage 1 完工后直接问"what is stage 2"，然后说"start scoping"——这是把
`plan/plan.md` 里本来就留白的"积木清单 v1：每种积木具体能做到多灵活，领域积木有哪些"
（§五，"后续要做的决定"）变成可以直接认领实现的条目，而不是等真正要写代码那天才现想。

**推翻 / 取代**：无——这是新增，不是推翻。`plan/backlog.md` 的文件结构变了（单阶段 →
多阶段），但 Stage 1 的内容和状态没有改写。

**影响**：`plan/backlog.md`（结构重排 + 新增 Stage 2 九条）。没有动代码，纯 scoping。
Stage 2 条目本身在各自文字里标出了还没敲定的点（Calculation 积木的公式 DSL、View/Output
要不要有渲染层、Trigger 用不用 pg-boss），留给动手实现那条的 PR 去定，不在这里替未来的实现者
决定死。
**提交**：（提交后补上）

---

## 2026-12-24 — 图层去掉 Apache AGE；本地开发不需要 Docker

**改了什么**：
1. 图层（item 1.6）不再用 Apache AGE/Cypher，改成两张普通表 `graph_nodes` / `graph_edges`
   （`app/src/db/graph-schema.ts`），遍历用普通 join（`app/src/graph/service.ts`）。对外接口
   （`GraphLayer` 的方法签名）不变，调用方（`app/src/tools/execute.ts`、测试）不用改。
2. `drizzle/0000_enable_extensions.sql` 去掉 `CREATE EXTENSION age`；`drizzle/0005_create_graph.sql`
   清空（原来建 AGE graph 对象的内容作废，保留文件号不挪动后面的迁移编号）；新迁移
   `drizzle/0006_create_graph_tables.sql` 建这两张表。
3. `docker-compose.yml` 改用官方预编译镜像 `pgvector/pgvector:pg16`，删掉 `app/docker/postgres.Dockerfile`
   —— 不再需要从源码编译 AGE（和 pgvector），这是本地跑 Docker 或 CI 起数据库最慢、最容易出问题的一步。
4. `app/scripts/ensure-db.mjs` 改成按顺序尝试：直接连 `DATABASE_URL`（已经起着就什么都不做）→
   `docker compose up`（没装 Docker 就跳过）→ Windows 上，`wsl -u root -- systemctl start postgresql`
   （见下）。只要其中一种起来了，`npm run dev` / `npm test` / `npm run seed` 就是全自动的，不需要
   手动开 Docker Desktop。
5. 顺带修了一个真实的、只在 Windows 上才会炸的 bug：`app/src/index.ts` 里判断"是不是被直接运行"
   用的是 `import.meta.url === \`file://${process.argv[1]}\``，Windows 路径带反斜杠、没有前导
   斜杠，这个比较永远是 false —— `npm run dev` 在 Windows 上其实从来没真正监听过端口，只是
   migrate 完就安静退出。改用 `pathToFileURL(process.argv[1]).href` 比较，两边都走同一套
   URL 规范化。这是实际跑了一遍 `npm run dev`（本机，Windows，第一次）才发现的，之前全部测试
   都是在 Linux CI 容器里跑的，从没在 Windows 上启动过这个入口。

**为什么**：用户要求"整个开发流程应该全自动，不需要我手动介入"，而这台机器上没装 Docker、也没有
管理员权限去装 Docker Desktop（需要启用 Hyper-V/WSL2、重启）。调查发现 Apache AGE 是唯一逼着本地
必须用 Docker 的东西——它没有 Windows 原生包，也编译不进任何托管 Postgres（见下一条），只能在一个
从源码编译好 AGE 的自定义 Postgres 镜像里跑。换成两张普通表后，图层能在**任何**普通 Postgres 上跑
——Docker、原生安装、WSL 里的 Postgres 都行——不再有这个限制。两张表 + 普通 join 对 Stage 1 已有的
一跳、两跳查询（`getNeighbors`、`getEquipmentForDish`）完全够用，没有丢功能。

本来想直接把本地开发数据库换成托管 Supabase（`CLAUDE.md`「待定」里本来就留着这个问题），但检查这个
组织下唯一的 Supabase 项目（叫"NoodleFan"）发现：那是一个**完全不相关、正在跑的生产系统**
——真实的 Stripe 订单、客户姓名/电话/邮箱、`dish_settings`，和 Void 的 schema 对不上（它自己有一张
叫 `orders` 的表，和我们核心表 `orders` 直接撞名）。只做了只读的 `list_tables` 确认，没有写入或改动
任何东西。这条路堵死后，改成本机方案：这台 Windows 机器已经启用了 WSL2 内核（`wsl --version` 能跑），
缺的只是一个发行版，装一个不需要管理员权限、不需要重启；在里面用 apt 装原生 Postgres 16 +
`postgresql-16-pgvector`（预编译包，不用编译），比额外装 Docker Engine 更轻。WSL 默认没有 systemd，
VM 在没有进程连着的时候会在空闲后被整个关掉（表现为 Postgres 被粗暴杀死，WAL 没法正常恢复）；开了
`systemd=true`（`/etc/wsl.conf`）之后 Postgres 作为 systemd 服务管理，关闭/重启变干净、崩溃能自动拉起，
但 VM 本身空闲仍然会被回收——`ensure-db.mjs` 在兜底启动 WSL 这条路径上，额外起一个 detached 的
`wsl -- sleep infinity` 挂住这个 VM，不让它被当成空闲回收（只在真的需要冷启动时才起一个，正常情况下
不会累积）。这整条链路（test → seed → dev → 真实调用 `/tools` 接口查 NoodleFan 数据）都已经在这台机器
上实际跑通，不是只跑了类型检查。

**推翻 / 取代**：`plan/backlog.md` 1.1 里"Postgres 16 with pgvector and Apache AGE"的技术选型（AGE
部分）；`CLAUDE.md` 技术栈表里 Postgres 一行的 "Apache AGE" 描述需要跟着改。`plan/backlog.md`
"Unsorted" 里"whether to host Postgres on Supabase"这条：对本地/CI 开发数据库来说已经有答案
（不行，原因见上），生产部署目标本身仍然待定。

**影响**：`app/src/db/graph-schema.ts`（新）、`app/src/graph/service.ts`（重写）、
`drizzle/0000_enable_extensions.sql`、`drizzle/0005_create_graph.sql`、
`drizzle/0006_create_graph_tables.sql`（新）、`docker-compose.yml`、`app/docker/`（删除）、
`app/scripts/ensure-db.mjs`、`app/src/index.ts`、`app/tests/smoke.test.ts`、`.github/workflows/ci.yml`
（注释更新）、`app/README.md`、`plan/backlog.md`。CI 流程本身不变（还是 `docker compose` 起数据库），
只是镜像从自己编译改成现成的，应该更快、更不容易因为编译步骤出问题。
**提交**：（提交后补上）

---

## 2026-12-24 — AI 工具用纯 HTTP，不用 MCP server（item 1.8）

**改了什么**：`plan/plan.md` §6「AI 工具的协议形式」待定项定为纯 HTTP：`GET /tools` 列出从语义
目录实时生成的工具定义，`POST /tools/:name` 执行。工具定义和执行逻辑都是通用代码
（`app/src/tools/generate.ts`、`app/src/tools/execute.ts`），按 entity type 遍历目录生成，不是每个
entity type 手写一份；新注册一个 entity type，工具自动出现，不用改代码。
**为什么**：技术栈里已经有 Hono，纯 HTTP 不引入新依赖；MCP server 需要额外的 SDK、协议层和运行
时概念，在还没有任何外部 MCP 客户端要接入的阶段看不出好处。等真的需要给 Claude Desktop / Claude
Code 这类 MCP 客户端直接挂载时，再加一层 MCP 适配并不难——工具定义和执行逻辑已经是协议无关的。
**推翻 / 取代**：无（这是把 `CLAUDE.md`「待定」列表里「AI 工具的协议形式」从未决定变成已决定）。
**影响**：`CLAUDE.md`「待定」列表可以去掉这一条；`plan/backlog.md` 1.8 的验收标准里这一条已完成。
**提交**：（提交后补上）

---

## 2026-12-23 — Claude 自己合并 PR，不等人工点头

**改了什么**：`CLAUDE.md`「Picking up work」新增第 8 步：CI 全绿、没有失败时，Claude 自己合并 PR，
不用等用户说「合并」或「go ahead」；合并后由 Claude 自己把 backlog 条目状态设为 `done`。前提不变：
CI 红、或对功能是否真的工作没把握，就停下来修，不能带着失败合并。
**为什么**：用户在对话中明确要求——"dont wait me for merge, as long as function works and no
failure can merge"。之前每个 PR 都要等用户一句话才合并，纯粹是不必要的等待。
**推翻 / 取代**：原「The human sets `done` after merge. Never mark an item `done` yourself.」的规则。
**影响**：`CLAUDE.md`「Picking up work」一节。backlog 条目从 `in review` 到 `done` 现在由 Claude 完成，
不再是人工专属步骤。
**提交**：（提交后补上）

---

## 每条记录的格式

```
## YYYY-MM-DD — 标题
**改了什么**：…
**为什么**：…
**推翻 / 取代**：之前的哪条决定（没有就写「无」）
**影响**：哪些文档、代码、backlog 项需要跟着改
**提交**：commit hash（提交后补上）
```

---

## 2026-12-23 — CLAUDE.md 与 Stage 1 backlog 按 v1.3 重写；技术栈重新确认

**改了什么**：
- `CLAUDE.md` 重写：把「轻内核」写成总纲性原则；数据分层换成五层模型；原规则 3「AI 读指标层」改为「AI 走语义目录生成的工具，不写 SQL」；新增三条硬规则（定义即数据、功能是拼出来的不是写死的、内核菜系与语言无关），共 12 条。
- `plan/backlog.md` 重写：按新阶段 1（数据底座）分为 1.1–1.8，每项带用粉面王真实数据写的验收标准，并明写 Stage 1 不包含什么。
- **技术栈重新确认为原栈**（Postgres 16+ / TypeScript + Hono + Drizzle + Zod / 常驻容器 / pg-boss / React + Vite / Vitest）。plan §6 列的约束——精确小数、尽量一个数据库、向量检索、图查询、后台任务、定义即数据——单个 Postgres 实例（numeric + JSONB + 递归 CTE + pgvector + Apache AGE）全部满足。待定项缩小为：部署位置与成本、是否用 Supabase 托管、AI 工具接口形式（MCP 或 HTTP）。

**为什么**：12-06 改版后 `CLAUDE.md` 部分过时、`backlog.md` 全部过时，而开发流程是「说 next 就从 backlog 顶部开工」——backlog 作废则 next 无事可做，项目停滞了两周，`app/` 至今没有代码。技术栈同理：停在「待重新评估」就无法开工。

**推翻 / 取代**：取代 12-06 记录中「`CLAUDE.md` 部分过时」「`backlog.md` 过时」两条状态；取代 v1.1 将技术栈改为「待重新评估」的决定。原 `CLAUDE.md` 第一句 "small Chinese restaurants" 按 v1.3 改为所有餐饮商家。

**影响**：`plan/plan.md` §6 标题「技术方向（待重新评估）」与本条冲突，下次改 plan 时改掉；§待定里「backlog 需要按新阶段重写」已完成。
**提交**：be41f15、91432be（PR #3，合并于 4c8065e）

## 2026-12-06 — 把「架构变更记录」加入开发流程

**改了什么**：新建本文件，补录之前的变更；`CLAUDE.md` 要求每次改动架构、阶段、原则或技术栈时在此追加一条。原计划的 `plan/decisions.md`（从未创建）并入本文件。
**为什么**：让 AI 理解架构在什么时间、因为什么做了什么改变，避免照着过时文档干活。
**推翻 / 取代**：`CLAUDE.md` 中「决策写进 `plan/decisions.md`」的约定。
**影响**：`CLAUDE.md`、`README.md`。
**提交**：46a664b

## 2026-12-06 — 服务对象改为所有餐饮商家（plan v1.3）

**改了什么**：服务对象从「被英文产品忽视的中餐 / 亚洲餐厅」改为所有餐饮商家，不限菜系、规模、语言。新增原则「菜系与语言无关」：内核、积木、语义目录不预设菜系或语言，菜系特有的东西用功能和数据表达。
**为什么**：中餐不应是特例；这和「轻内核」是同一个思路。
**推翻 / 取代**：v1.0 的服务对象和市场判断中「北美中餐馆」一句。
**影响**：`CLAUDE.md` 第一句仍写着 "small Chinese restaurants"，待重写时改。（2026-12-23 已改）
**提交**：46a664b

## 2026-12-06 — 轻内核设计哲学；积木与功能分层（plan v1.2）

**改了什么**：
- 新增设计哲学「轻内核，在用户手里长大」：内核只存数据、提供积木；所有功能（包括成本、菜单等默认功能）都是积木的组合，开发者、用户、AI 用同一种方式搭；拼不出来就补积木，不写死功能。
- 积木分两类：五种通用积木（数据、计算、视图、触发、输出）+ 领域积木（单位换算、配方展开、出成率、成本汇总）。
- 默认功能以「官方功能包」形式推荐；用户修改即复制出自己的版本，官方更新由用户决定是否合并。
- 开发阶段改为：数据底座 → 积木引擎 → 低摩擦录入 → 默认功能包 v1 → 默认功能包 v2 → 同步与执行 → 内置 AI → 多端与常驻厨房。
**为什么**：系统不能笨重。用积木拼默认功能，同时也在开发阶段验证积木是否足以支撑用户造功能。
**推翻 / 取代**：v1.1 的阶段安排（积木分散在阶段 3–5 逐步加入）。积木引擎提前到阶段 2。
**影响**：`CLAUDE.md` 中把成本、毛利写成专用表和专用计算代码的思路与此冲突，待重写。（2026-12-23 已改）
**提交**：46a664b

## 2026-12-06 — 混合数据架构 + 积木式功能；技术栈暂缓（plan v1.1）

**改了什么**：
- 数据采用五层混合存储：核心表、图层、向量索引、原始文件、语义目录。对 AI 呈现为一张统一的知识图谱；AI 通过由语义目录生成的工具增删改查，不直接写 SQL。
- 用户的新需求在应用层用积木拼出来，**不改代码**。
- 开发阶段由 7 个改为 8 个（录入单独成一个阶段；原「多端 + 语音」与「常驻厨房」合并）。
- 技术栈改为「待重新评估」，只保留约束：精确小数、尽量一个数据库（倾向 Postgres）、需要常驻 / 后台任务能力、定义即数据。
**为什么**：要让整个厨房的数据方便 AI 高效增删改查，并在此基础上按需创造功能。不选纯图数据库：主流图数据库（如 Neo4j）没有精确小数类型，汇总统计弱，AI 写 SQL 也比写图查询熟练。
**推翻 / 取代**：v1.0 的 7 阶段划分；`CLAUDE.md` 中「不用图数据库」的绝对表述（改为图层建在 Postgres 内）；原技术栈定稿状态。
**影响**：`CLAUDE.md` 技术栈和数据分层、`plan/backlog.md` 全部过时。（2026-12-23 已重写）
**提交**：46a664b

## 2026-12-01 — 开发铁律、CI、Stage 1 backlog

**改了什么**：新增 `CLAUDE.md`（技术栈：Postgres + TypeScript/Hono/Drizzle/Zod + React/Vite + Vitest + pg-boss；8 条硬规则；说 "next" 从 backlog 顶部开工的流程）、GitHub Actions CI（Node 22 + Postgres 16）、`plan/backlog.md`（Stage 1 共 8 项，带验收标准）、`.gitattributes`（统一 LF 换行）。
**为什么**：为 AI agent 驱动的开发建立规则与流程。
**推翻 / 取代**：无
**影响**：—
**提交**：7c637f6、5032b1a、796d4bb

## 2026-11-30 — 顶层方案 v1.0 与功能清单

**改了什么**：初始化仓库；写下 `plan/plan.md` v1.0（定位、核心逻辑、7 个开发阶段、数据分层、技术方向、商业路径、风险、数据归属）和 `plan/features.md`。
**为什么**：项目起点。
**推翻 / 取代**：无
**影响**：—
**提交**：d587bcf、38acc9c
