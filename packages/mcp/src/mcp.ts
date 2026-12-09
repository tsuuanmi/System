/**
 * `system mcp`: a stdio MCP server that
 * is a client of the Host. Its tools are the rows with `authority: 'caller'` of the
 * operation table of the code the Host runs (rebuilt when the process recovers
 * on newer code, with `notifications/tools/list_changed`), with the row's zod params as JSON Schema and
 * its summary as the description; each call is forwarded over the socket. A call
 * that finds the connection closed (the Host restarted) reconnects once and is
 * sent again only if its repeat is idempotent: a read, or a write with a `commandId` (made here when the caller gave none). It
 * decides nothing: who may do what is the Host's, from the caller it declares.
 * Each tool declares the `outputSchema` of its row's `result` and returns `structuredContent` beside its text (a result that is
 * not an object is the `result` of one). Each Work is also a resource, `system://work/<id>`, whose reading
 * is `work.show`; the Items of a repository are `system://items/<repo>` (`items.query`) and each is `system://item/<repo>/<id>`.
 * It serves only MCP 2026-07-28 on SDK v2 (ADR-0034): a 2025 `initialize` is refused with -32022. A subscription is a
 * `subscriptions/listen`: each `system://work/<id>`, `system://items/<repo>` or `system://item/<repo>/<id>` in its `resourceSubscriptions` is a
 * `work.watch` on the connection (for an Item, on each of its Works) until the listen ends or is cancelled and no other listen holds it, and the
 * Host's `work.changed` (see the Host README) becomes `notifications/resources/updated`.
 */
import { parseArgs } from 'node:util'
import { Server, type JSONRPCMessage, type SubscriptionFilter, type Transport } from '@modelcontextprotocol/server'
import { StdioServerTransport, serveStdio } from '@modelcontextprotocol/server/stdio'
import type { Caller } from '@system/work'
import { NotRunning, RpcError, annotationsOf, outputSchemaOf, paramsSchemaOf, structuredOf, tableOf, type Client, type Methods } from '@system/host-protocol'
import { operations, type Services } from '@system/host-protocol/operations'
import { explain, operatorId, repeatable, rowsOf, withCommandId, type Code, type Row } from '@system/host-protocol/client'
import { readWorkflowFile } from '@system/work/workflow-files'
import { isWorkflowName } from '@system/workflows'

export type { Code }

/** The MCP tools of a code's table, for its shapes only (no handler runs here): one per row with `authority: 'caller'`. */
export const toolsOf = ({ operations, tableOf }: Code) =>
  Object.entries(tableOf(operations({} as Services)))
    .filter(([, row]) => row.authority === 'caller')
    .map(([name, row]) => ({
      name,
      description: row.summary,
      inputSchema: paramsSchemaOf(row),
      outputSchema: outputSchemaOf(row),
      annotations: annotationsOf(row),
    }))

export const tools = toolsOf({ operations, tableOf })

/** The call policy's rows of a code's table (which operations only read, which take a `commandId`), for its shapes only. */
const rowsOfCode = ({ operations, tableOf }: Code): Map<string, Row> => rowsOf(tableOf(operations({} as Services)))
/** A code's table, for the shape of each result (`structuredContent`). */
const methodsOfCode = ({ operations, tableOf }: Code): Methods => tableOf(operations({} as Services))

/**
 * What a session is told when it connects (the MCP `instructions`), so that
 * it can use System from any repository without reading System's docs.
 */
