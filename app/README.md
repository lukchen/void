# app/

Void's product code. See `plan/plan.md` for why; this is how.

## Setup

```bash
npm install
npm run dev   # or: npm test
```

`npm install` creates `.env` from `.env.example` if it's missing. `npm run dev` and
`npm test` both bring up Postgres (16, with `pgvector`) before running and apply
migrations — no manual DB or migration step. They try, in order: a DATABASE_URL that's
already reachable, `docker compose up` if Docker is installed, and — on Windows, if
neither of those works — starting Postgres inside WSL (see `plan/history.md`
2026-12-24 for why: the graph layer stopped needing Apache AGE, which was the one thing
forcing Docker). Set up whichever of these you have; everything past that is automatic.

## Running it as the owner does

Double-click `Start Void.cmd`. It installs, migrates and builds what is needed, starts
Void out of sight and opens http://localhost:3000. Double-clicking again only opens the
browser, or restarts Void if the code changed since. `Stop Void.cmd` (or Settings) stops
it. The log is `app/.void/void.log`. `npm run dev` below is for development: its own
window, live reload, pages on :5173. Only one of the two can run at a time.

## Commands

```bash
npm run dev         # local Hono server on :3000 (auto: db up, migrate)
npm test            # unit tests (auto: db up, migrate)
npm run test:watch  # during development (auto: migrate; assumes `npm run up` already ran)
npm run typecheck
npm run up          # just bring up Postgres, without running anything against it
npm run migrate     # apply pending migrations (auto: db up)
npm run db:generate # generate a migration from src/db/schema.ts changes
npm run seed        # load NoodleFan fixture data (auto: migrate) -- see below
```

## Trying it end-to-end with NoodleFan's data

`npm run seed` wipes and reloads a fixed demo tenant
(`11111111-1111-1111-1111-111111111111`, see `src/db/seed-noodlefan.ts`) with the
project's canonical NoodleFan fixtures: 牛腩 quoted by five suppliers, 江西腌萝卜 as a
sub-recipe with its yield loss and brine ratios, 台北卤肉饭 (one pot, 20 servings), the
dishes built from them, a few channels, orders and expenses. It's representative seed
data in the same shape as NoodleFan's real kitchen, not a digitized copy of actual
invoices -- there's no raw-file ingestion yet (that's Stage 2+).

```bash
npm install
npm run dev    # in one terminal -- starts the server on :3000
npm run seed   # in another -- loads the fixture data
```

Item 3.9: every request needs either a logged-in session or an API token, and an
`x-tenant-id` header naming which business (checked against a real membership, not
trusted on its own). Log in first -- `-c`/`-b` make curl keep the session cookie across
calls:

```bash
TENANT=11111111-1111-1111-1111-111111111111

curl -s -c /tmp/void-cookies -X POST localhost:3000/auth/login \
  -H 'content-type: application/json' \
  -d '{"email": "owner@noodlefan.local", "password": "change-me-noodlefan"}' | jq

# What tools exist right now -- one create/read/update/search per catalog entity type.
curl -s -b /tmp/void-cookies localhost:3000/tools -H "x-tenant-id: $TENANT" | jq '.tools[].name'

# Find 牛腩's id, then add a sixth supplier quote for it (auto-approved: creating a
# quote is low-risk even though price_per_unit itself is a risk-tiered field).
curl -s -b /tmp/void-cookies -X POST localhost:3000/tools/search_ingredient -H "x-tenant-id: $TENANT" \
  -H 'content-type: application/json' -d '{"name_zh": "牛腩"}' | jq

curl -s -b /tmp/void-cookies -X POST localhost:3000/tools/create_quote -H "x-tenant-id: $TENANT" \
  -H 'content-type: application/json' \
  -d '{"ingredient_id": "<beef brisket id>", "supplier_id": "<any supplier id>", "price_per_unit": "3.50", "unit": "lb", "preferred": false, "quoted_at": "2026-12-23T00:00:00Z"}' | jq

# Which dishes use 江西腌萝卜: search recipe_lines for it, then search dishes for the
# parent recipe -- composing two generated tools, not a hand-written query.
curl -s -b /tmp/void-cookies -X POST localhost:3000/tools/search_recipe -H "x-tenant-id: $TENANT" \
  -H 'content-type: application/json' -d '{"name_zh": "江西腌萝卜"}' | jq

curl -s -b /tmp/void-cookies -X POST localhost:3000/tools/search_recipe_line -H "x-tenant-id: $TENANT" \
  -H 'content-type: application/json' -d '{"sub_recipe_id": "<pickled radish recipe id>"}' | jq

curl -s -b /tmp/void-cookies -X POST localhost:3000/tools/search_dish -H "x-tenant-id: $TENANT" \
  -H 'content-type: application/json' -d '{"recipe_id": "<the recipe id from the line above>"}' | jq

# A price change lands in pending (dish.price is risk-tiered "confirm"), not applied
# immediately -- the response's "status" is "pending", and read_dish still shows the
# old price until it's approved.
curl -s -b /tmp/void-cookies -X POST localhost:3000/tools/update_dish -H "x-tenant-id: $TENANT" \
  -H 'content-type: application/json' -d '{"id": "<a dish id>", "price": "15.00"}' | jq

# Only a logged-in owner can approve or reject -- an API token (3.17: how an AI
# connects) never can, even sent alongside a valid owner session.
curl -s -b /tmp/void-cookies -X POST "localhost:3000/change-records/<change id>/approve" \
  -H "x-tenant-id: $TENANT" | jq
```

