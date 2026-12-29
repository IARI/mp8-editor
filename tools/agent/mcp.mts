/** MCP server (stdio): every editor command is a tool. */
import { readFile } from 'node:fs/promises'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { COMMANDS, type CommandName } from '../../src/shared/agent.ts'
import { START_HELP, run, start } from './client.mts'

const server = new McpServer(
  { name: 'mp8-editor', version: '0.1.0' },
  {
    instructions:
      "Controls the user's MP8 Editor app and, through it, a Kawai MP8 stage piano. The app owns the MIDI port, so leave it running and never open the port yourself. Start with status. Edits stay in the app (undoable) until mp8_write stores them on the piano; ask before that. With the editor's own firmware, mp8_read reads single setups from the MP8. With Kawai's, it only sends dumps when the user starts them on its panel (SYSTEM > Dump). Received dumps are saved automatically, so they can also be read later."
  }
)

const text = (result: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(result) }]
})

server.registerTool('editor_start', { description: START_HELP }, async () => text(await start()))

for (const name of Object.keys(COMMANDS) as CommandName[]) {
  const def = COMMANDS[name]
  server.registerTool(
    name,
    {
      description: def.description,
      inputSchema: def.input,
      annotations: {
        readOnlyHint: 'readOnly' in def,
        destructiveHint: 'destructive' in def,
        openWorldHint: false
      }
    },
    async (input: unknown): Promise<CallToolResult> => {
      const result = await run(name, input)
      if (name !== 'screenshot') return text(result)
      const { file } = result as { file: string }
      const data = await readFile(file, 'base64')
      return { content: [{ type: 'image', data, mimeType: 'image/png' }, ...text(result).content] }
    }
  )
}

await server.connect(new StdioServerTransport())