/** `work.submit`'s `workflow` as a bundled Workflow's name, or a path: one line ending in .yaml or .yml. The MCP server runs on the Host's machine, so it reads the file as the CLI does; anything else is contents. */
function withWorkflowFile(method: string, args: Record<string, unknown>): Record<string, unknown> {
  // ckt-8: `milestone.merge` without a `workflow` runs the bundled integration Workflow.
  const path = typeof args.workflow === 'string' ? args.workflow.trim() : method === 'milestone.merge' && args.workflow === undefined ? 'merge' : ''
  if ((method !== 'work.submit' && method !== 'milestone.merge') || !path || /[\r\n]/.test(path) || !(/\.ya?ml$/i.test(path) || isWorkflowName(path)))
    return args
  try {
    const { workflow, uses } = readWorkflowFile(path)
    const sent = args.uses && typeof args.uses === 'object' ? args.uses : {}
    return { ...args, workflow, uses: { ...uses, ...sent } }
  } catch (error) {
    if (isWorkflowName(path)) throw error
    throw new Error(
      `workflow ${path}: not a readable file (${(error as NodeJS.ErrnoException).code ?? (error as Error).message}); give the path of a Workflow .yaml file on this machine, or the Workflow's contents`,
    )
  }
}

export const INSTRUCTIONS = `System is the durable work control plane on this machine. This session is a
caller: a Worker (a separate agent, in a clean worktree of the repository)
makes the change, and results come back as Artifact IDs.

When to use it
- A change that must be checked and merged, independent attempts, or work that
  should survive this session.
- Quick edits and questions stay in this session.

What a repository needs
- It is on GitHub, has an integration branch (\`dev\` by default), and a committed \`.system/checks.yaml\`.
- System merges a change into the integration branch when its checks pass. The
  operator merges it into the release branch (\`main\` by default). The names
  come from an optional \`.system/repository.yaml\` (\`integrationBranch\`,
  \`releaseBranch\`, \`batchPrefix\`, \`remote\`); below, dev, main and m/ are the defaults.

Steps (the tools may be shown as status, item_claim, task_new, work_submit, with _ for .)
1. \`status\` with the repository: what is done, in progress (by whom) and to do.
   To carry an Item on before a Work exists, \`item_claim\` it; status then
   shows your claim, and the Work you submit for the Item takes it over.
2. \`task_new\` with the repository and the \`item\`; its result is
   \`{ task, base }\`: pass \`task\` alone as the input.
   For an Item leave the \`ref\` out: the Task starts from the commit the Item's
   line was read at. Give a \`ref\` only to start from another commit; without
   an Item the default is the fetched tip of the remote's integration branch;
   \`HEAD\` given explicitly is the checkout.
   The Task of an Item is the Item's line: the Item names its files, its tests
   and what shows it is done, so the Worker needs nothing more; write no
   context pack for it. \`(workflow: <name>)\` at the end of the line picks the
   Workflow (develop unless the line says otherwise).
   For a Task that names no Item, write the instructions as a context pack,
   prose under these headings, so the Worker reads the named files first
   instead of exploring: Goal (what and why); Files to change and why (the
   files the Worker reads first); Tests to add or update; Invariants not to
   change; Out of scope; Done when (what shows it is finished).
   Read the skill \`item-line\` before writing or rewriting an Item line
   (.agents/skills/item-line/SKILL.md): a claim about the code rests on an
   Anchor, \`<path>: "<verbatim excerpt>"\`, and task_new refuses a line
   that breaks the Anchor rule (force does not lift it); a Pass skips it as
   "needs Anchors".
   One Item fits one Worker attempt (about an hour): split a Done when with
   several independent parts into several Items. Template:
   packages/workflows/README.md of System.
3. \`work_submit\` with the Workflow name \`develop\` for any change to a repository
   (the Worker writes the tests first, then the code, and runs the checks);
   \`workflow\` is a bundled Workflow's name, the path of a file on this
   machine (\`~\` expanded), or the Workflow's contents. The others bundled:
   maintain (a cleanup that keeps
   behaviour), research (questions answered from the web), research-lanes (the same question answered on two Providers and merged, with where they differ),
   critique (findings on a repository or a change from four angles, one summary),
   plan (Item lines proposed from an Intent), brainstorm, and checks (the Sub-workflow the others use to
   check a change).
   A Batch branch \`m/<name>\` (Items ending \`(branch: m/<name>)\`) is merged into
   the integration branch by \`milestone_merge\` with the repository and the branch: it stores the Task
   and runs the \`merge\` Workflow, and its result lists the Items of the branch
   (\`items\`) for when the checks fail.
4. Follow it with \`work_watch\` or \`work_events\`; read details by ID
   (\`work_show\`, \`artifact_show\`). To know when a Work is done without
   asking, run \`system work wait <id>\` as a background command.

Intent
When the operator settles what they want ("chốt", "đồng ý", "yes"), store it
with \`intent_new\` (title; Markdown body with Outcome, Why, Constraints and
Out of scope) before you write Items. Encouraged for new Items, not required.
Set \`settledByOperator: true\` only when the operator settled that Intent in
this session; System does not see the conversation, so an Intent without it is
not counted as an operator act. Likewise call \`artifact_confirm\` (the stored
Artifact's ID and a note) only when the operator confirmed that dataset or
label set in this session.

Bootstrap of a new repository (you do this, there is no script)
1. Run \`system bootstrap plan --repo <path>\` and do the human steps it prints.
2. Ask the operator before creating the integration branch (\`dev\`) from the release branch (\`main\`).
3. The first \`.system/checks.yaml\` is a direct commit on \`dev\` that the operator reviews: admission
   refuses a Work without one.
4. Write the Items as files, \`.system/items/<id>.yaml\` (the tool \`item_new\`), and commit them on \`dev\` before the push.
5. Run \`system bootstrap check\` until it passes. If AGENTS.md is missing, write it from
   section 9, "Repository profile and agent
   contract", of ~/.system/current/docs/governance/documentation-architecture.md.

Only a human approves, denies or verifies again. Never try to act as the
human: print the exact command for the operator to run in a terminal, such as
\`system approve <work>\`, \`system deny <work>\` or
\`system work retry <work> --step ship.checks\`.
`