`npm run business:create` creates a new business with its first owner; `npm run
user:reset-password -- --email=<email> --password=<new password>` resets one (no
public sign-up or password-reset email in v1 -- see `plan/backlog.md` 3.9). An owner
creates and revokes their business's API tokens with `POST /tokens` / `POST
/tokens/:id/revoke` (session-only, never by token) -- the token value is only ever
returned once, at creation.

The full pending-changes queue (list, bulk approve, history, undo) is Stage 3's own
item 3.13, not built yet -- `/change-records/:id/approve` and `.../reject` above are
only enough to gate access correctly ahead of it.

## Connecting your own AI (MCP) / 接入你自己的 AI

Items 3.17/3.19. Void doesn't ship its own AI -- you point an AI desktop app (Claude
Desktop, or anything else that speaks MCP) at this running Void instead, and it gets
the exact same tools as the HTTP surface above: every tool, risk tier and error message
is identical, because the MCP adapter (`src/mcp/server.ts`) calls the same code the
HTTP routes do. This only works for an AI app running **on the same computer** as Void
-- `src/mcp/stdio.ts` talks over stdio, which a web-hosted AI can't reach; that waits
for a real deployment.

Void 自己不提供内置 AI —— 而是让你自己电脑上的 AI 桌面应用（Claude Desktop，或任何支持
MCP 的应用）连到正在运行的这个 Void 实例，拿到和上面 HTTP 接口完全一样的工具：每个
工具、风险等级、错误信息都一样，因为 MCP 适配层（`src/mcp/server.ts`）调用的就是 HTTP
路由背后那同一套代码。这只对**同一台电脑上**运行的 AI 应用有效 —— `src/mcp/stdio.ts`
走的是 stdio，网页版 AI 连不到；要支持网页版得等到真正的生产部署。

**In local mode** (the default for `Start Void.cmd`/a loopback `HOST` and database --
no login, no accounts, no passwords, item 3.18), open Settings and click
**Connect Claude Desktop**. It adds a `void` entry to Claude
Desktop's own config file, keeping every other server already configured there, and
makes a backup first (it changes nothing if the existing file can't be parsed). No
token, no editing JSON by hand. Restart Claude Desktop and Settings shows "connected"
once it has actually called in. A **Disconnect** button undoes it. With one real
business set up, the AI connects to it automatically; with several, pick which one in
that same Settings section first.

**本机模式下**（`Start Void.cmd` 默认走这个模式，即 `HOST` 和数据库都在本机 —— 不需要
登录、账号或密码，见 3.18），打开 Settings，点**接入 Claude Desktop** 按钮。它会往 Claude Desktop 自己的配置文件里加一个 `void`
条目，保留里面已有的其他配置，并且先做一份备份（如果现有文件解析不了，就什么都不改）。
不需要 token，也不用手动编辑 JSON。重启 Claude Desktop，Settings 里会在 AI 真正连上后
显示"已接入"。点**取消接入**可以撤销。只有一个真实商户时，AI 会自动连到它；有多个时，
先在同一个 Settings 区块里选一个。

**Outside local mode** (or to script this by hand), create an API token under
Settings' "Advanced" section instead:

**不在本机模式下**（或者想手动配置），在 Settings 的"高级"部分创建一个 API token：

1. Log in as the business's owner and create an API token (shown once -- copy it
   immediately): `POST /tokens` with the session cookie from `/auth/login` (see the
   curl examples above). This token fixes which business the AI can see; it can never
   choose or switch business itself.

   用商户 owner 的身份登录，创建一个 API token（只显示一次，马上复制下来）：带着
   `/auth/login` 拿到的 session cookie 调 `POST /tokens`（见上面的 curl 示例）。这个
   token 固定了 AI 能看到哪个商户，AI 自己不能选也不能切换。

2. Add Void to the AI app's MCP config by hand. For Claude Desktop, edit its config
   file (on macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`;
   on Windows: `%APPDATA%\Claude\claude_desktop_config.json`) and add:

   手动把 Void 加进 AI 应用的 MCP 配置。以 Claude Desktop 为例，编辑它的配置文件
   （macOS：`~/Library/Application Support/Claude/claude_desktop_config.json`；
   Windows：`%APPDATA%\Claude\claude_desktop_config.json`），加上：

   ```json
   {
     "mcpServers": {
       "void": {
         "command": "node",
         "args": [
           "--require", "/absolute/path/to/void/app/node_modules/tsx/dist/preflight.cjs",
           "--import", "file:///absolute/path/to/void/app/node_modules/tsx/dist/loader.mjs",
           "/absolute/path/to/void/app/src/mcp/stdio.ts"
         ],
         "env": { "VOID_API_TOKEN": "<the token from step 1>" }
       }
     }
   }
   ```

   Absolute paths throughout, and `node` invoked directly rather than through
   `npm`/`npx` -- found by testing 2026-12-26: `.env` (and so `DATABASE_URL`) used to
   load relative to the working directory, which isn't this checkout when an AI app
   spawns the process; and `npm run mcp` prints non-protocol text to stdout, which
   corrupts the MCP stdio stream. `src/env.ts` now resolves `.env` relative to its own
   file instead, and this invocation is the same one `tsx`'s own CLI uses under the
   hood, so nothing but this process's own JSON-RPC output reaches stdout.

   全程用绝对路径，直接调 `node` 而不是经过 `npm`/`npx` —— 这是 2026-12-26 测试时发现的：
   以前 `.env`（进而 `DATABASE_URL`）是相对当前工作目录加载的，而 AI 应用启动这个进程时
   工作目录并不是这个代码库；而且 `npm run mcp` 会往 stdout 打印非协议文本，污染 MCP 的
   stdio 流。现在 `src/env.ts` 改成相对它自己的文件加载 `.env`，而且这里的调用方式和
   `tsx` 自己命令行工具底层用的完全一样，所以 stdout 上只有这个进程自己的 JSON-RPC 输出。

