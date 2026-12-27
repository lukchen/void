import { getImportFiles } from '../import/service.js'
import type { ToolContext } from './execute.js'
import type { ToolDefinition } from './generate.js'

// Item 3.16: "a tool for the AI to list files waiting to be read" — reads
// raw_files joined with import_runs/import_run_rows (not business data,
// no catalog entity type for either), so this is a fixed tool like
// list_changes, not a generated one. "Fetch their content" is the
// already-existing generic `read_raw_file` tool — no second tool needed
// for that half.
export const LIST_FILES_TO_IMPORT_TOOL_DEFINITION: ToolDefinition = {
  name: 'list_files_to_import',
  entityTypeKey: '*',
  operation: 'search',
  description:
    'List raw files for this business that still need attention: never read (nothing has been entered or changed from them yet), partly entered (some rows still pending confirmation), or with failed rows — not files already fully entered. Fetch a file\'s content with read_raw_file using its id.',
  inputSchema: { type: 'object', properties: {}, required: [] },
}

export async function executeListFilesToImport(ctx: ToolContext) {
  const files = await getImportFiles(ctx.db, ctx.tenantId)
  return files.filter((file) => file.status !== 'done')
}