/** The most an MCP tool result shows, in bytes (alog-2): reads are bounded where they are shown; the Host and the CLI keep everything. */
const RESULT_BOUND = 32 * 1024
/** `artifact.cat`'s part through MCP when the caller gave no `maxBytes`: its base64 and the reply's other fields fit the bound. */
const CAT_PART = 24_000

const sizeOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value) ?? 'null')

/** A `work.show` result over the bound without its oldest events, saying how many were left out and which call returns them. */
function boundShow(record: unknown): unknown {
  const shown = record as { events?: unknown[] } | null
  if (sizeOf(record) <= RESULT_BOUND || !shown || !Array.isArray(shown.events)) return record
  const events = shown.events
  const trimmed = (dropped: number) => ({
    ...shown,
    events: events.slice(dropped),
    omittedEvents: dropped,
    omittedNote: `the ${dropped} oldest events are left out; \`work.events\` returns them`,
  })
  let low = 0
  let high = events.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (sizeOf(trimmed(middle)) <= RESULT_BOUND) high = middle
    else low = middle + 1
  }
  return trimmed(low)
}

/** The text of a tool result: itself when within the bound, else its first bytes and a marker line with the full size and the call that returns the rest. */
function boundText(text: string, tool: string): string {
  const size = Buffer.byteLength(text)
  if (size <= RESULT_BOUND) return text
  const kept = Buffer.from(text)
    .subarray(0, RESULT_BOUND)
    .toString('utf8')
    .replace(/\uFFFD+$/, '')
  const rest =
    tool === 'artifact.cat'
      ? 'call `artifact.cat` with `offset` and a smaller `maxBytes` to read the rest'
      : tool === 'work.show'
        ? 'call `work.events` for the events'
        : tool === 'work.events'
          ? 'call `work.events` again with `after` set to the last `seq` you read'
          : tool === 'work.trace'
            ? 'call `artifact.cat` on the log or check-run IDs, or run `system work trace` in the CLI'
            : `call \`${tool}\` again with narrower arguments for the rest`
  return `${kept}\n[cut: the result is ${size} bytes, the first ${Buffer.byteLength(kept)} are shown; ${rest}]`
}

