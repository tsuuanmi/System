/**
 * The one MCP client the tests use: `@modelcontextprotocol/client` (SDK v2) over stdio.
 * Version negotiation is `auto`: the client probes `server/discover` and falls back to `initialize`.
 */
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

export type McpClient = Client

export interface McpOptions {
  /** The program to run; default this Node. */
  command?: string
  args: string[]
  env: Record<string, string | undefined>
  /** The client name the server sees. */
  name?: string
  /** The child's stderr; `pipe` makes it readable on `transport.stderr`. */
  stderr?: 'pipe' | 'inherit' | 'ignore'
  /** Notification handlers by method, set before connecting. */
  notifications?: Record<string, (notification: { params?: any }) => void>
}

/** A client connected to `command args` over stdio; `transport` is returned for its `stderr`. */
export async function connectMcp(options: McpOptions): Promise<{ client: McpClient; transport: StdioClientTransport }> {
  const { notifications, name = 'test' } = options
  const env = Object.fromEntries(Object.entries(options.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  const transport = new StdioClientTransport({
    command: options.command ?? process.execPath,
    args: options.args,
    env,
    ...(options.stderr ? { stderr: options.stderr } : {}),
  })
  const client = new Client({ name, version: '0' }, { versionNegotiation: { mode: 'auto' } })
  for (const [method, handler] of Object.entries(notifications ?? {})) client.setNotificationHandler(method as never, handler as never)
  await client.connect(transport)
  return { client, transport }
}
