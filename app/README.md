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

Item 3.17. Void doesn't ship its own AI -- you point an AI desktop app (Claude Desktop,
or anything else that speaks MCP) at this running Void instead, and it gets the exact
same tools as the HTTP surface above: every tool, risk tier and error message is
identical, because the MCP adapter (`src/mcp/server.ts`) calls the same code the HTTP
routes do. This only works for an AI app running **on the same computer** as Void --
`npm run mcp` talks over stdio, which a web-hosted AI can't reach; that waits for a
real deployment.

Void 自己不提供内置 AI —— 而是让你自己电脑上的 AI 桌面应用（Claude Desktop，或任何支持
MCP 的应用）连到正在运行的这个 Void 实例，拿到和上面 HTTP 接口完全一样的工具：每个
工具、风险等级、错误信息都一样，因为 MCP 适配层（`src/mcp/server.ts`）调用的就是 HTTP
路由背后那同一套代码。这只对**同一台电脑上**运行的 AI 应用有效 —— `npm run mcp` 走的
是 stdio，网页版 AI 连不到；要支持网页版得等到真正的生产部署。

1. Log in as the business's owner and create an API token (shown once -- copy it
   immediately): `POST /tokens` with the session cookie from `/auth/login` (see the
   curl examples above). This token fixes which business the AI can see; it can never
   choose or switch business itself.

   用商户 owner 的身份登录，创建一个 API token（只显示一次，马上复制下来）：带着
   `/auth/login` 拿到的 session cookie 调 `POST /tokens`（见上面的 curl 示例）。这个
   token 固定了 AI 能看到哪个商户，AI 自己不能选也不能切换。

2. Add Void to the AI app's MCP config. For Claude Desktop, edit its config file (on
   macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`; on
   Windows: `%APPDATA%\Claude\claude_desktop_config.json`) and add:

   把 Void 加进 AI 应用的 MCP 配置。以 Claude Desktop 为例，编辑它的配置文件（macOS：
   `~/Library/Application Support/Claude/claude_desktop_config.json`；Windows：
   `%APPDATA%\Claude\claude_desktop_config.json`），加上：

   ```json
   {
     "mcpServers": {
       "void": {
         "command": "npm",
         "args": ["run", "mcp", "--prefix", "/absolute/path/to/void/app"],
         "env": { "VOID_API_TOKEN": "<the token from step 1>" }
       }
     }
   }
   ```

3. Restart the AI app. It should see Void's tools (`create_ingredient`,
   `batch_create`, `list_changes`, ...) and a `void://guide` resource -- read that
   first; it's generated from this business's own live catalog and explains the entry
   order, how to flag an uncertain value, and how to check on what it already
   proposed. It can create and propose changes but can never approve, reject or undo
   one (only a logged-in owner, over HTTP, can) -- that's enforced by the Writer
   itself (rule 8), not by anything MCP-specific.

   重启 AI 应用。应该能看到 Void 的工具（`create_ingredient`、`batch_create`、
   `list_changes` 等）和一个 `void://guide` 资源 —— 先读这个，它是从这个商户当前的
   catalog 实时生成的，说明了录入顺序、怎么标记不确定的值、怎么查自己提交过的东西的
   状态。它能创建和提交变更，但永远不能批准、拒绝或撤销（只有登录的 owner 通过 HTTP
   才行）—— 这是 Writer 自己强制的（rule 8），不是 MCP 这一层特意加的限制。

A script that doesn't need a full AI app can talk to the same server the same way,
using `@modelcontextprotocol/sdk`'s own `Client` (see `tests/mcp.test.ts` for a worked
example over an in-process transport; swap in `StdioClientTransport` spawning `npm run
mcp` for a real subprocess).