const WORK_URI = /^system:\/\/work\/(.+)$/
const ITEMS_URI = /^system:\/\/items\/(.+)$/
const ITEM_URI = /^system:\/\/item\/(.+)\/([^/]+)$/

/** What a resource URI names: a Work, the Items of a repository, or one Item. */
type Resource = { kind: 'work'; workId: string } | { kind: 'items'; repository: string } | { kind: 'item'; repository: string; item: string }

const resourceOf = (uri: string): Resource => {
  const work = WORK_URI.exec(uri)?.[1]
  if (work) return { kind: 'work', workId: work }
  const item = ITEM_URI.exec(uri)
  if (item) return { kind: 'item', repository: item[1]!, item: item[2]! }
  const items = ITEMS_URI.exec(uri)?.[1]
  if (items) return { kind: 'items', repository: items }
  throw new Error(`unknown resource ${uri}: a resource is system://work/<id>, system://items/<repo> or system://item/<repo>/<id>`)
}

/** What `createMcpServer` returns: the SDK server, and what a serving entry tells it about the `subscriptions/listen`s it holds. */
export interface McpSession {
  server: Server
  /** A listen with this id opened with `filter`: watch the Works of its `resourceSubscriptions` on the Host. Rejects when one cannot be watched. */
  listen(id: string | number, filter: SubscriptionFilter): Promise<void>
  /** The listen ended or was cancelled: unwatch what no other listen holds. */
  unlisten(id: string | number): Promise<void>
  /** The connection ended: close the Host connection. */
  close(): Promise<void>
}