3. Restart the AI app. It should see Void's tools (`create_ingredient`,
   `batch_create`, `list_changes`, ...) and a `void://guide` resource -- read that
   first; it's generated from this business's own live catalog and explains the entry
   order, how to flag an uncertain value, and how to check on what it already
   proposed. It can create and propose changes but can never approve, reject or undo
   one (only a logged-in owner, over HTTP, can) -- that's enforced by the Writer
   itself (rule 8), not by anything MCP-specific, and local mode's own tokenless
   connection has exactly the same restriction.

   重启 AI 应用。应该能看到 Void 的工具（`create_ingredient`、`batch_create`、
   `list_changes` 等）和一个 `void://guide` 资源 —— 先读这个，它是从这个商户当前的
   catalog 实时生成的，说明了录入顺序、怎么标记不确定的值、怎么查自己提交过的东西的
   状态。它能创建和提交变更，但永远不能批准、拒绝或撤销（只有登录的 owner 通过 HTTP
   才行）—— 这是 Writer 自己强制的（rule 8），不是 MCP 这一层特意加的限制，本机模式下
   免 token 的连接也有完全一样的限制。

A script that doesn't need a full AI app can talk to the same server the same way,
using `@modelcontextprotocol/sdk`'s own `Client` (see `tests/mcp.test.ts` for a worked
example over an in-process transport; swap in `StdioClientTransport` spawning
`src/mcp/stdio.ts` for a real subprocess).
