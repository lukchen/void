import { BATCH_CREATE_TOOL_DEFINITION, CREATE_RECORDS_TOOL_DEFINITION } from './batch.js'
import { BATCH_UPDATE_TOOL_DEFINITION } from './batch-update.js'
import { LIST_CHANGES_TOOL_DEFINITION, WITHDRAW_CHANGES_TOOL_DEFINITION } from './changes.js'
import { GET_DISH_ALLERGENS_TOOL_DEFINITION, GET_DISH_COST_TOOL_DEFINITION, GET_DISH_OPTIONS_TOOL_DEFINITION, GET_NEEDED_ATTENTION_TOOL_DEFINITION } from './check-work.js'
import { GET_CONNECTION_TOOL_DEFINITION } from './connection.js'
import type { ToolDefinition } from './generate.js'
import { LIST_FILES_TO_IMPORT_TOOL_DEFINITION } from './imports.js'
import { INDEX_ENTITY_TOOL_DEFINITION, RESOLVE_ENTITY_TOOL_DEFINITION } from './resolve.js'

// Item 3.21: "keep one shared list of fixed tools for both surfaces" —
// `list_files_to_import` was already wired into `GET /tools` (3.16) but
// never added to the MCP tool list (3.17), so no AI connected over MCP
// could ever discover it. Both src/index.ts and src/mcp/server.ts import
// this one array instead of each keeping their own, so a fixed tool
// (one not generated per catalog entity type, like the generated ones
// already are via `generateToolDefinitions`) can never again exist on
// one surface and not the other.
export const FIXED_TOOL_DEFINITIONS: ToolDefinition[] = [
  GET_CONNECTION_TOOL_DEFINITION,
  GET_DISH_COST_TOOL_DEFINITION,
  GET_DISH_ALLERGENS_TOOL_DEFINITION,
  GET_DISH_OPTIONS_TOOL_DEFINITION,
  GET_NEEDED_ATTENTION_TOOL_DEFINITION,
  CREATE_RECORDS_TOOL_DEFINITION,
  BATCH_CREATE_TOOL_DEFINITION,
  BATCH_UPDATE_TOOL_DEFINITION,
  RESOLVE_ENTITY_TOOL_DEFINITION,
  INDEX_ENTITY_TOOL_DEFINITION,
  LIST_CHANGES_TOOL_DEFINITION,
  WITHDRAW_CHANGES_TOOL_DEFINITION,
  LIST_FILES_TO_IMPORT_TOOL_DEFINITION,
]