/** The MCP server of one connection: a client of the Host opened on its first call (`open`, as `home`'s caller). */
export function createMcpServer(home: string, open: (who: Caller, onCode: (code: Code) => void) => Promise<Client>): McpSession {
  const who: Caller = { type: 'agent', operatorId: operatorId() }

  const server = new Server(
    { name: 'system', version: '0.0.0' },
    { capabilities: { tools: { listChanged: true }, resources: { subscribe: true } }, instructions: INSTRUCTIONS },
  )
  /** The resource URIs each open listen names. */
  const listens = new Map<string | number, string[]>()
  /** How many listens hold each resource URI. */
  const held = new Map<string, number>()
  /** A notification the client never got: this server has no Context, so the line goes to stderr. */
  const noticeFailed = (what: string) => (error: unknown) => {
    process.stderr.write(`system: mcp: ${what} not sent: ${error instanceof Error ? error.message : String(error)}\n`)
  }
  /** The Works a listen named; each connection to the Host watches them again when it is opened. */
  const subscribed = new Set<string>()
  /**
   * The Item resources a listen named, each with the Works of it that this connection watches. The Host sends `work.changed`
   * for a watched Work only, so the Works are those that exist when the listen opens, and those found again when a watched Work
   * changes or this session submits, retries or runs one.
   */
  const itemWatches = new Map<string, Set<string>>()
  const watchedIds = () => new Set([...subscribed, ...[...itemWatches.values()].flatMap((ids) => [...ids])])
  const notify = (uri: string) => void server.sendResourceUpdated({ uri }).catch(noticeFailed(`resource update of ${uri}`))
  const heard = (method: string, params: unknown) => {
    if (method !== 'work.changed') return
    const { workId } = params as { workId: string }
    if (subscribed.has(workId)) notify(`system://work/${workId}`)
    for (const [uri, ids] of itemWatches)
      if (ids.has(workId)) {
        notify(uri)
        void refreshItems([uri])
      }
  }
  let current = tools
  let rows = rowsOfCode({ operations, tableOf })
  let methods = new Map(Object.entries(methodsOfCode({ operations, tableOf })))
  /** The Host runs newer code: list its tools; if its table cannot be read, keep the list. */
  const newCode = (code: Code) => {
    try {
      current = toolsOf(code)
      rows = rowsOfCode(code)
      methods = new Map(Object.entries(methodsOfCode(code)))
    } catch {
      return
    }
    void server.sendToolListChanged().catch(noticeFailed('tool list change'))
  }
  const connectHost = async (): Promise<Client> => {
    const client = await open(who, newCode)
    client.onNotice(heard)
    const watches = [...watchedIds()].map((workId) => ({ workId }))
    await Promise.allSettled(watches.map((params) => client.call('work.watch', params)))
    return client
  }
  let session: Promise<Client> | undefined
  const link = () =>
    (session ??= connectHost().catch((error) => {
      session = undefined
      throw error
    }))
  /** A failure as the message the client reads; a lost connection is opened again by the next call. */
  const failed = (error: unknown): Error => {
    if (!(error instanceof RpcError)) session = undefined
    const failure = explain(error, home)
    if (!(failure instanceof Error)) return new Error(String(failure))
    // A lost connection says why (the Host stopped or was restarted), so a session can tell it from a Host that never ran.
    return error instanceof NotRunning && failure !== error ? new Error(`${failure.message} [${error.message}]`, { cause: error }) : failure
  }
  server.setRequestHandler('tools/list', () => ({ tools: current as never }))
  /** A closed connection; by name too, because a client of newer code (see `openCurrent`) throws that code's own NotRunning class. */
  const lost = (error: unknown) => error instanceof NotRunning || (error instanceof Error && error.constructor.name === 'NotRunning')
  /**
   * Run a Host call for a request: a failure is the request's error. A connection that was open and is found closed
   * (the Host restarted, e.g. a `system update`) is opened again, with the version handshake, and the call is sent
   * once more, but only when its repeat is idempotent: a read, or a write with a `commandId` (made before the first send; the Host answers a
   * repeat from its receipt). Any other write may have been done before the connection closed, so it reports the
   * error and the next call reconnects.
   */
  const forwarded = async (method: string, given: object): Promise<unknown> => {
    // A write that takes a `commandId` gets one here, before the first send, so that the repeat reuses it.
    const row = rows.get(method)
    const params = withCommandId(row, given, 'mcp-')
    const again = repeatable(row, params)
    let client: Client
    try {
      client = await link()
    } catch (error) {
      throw failed(error)
    }
    try {
      return await client.call(method, params)
    } catch (error) {
      if (!lost(error) || !again) throw failed(error)
      session = undefined
    }
    try {
      return await (await link()).call(method, params)
    } catch (error) {
      throw failed(error)
    }
  }
  /** The Works an Item resource covers now: those of its Item, or of every Item of the repository. */
  const worksOf = async (resource: Resource): Promise<string[]> => {
    if (resource.kind === 'work') return []
    const { items } = (await forwarded('items.query', { repository: resource.repository })) as { items: { id: string; works: { id: string }[] }[] }
    return items.filter((i) => resource.kind === 'items' || i.id === resource.item).flatMap((i) => i.works.map((w) => w.id))
  }
  /** Watch the Works an Item resource covers that this connection does not watch yet. */
  const refreshItems = async (uris: string[]) => {
    for (const uri of uris) {
      const ids = itemWatches.get(uri)
      if (!ids) continue
      try {
        for (const workId of await worksOf(resourceOf(uri)))
          if (!watchedIds().has(workId)) {
            await forwarded('work.watch', { workId })
            ids.add(workId)
          } else ids.add(workId)
      } catch (error) {
        noticeFailed(`watch of ${uri}`)(error)
      }
    }
  }
  server.setRequestHandler('tools/call', async ({ params }) => {
    try {
      if (!current.some((tool) => tool.name === params.name)) throw new Error(`unknown tool ${params.name}`)
      let args = withWorkflowFile(params.name, params.arguments ?? {})
      if (params.name === 'artifact.cat' && args.maxBytes === undefined) args = { ...args, maxBytes: CAT_PART }
      const result = await forwarded(params.name, args)
      // A Work this session started may be one an Item subscription has not seen.
      if (/^(work\.(submit|run|retry)|milestone\.merge)$/.test(params.name)) void refreshItems([...itemWatches.keys()])
      const shown = params.name === 'work.show' ? boundShow(result) : result
      const method = methods.get(params.name)
      return {
        content: [{ type: 'text' as const, text: boundText(JSON.stringify(shown) ?? 'null', params.name) }],
        ...(method?.result ? { structuredContent: structuredOf(method, shown) } : {}),
      }
    } catch (error) {
      return { isError: true, content: [{ type: 'text' as const, text: (error as Error).message }] }
    }
  })
  server.setRequestHandler('resources/list', async () => ({
    resources: ((await forwarded('work.list', {})) as { id: string; status: string }[]).map((work) => ({
      uri: `system://work/${work.id}`,
      name: work.id,
      description: `Work ${work.id}: ${work.status}`,
      mimeType: 'application/json',
    })),
  }))
  /** The data of a resource: a Work's record, the `items.query` of a repository, or one Item of it. */
  const readResource = async (resource: Resource): Promise<{ data: unknown; tool: string }> => {
    if (resource.kind === 'work') return { data: boundShow(await forwarded('work.show', { workId: resource.workId })), tool: 'work.show' }
    const query = (await forwarded('items.query', { repository: resource.repository })) as { items: { id: string }[] }
    if (resource.kind === 'items') return { data: query, tool: 'items.query' }
    const item = query.items.find((i) => i.id === resource.item)
    if (!item) throw new Error(`no Item ${resource.item} in ${resource.repository}`)
    return { data: { repository: resource.repository, item }, tool: 'items.query' }
  }
  server.setRequestHandler('resources/read', async ({ params }) => {
    const { data, tool } = await readResource(resourceOf(params.uri))
    return { contents: [{ uri: params.uri, mimeType: 'application/json', text: boundText(JSON.stringify(data), tool) }] }
  })
  server.setRequestHandler('resources/templates/list', () => ({
    resourceTemplates: [
      { uriTemplate: 'system://work/{id}', name: 'work', description: 'A Work: its record (`work.show`).', mimeType: 'application/json' },
      {
        uriTemplate: 'system://items/{repository}',
        name: 'items',
        description:
          'The Items of a repository with their state and Works, and the totals (`items.query`). A subscriber hears when a Work of one of them changes.',
        mimeType: 'application/json',
      },
      {
        uriTemplate: 'system://item/{repository}/{id}',
        name: 'item',
        description: 'One Item of a repository, with its state and Works. A subscriber hears when a Work of the Item changes.',
        mimeType: 'application/json',
      },
    ],
  }))
  const hold = async (uri: string) => {
    const resource = resourceOf(uri)
    if (held.get(uri)) {
      held.set(uri, held.get(uri)! + 1)
      return
    }
    if (resource.kind === 'work') {
      await forwarded('work.watch', { workId: resource.workId })
      subscribed.add(resource.workId)
    } else {
      itemWatches.set(uri, new Set())
      await refreshItems([uri])
    }
    held.set(uri, 1)
  }
  const release = async (uri: string) => {
    const count = (held.get(uri) ?? 1) - 1
    if (count > 0) return void held.set(uri, count)
    held.delete(uri)
    const resource = resourceOf(uri)
    if (resource.kind === 'work') {
      subscribed.delete(resource.workId)
      if (!watchedIds().has(resource.workId)) await forwarded('work.unwatch', { workId: resource.workId }).catch(noticeFailed(`unwatch of ${resource.workId}`))
      return
    }
    const ids = itemWatches.get(uri) ?? new Set<string>()
    itemWatches.delete(uri)
    const kept = watchedIds()
    for (const workId of ids) if (!kept.has(workId)) await forwarded('work.unwatch', { workId }).catch(noticeFailed(`unwatch of ${workId}`))
  }
  return {
    server,
    async listen(id, filter) {
      const uris = [...new Set(filter.resourceSubscriptions ?? [])]
      for (const uri of uris) resourceOf(uri)
      const taken: string[] = []
      try {
        for (const uri of uris) {
          await hold(uri)
          taken.push(uri)
        }
      } catch (error) {
        for (const uri of taken) await release(uri)
        throw error
      }
      listens.set(id, uris)
    },
    async unlisten(id) {
      const uris = listens.get(id)
      listens.delete(id)
      for (const uri of uris ?? []) await release(uri)
    },
    async close() {
      listens.clear()
      held.clear()
      if (session) (await session.catch(() => undefined))?.close()
    },
  }
}

const isRequest = (message: JSONRPCMessage): message is JSONRPCMessage & { id: string | number; method: string; params?: any } =>
  'method' in message && 'id' in message

/**
 * A stdio transport that tells the session of the connection about the `subscriptions/listen`s the SDK's stdio entry answers itself: a listen
 * is held (its URIs watched on the Host) before the entry sees, and so acknowledges, it, and one cancelled with `notifications/cancelled` is
 * released. A listen that cannot be held is answered with its error and goes no further.
 */
function listenTransport(current: () => McpSession | undefined, onClosed: () => void): Transport {
  const inner = new StdioServerTransport()
  const replaced = process.env.SYSTEM_MCP_REPLACED === '1'
  const wrapper: Transport = {
    start: () => inner.start(),
    send: async (message) => {
      await inner.send(message)
      // A child that replaced another (the front sets SYSTEM_MCP_REPLACED) tells the resent listen that the tools may have changed.
      if (replaced && 'method' in message && message.method === 'notifications/subscriptions/acknowledged') {
        const honored = (message.params as { notifications?: { toolsListChanged?: boolean } } | undefined)?.notifications
        if (honored?.toolsListChanged === true)
          await current()
            ?.server.sendToolListChanged()
            .catch(() => undefined)
      }
    },
    close: () => inner.close(),
  }
  let queue: Promise<void> = Promise.resolve()
  inner.onmessage = (message: JSONRPCMessage) => {
    // In order, so that a cancel never overtakes the listen it names.
    queue = queue.then(async () => {
      const session = current()
      if (session && isRequest(message) && message.method === 'subscriptions/listen') {
        try {
          await session.listen(message.id, (message.params?.notifications ?? {}) as SubscriptionFilter)
        } catch (error) {
          await inner.send({ jsonrpc: '2.0', id: message.id, error: { code: -32602, message: error instanceof Error ? error.message : String(error) } })
          return
        }
      } else if (session && 'method' in message && message.method === 'notifications/cancelled') {
        const id = (message.params as { requestId?: string | number } | undefined)?.requestId
        if (id !== undefined) await session.unlisten(id)
      }
      wrapper.onmessage?.(message)
    })
  }
  inner.onerror = (error) => wrapper.onerror?.(error)
  inner.onclose = () => {
    onClosed()
    wrapper.onclose?.()
  }
  return wrapper
}

/** Serve MCP 2026-07-28 on stdio until the client closes it; resolves the exit code. */
export async function runMcp(args: string[], home: string, open: (who: Caller, onCode: (code: Code) => void) => Promise<Client>): Promise<number> {
  try {
    parseArgs({ args, options: {}, allowPositionals: false })
  } catch (error) {
    process.stderr.write(`system: mcp: ${(error as Error).message}\nusage: system mcp\n`)
    return 2
  }
  /**
   * The session of the connection. A client may open its listen before the entry builds the instance (a stateless `server/discover` needs none),
   * so a session made for that listen is the one the entry's factory then returns; any later instance (a second probe) gets its own.
   */
  const sessions: McpSession[] = []
  let claimed = false
  const make = () => {
    const session = createMcpServer(home, open)
    sessions.push(session)
    return session
  }
  const closed = new Promise<void>((resolve) => {
    serveStdio(
      () => {
        const session = !claimed && sessions[0] ? sessions[0] : make()
        claimed = true
        return session.server
      },
      {
        legacy: 'reject',
        transport: listenTransport(() => sessions.at(-1) ?? make(), resolve),
        onerror: (error) => process.stderr.write(`system: mcp: ${error.message}\n`),
      },
    )
  })
  await closed
  await Promise.all(sessions.map((session) => session.close()))
  return 0
}
