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
 * Five more tools are not rows of the table: `approval.decide`, `work.verifyAgain` and `release.approve` (ADR-0036), and `workers.recheck` and
 * `workers.loginRemote` (ADR-0038; one switch, `accounts`), each listed only when the
 * Operator socket answers, the profile's switch for that kind (`heldWork`, `verifyAgain`, `releaseApprove`, `accounts`) is on and the client's name (`clientInfo`) is in the profile's list (the Host's `approval.policy`); each carries
 * `_meta["anthropic/requiresUserInteraction"]` so that Claude Code asks the person at every call, and each call goes over the Operator socket as a
 * human caller with channel `mcp`. The Host refuses what the policy does not allow, whatever this server listed.
 * It serves only MCP 2026-07-28 on SDK v2 (ADR-0034): a request naming no protocol version is refused with -32602 and a 2025 `initialize` with -32022,
 * both telling the session to reconnect. It serves no resource subscriptions (ADR-0035): a `subscriptions/listen` may name only `toolsListChanged`.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { ProtocolError, ProtocolErrorCode, Server, type JSONRPCMessage, type SubscriptionFilter, type Transport } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import type { Caller } from '@system/work'
import { CLOCKS } from '@system/work/contract'
import { NotRunning, RpcError, annotationsOf, outputSchemaOf, paramsSchemaOf, structuredOf, tableOf, type Client, type Methods } from '@system/host-protocol'
import { operations, type Services } from '@system/host-protocol/operations'
import { explain, operatorId, repeatable, rowsOf, withCommandId, type Code, type Row } from '@system/host-protocol/client'
import { readWorkflowFile } from '@system/work/workflow-files'
import { releaseEntry } from '@system/install/service'
import { isWorkflowName } from '@system/workflows'

export type { Code }

/** The MCP tools of a code's table, for its shapes only (no handler runs here): one per row with `authority: 'caller'`. */
export const toolsOf = ({ operations, tableOf }: Code) =>
  Object.entries(tableOf(operations({} as Services)))
    .filter(([name, row]) => row.authority === 'caller' && !HOST_ONLY.has(name))
    .map(([name, row]) => ({
      name,
      description: row.summary,
      inputSchema: paramsSchemaOf(row),
      outputSchema: outputSchemaOf(row),
      title: annotationsOf(name, row).title,
      annotations: annotationsOf(name, row),
    }))

/** Rows of the table that are the Host's answers to this server itself, not tools. */
const HOST_ONLY = new Set(['approval.policy'])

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
- A git remote (any host; on GitHub System also opens a pull request), an integration branch (\`dev\` by default), and a committed \`.system/checks.yaml\`.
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
   \`item_new\` gives an Item without \`id\` the next \`i-<n>\`: leave \`id\` out.
   Read the skill \`item-line\` before writing or rewriting an Item line
   (system init and system update
   install it): a claim about the code rests on an
   Anchor, \`<path>: "<verbatim excerpt>"\`, and task_new refuses a line
   that breaks the Anchor rule (force does not lift it); a Pass skips it as
   "needs Anchors".
   An Item is split only where its parts are independent; a good Item is one
   whose requirement is clear, not one that is small (ADR-0044). Template:
   packages/workflows/README.md of System.
3. \`work_submit\` with the Workflow name \`develop\` for any change to a repository
   (the Worker writes the tests first, then the code, and runs the checks);
   \`workflow\` is a bundled Workflow's name, the path of a file on this
   machine (\`~\` expanded), or the Workflow's contents. The others bundled:
   maintain (a cleanup that keeps
   behaviour), research (questions answered from the web), research-lanes (the same question answered on two Providers and merged, with where they differ),
   review (findings on a repository or a change from four angles, one summary),
   plan (Item lines proposed from an Intent), brainstorm, investigate (one web search report with its sources, not checked: the
   gathering step of a larger research), synthesise (one checked report merged from the reports in the Task's context), and verify (the required checks run on a commit as it is).
   A Batch branch \`m/<name>\` (Items ending \`(branch: m/<name>)\`) is merged into
   the integration branch by \`milestone_merge\` with the repository and the branch: it stores the Task
   and runs the \`merge\` Workflow, and its result lists the Items of the branch
   (\`items\`) for when the checks fail.
4. Follow it with \`work_events\`; read details by ID
   (\`work_show\`, \`artifact_show\`). To know when a Work is done without
   asking, run \`system work wait <id>\` as a background command.

Intent
When the operator settles what they want ("chốt", "đồng ý", "yes"), store it
with \`intent_new\` (title; Markdown body with Outcome, Why, Constraints and
Out of scope) before you write Items. Encouraged for new Items, not required.
When it is about what the operator does or sees, its Constraints name the
channel the operator uses (the desktop app or Remote Control, a terminal, a
phone), and its Items measure on that channel. Set \`settledByOperator: true\` only when the operator settled that Intent in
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

Approvals
Only a human approves or denies a held Work, asks a verify step again, approves a
commit for release, or rechecks or signs in a browser Account. When a Work is
held, a verify step should run again, a commit of the integration branch awaits
release approval, or a browser Account needs a recheck or a remote sign-in, the
caller says in chat what it awaits and why, then calls the tool itself with the
decision it recommends and that why as \`reason\`; your client asks the operator to
confirm each call, and that prompt is the question. The client shows this prompt
in every permission mode, auto and bypassPermissions included, and offers no
'always allow'; so the caller does not ask in chat first, it calls the tool and
the prompt is the question. When the evidence is weak (a verdict passed at its
edge, a source that did not confirm), it still calls, with the decision it
recommends (\`denied\`, or a verify step asked again) and the weakness in
\`reason\`, which the prompt shows. Allow is the operator's decision. Deny in the
prompt decides nothing:
the caller does not call again for the same Works or Account and asks the
operator in chat.
- \`approval.decide\`: approve or deny held Works;
- \`work.verifyAgain\`: ask a verify step of a Work again;
- \`release.approve\`: approve a commit of the integration branch for release;
- \`workers.recheck\`: recheck a browser Account (\`system workers recheck <ref>\`);
- \`workers.loginRemote\`: sign a browser Account in remotely (\`system workers login <ref> --remote\`).
Print the terminal command only where the tool is not listed, or the client
denied the call without asking (a \`claude -p\` or scheduled session). Never try
to act as the human: the commands are \`system approve <work>\`,
\`system deny <work>\`, \`system work retry <work> --step <verify step>\`,
\`system release approve <commit>\`, \`system workers recheck <ref>\` and
\`system workers login <ref> --remote\`. \`credentials.set\` and \`workers.login\`
with cookies stay at a terminal because their values would pass through the model.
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

const DECIDE = 'approval.decide'

/** The table's rows, for the shapes of the approval tools that forward one (`outputSchema`). */
const ROWS = tableOf(operations({} as Services))
/** The `outputSchema` of the row an approval tool forwards. */
const outputOf = (name: string) => outputSchemaOf(ROWS[name]!)
/** The `title` and `annotations` of an approval tool, derived as a table row's are: a write, not idempotent. */
const metaOf = (name: string) => {
  const annotations = annotationsOf(name, {})
  return { title: annotations.title, annotations }
}

/** The client a request names (`clientInfo` in its envelope, MCP 2026-07-28), else the one the SDK holds from the session. */
const CLIENT_INFO = 'io.modelcontextprotocol/clientInfo'

/** The tool `approval.decide` (ADR-0036 decision 1): one or several held Works, one decision, one reason. */
const decideTool = {
  name: DECIDE,
  description:
    "Approve or deny the held Works `workIds` and continue them, with one decision and one reason, like `system approve` and `system deny`. The client asks the person to confirm every call; it is sent to the Host as a human's decision recorded with channel `mcp` and the client's name and version.",
  inputSchema: {
    type: 'object' as const,
    properties: {
      workIds: { type: 'array', items: { type: 'string', minLength: 1 }, minItems: 1, description: 'The held Works to decide.' },
      decision: { type: 'string', enum: ['approved', 'denied'] },
      reason: { type: 'string', minLength: 1 },
    },
    required: ['workIds', 'decision', 'reason'],
    additionalProperties: false,
  },
  outputSchema: {
    type: 'object' as const,
    properties: {
      decided: { type: 'array', items: { type: 'object', properties: { workId: { type: 'string' }, status: { type: 'string' } }, required: ['workId'] } },
    },
    required: ['decided'],
  },
  ...metaOf('approval.decide'),
  _meta: { 'anthropic/requiresUserInteraction': true },
}

const VERIFY_AGAIN = 'work.verifyAgain'
const RELEASE_APPROVE = 'release.approve'

/** The tool `work.verifyAgain` (ADR-0036 decision 1): a verify step of a failed, cancelled or held Work asked again. */
const verifyAgainTool = {
  name: VERIFY_AGAIN,
  description:
    "Ask a verify step of a failed, cancelled or held Work again, as a new attempt on the same subject with the same pinned criteria, like `system work retry <work> --step <verify step>`. The client asks the person to confirm every call; it is sent to the Host as a human's request recorded with channel `mcp` and the client's name and version.",
  inputSchema: {
    type: 'object' as const,
    properties: {
      workId: { type: 'string', minLength: 1 },
      step: { type: 'string', minLength: 1, description: 'The verify step.' },
      reason: { type: 'string' },
    },
    required: ['workId', 'step'],
    additionalProperties: false,
  },
  outputSchema: outputOf('work.verifyAgain'),
  ...metaOf('work.verifyAgain'),
  _meta: { 'anthropic/requiresUserInteraction': true },
}

/** The tool `release.approve` (ADR-0036 decision 1): a commit of `dev` approved for release. */
const releaseApproveTool = {
  name: RELEASE_APPROVE,
  description:
    "Approve a commit of `dev` for release, like `system release approve <commit>`: stores a release-approval@1 Artifact and returns `{ approval }`. The client asks the person to confirm every call; it is recorded with channel `mcp` and the client's name and version.",
  inputSchema: {
    type: 'object' as const,
    properties: { commit: { type: 'string', pattern: '^[0-9a-fA-F]{7,40}$', description: 'The commit, 7 to 40 hex characters.' } },
    required: ['commit'],
    additionalProperties: false,
  },
  outputSchema: outputOf('release.approve'),
  ...metaOf('release.approve'),
  _meta: { 'anthropic/requiresUserInteraction': true },
}

const RECHECK = 'workers.recheck'
const LOGIN_REMOTE = 'workers.loginRemote'
const LOGIN_WAIT = 'workers.loginWait'

/** The tool `workers.recheck` (ADR-0038 decision 1): a quarantined or cooling-down browser Account rechecked. */
const recheckTool = {
  name: RECHECK,
  description:
    'Recheck a browser Account that is quarantined or cooling down, like `system workers recheck <ref>`: its profile opens headed on a private display and the sign-in is checked; nothing is sent. Returns `{ ready, state, detail }`. The client asks the person to confirm every call; it is sent to the Host as a human caller with channel `mcp`.',
  inputSchema: {
    type: 'object' as const,
    properties: { ref: { type: 'string', minLength: 1, description: 'The Account, `web/<site>/<name>`.' } },
    required: ['ref'],
    additionalProperties: false,
  },
  outputSchema: outputOf('workers.recheck'),
  ...metaOf('workers.recheck'),
  _meta: { 'anthropic/requiresUserInteraction': true },
}

/** The tool `workers.loginRemote` (ADR-0038 decision 1): a remote sign-in of a browser Account started. */
const loginRemoteTool = {
  name: LOGIN_REMOTE,
  description:
    'Start a remote sign-in of a browser Account, like `system workers login <ref> --remote`: returns `{ url, port, ssh, expiresAt }`; the operator tunnels to the port over SSH. The client asks the person to confirm every call; it is sent to the Host as a human caller with channel `mcp`.',
  inputSchema: {
    type: 'object' as const,
    properties: { ref: { type: 'string', minLength: 1, description: 'The Account, `web/<site>/<name>`.' } },
    required: ['ref'],
    additionalProperties: false,
  },
  outputSchema: outputOf('workers.loginRemote'),
  ...metaOf('workers.loginRemote'),
  _meta: { 'anthropic/requiresUserInteraction': true },
}

/** The kinds of operator operation `system mcp` may offer, each with its own switch in the profile (`accounts` is one switch for two tools). */
type Kind = 'heldWork' | 'verifyAgain' | 'releaseApprove' | 'accounts'
const KINDS: Kind[] = ['heldWork', 'verifyAgain', 'releaseApprove', 'accounts']
const APPROVALS: Record<Kind, { tools: { name: string }[]; label: string }> = {
  heldWork: { tools: [decideTool], label: 'approvals of held Works' },
  verifyAgain: { tools: [verifyAgainTool], label: 'asking a verify step again' },
  releaseApprove: { tools: [releaseApproveTool], label: 'approving a commit for release' },
  accounts: { tools: [recheckTool, loginRemoteTool], label: 'rechecking or signing in an Account' },
}
/** The kind a forwarded tool belongs to. */
const FORWARDED: Record<string, Exclude<Kind, 'heldWork'>> = {
  [VERIFY_AGAIN]: 'verifyAgain',
  [RELEASE_APPROVE]: 'releaseApprove',
  [RECHECK]: 'accounts',
  [LOGIN_REMOTE]: 'accounts',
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
  // server/resources, Error Handling (2026-07-28): a resource that does not exist is -32602 with `data.uri`.
  throw new ProtocolError(
    ProtocolErrorCode.InvalidParams,
    `resource not found: ${uri}: a resource is system://work/<id>, system://items/<repo> or system://item/<repo>/<id>`,
    { uri },
  )
}

/** The running release's version, as `system --version` reads it: `packages/cli/package.json` of the tree this file is in (a checkout or `releases/<commit>`). */
const releaseVersion = (): string => {
  const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
  return (JSON.parse(readFileSync(join(repo, 'packages', 'cli', 'package.json'), 'utf8')) as { version: string }).version
}

/** What `createMcpServer` returns: the SDK server, and the close of its Host connection. */
export interface McpSession {
  server: Server
  /** The connection ended: close the Host connection. */
  close(): Promise<void>
  /** The Tasks adapter (ADR-0037): the answer to a request it serves, or undefined for a request the SDK's server serves. */
  tasks(message: Request): Promise<Answer | undefined>
}

/** A JSON-RPC request as the adapter reads it. */
interface Request {
  id: string | number
  method: string
  params?: any
}
/** What the adapter answers: a result or an error. */
type Answer = { result: Record<string, unknown> } | { error: { code: number; message: string } }

/** The MCP Tasks extension of 2026-07-28, in `capabilities.extensions` and in a request's `clientCapabilities`. */
const TASKS = 'io.modelcontextprotocol/tasks'
const CLIENT_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities'
/** Whether a request offers the Tasks extension. */
const offersTasks = (message: Request): boolean => {
  const capabilities = message.params?._meta?.[CLIENT_CAPABILITIES] as { extensions?: Record<string, unknown> } | undefined
  return !!capabilities?.extensions && typeof capabilities.extensions === 'object' && TASKS in capabilities.extensions
}

/** The MCP server of one connection: a client of the Host opened on its first call (`open`, as `home`'s caller). */
export function createMcpServer(
  home: string,
  open: (who: Caller, onCode: (code: Code) => void, operator?: boolean) => Promise<Client>,
  /** Tells the listens an exec handed to this process that the tools changed: the SDK's router knows none of them (default: nothing handed). */
  announceHanded: () => void = () => {},
): McpSession {
  const who: Caller = { type: 'agent', operatorId: operatorId() }

  const server = new Server(
    { name: 'system', version: releaseVersion() },
    { capabilities: { tools: { listChanged: true }, resources: {}, extensions: { [TASKS]: {} } }, instructions: INSTRUCTIONS },
  )
  /** A notification the client never got: this server has no Context, so the line goes to stderr. */
  const noticeFailed = (what: string) => (error: unknown) => {
    process.stderr.write(`system: mcp: ${what} not sent: ${error instanceof Error ? error.message : String(error)}\n`)
  }
  /** The tool list changed: the SDK tells the listens it received, `announceHanded` the ones an exec handed over. */
  const toolsChanged = () => {
    void server.sendToolListChanged().catch(noticeFailed('tool list change'))
    announceHanded()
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
    toolsChanged()
  }
  const connectHost = async (): Promise<Client> => {
    const client = await open(who, newCode)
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
  /**
   * What `system mcp` may offer this client: its name and the profile's switches, or why nothing: the client unnamed or not in the profile's
   * list, the policy unreadable.
   */
  const allowed = async (meta: unknown): Promise<{ name: string; version: string; on: Record<Kind, boolean> } | { why: string; down?: true }> => {
    const asked = (meta as Record<string, { name?: unknown; version?: unknown } | undefined> | undefined)?.[CLIENT_INFO]
    const held = server.getClientVersion()
    const named = typeof asked?.name === 'string' ? { name: asked.name, version: typeof asked.version === 'string' ? asked.version : '' } : held
    if (!named?.name) return { why: 'the client did not name itself (clientInfo)' }
    let policy: { heldWork?: boolean; verifyAgain?: boolean; releaseApprove?: boolean; accounts?: boolean; clients?: string[] }
    try {
      policy = (await forwarded('approval.policy', {})) as typeof policy
    } catch (error) {
      return { why: `the profile's approval policy cannot be read (${(error as Error).message})`, down: true }
    }
    if (!policy.clients?.includes(named.name)) return { why: `the client ${named.name} is not in the profile's approval.clients` }
    return {
      name: named.name,
      version: named.version || 'unknown',
      on: {
        heldWork: policy.heldWork === true,
        verifyAgain: policy.verifyAgain === true,
        releaseApprove: policy.releaseApprove === true,
        accounts: policy.accounts !== false,
      },
    }
  }
  /** A connection on the Operator socket as a human caller with channel `mcp`, or why there is none. */
  const asHuman = async (who: { name: string; version: string }): Promise<{ client: Client } | { why: string; down?: true }> => {
    try {
      return {
        client: await open(
          { type: 'human', operatorId: operatorId(), channel: { type: 'mcp', client: { name: who.name, version: who.version } } },
          () => {},
          true,
        ),
      }
    } catch {
      return { why: 'the Operator socket does not answer', down: true }
    }
  }
  /** The connection an approval tool of `kind` goes over, or why it is not offered. */
  const approver = async (meta: unknown, kind: Kind): Promise<{ client: Client } | { why: string }> => {
    const who = await allowed(meta)
    if ('why' in who) return who
    if (!who.on[kind]) return { why: `${APPROVALS[kind].label} through MCP is switched off in the profile (approval.${kind})` }
    return asHuman(who)
  }
  /** The tools of one list, and whether it is short only because the Host or the Operator socket did not answer (not by policy). */
  const listing = async (meta: unknown): Promise<{ tools: unknown[]; short: boolean }> => {
    const who = await allowed(meta)
    if ('why' in who) return { tools: current, short: who.down === true }
    const kinds = KINDS.filter((kind) => who.on[kind])
    if (kinds.length === 0) return { tools: current, short: false }
    // The Operator socket must answer for any of them to be listed.
    const probe = await asHuman(who)
    if (!('client' in probe)) return { tools: current, short: true }
    probe.client.close()
    return { tools: [...current, ...kinds.flatMap((kind) => APPROVALS[kind].tools)], short: false }
  }
  let ended = false
  let checking = false
  /** A list that left approval tools out for want of an answer is checked again while the connection lasts; once it is complete, the client is told. */
  const checkAgain = async (meta: unknown) => {
    if (checking) return
    checking = true
    try {
      while (!ended) {
        await new Promise((resolve) => setTimeout(resolve, CLOCKS.approvalListPollMs).unref())
        if (ended) return
        const again = await listing(meta).catch(() => undefined)
        if (!again) continue
        if (again.short) continue
        // A refusal by policy sends nothing; a complete list is announced.
        if (again.tools.length > current.length) toolsChanged()
        return
      }
    } finally {
      checking = false
    }
  }
  server.onclose = () => {
    ended = true
  }
  server.setRequestHandler('tools/list', async (_request, ctx) => {
    const meta = ctx.mcpReq.envelope
    const { tools, short } = await listing(meta)
    if (short) void checkAgain(meta)
    return { tools: tools as never }
  })
  /** `work.verifyAgain`, `release.approve`, `workers.recheck` and `workers.loginRemote`: one call on the Operator socket, its result as the Host gave it. */
  const forwardApproval = async (name: string, args: Record<string, unknown>, meta: unknown) => {
    const kind = FORWARDED[name]!
    const offered = await approver(meta, kind)
    if (!('client' in offered)) throw new Error(`unknown tool ${name}: not offered here, ${offered.why}`)
    try {
      // The two account rows take no `commandId`: a recheck or a sign-in is not repeated by a receipt.
      return await offered.client.call(name, kind === 'accounts' ? args : { ...args, commandId: `mcp-${randomUUID()}` })
    } catch (error) {
      throw new Error(error instanceof RpcError ? error.message : (failed(error) as Error).message)
    } finally {
      offered.client.close()
    }
  }
  /** `approval.decide`: each Work of the call is decided on the Operator socket, in order; a refusal names the Work and those decided before it. */
  const decide = async (args: Record<string, unknown>, meta: unknown) => {
    const offered = await approver(meta, 'heldWork')
    if (!('client' in offered)) throw new Error(`unknown tool ${DECIDE}: not offered here, ${offered.why}`)
    const { workIds, decision, reason } = args as { workIds?: unknown; decision?: unknown; reason?: unknown }
    try {
      if (!Array.isArray(workIds) || workIds.length === 0 || !workIds.every((id) => typeof id === 'string' && id))
        throw new Error(`${DECIDE}: workIds must be a list of Work IDs`)
      if (decision !== 'approved' && decision !== 'denied') throw new Error(`${DECIDE}: decision must be approved or denied`)
      if (typeof reason !== 'string' || !reason) throw new Error(`${DECIDE}: a reason is required`)
      const decided: { workId: string; status?: string }[] = []
      for (const workId of workIds as string[]) {
        try {
          const record = (await offered.client.call(DECIDE, { workId, decision, reason, commandId: `mcp-${randomUUID()}` })) as {
            state?: { status?: string }
          } | null
          decided.push({ workId, ...(record?.state?.status ? { status: record.state.status } : {}) })
        } catch (error) {
          const done = decided.length ? `; decided before it: ${decided.map((d) => d.workId).join(', ')}` : ''
          throw new Error(`${workId}: ${error instanceof RpcError ? error.message : (failed(error) as Error).message}${done}`)
        }
      }
      return { decided }
    } finally {
      offered.client.close()
    }
  }
  /** A closed connection; by name too, because a client of newer code (see `openCurrent`) throws that code's own NotRunning class. */
  const lost = (error: unknown) => error instanceof NotRunning || (error instanceof Error && error.constructor.name === 'NotRunning')
  /**
   * Run a Host call for a request: a failure is the request's error. A connection that was open and is found closed
   * (the Host restarted, e.g. a `system update`) is opened again, with the version handshake, and the call is sent
   * once more, but only when its repeat is idempotent: a read, or a write with a `commandId` (made before the first send; the Host answers a
   * repeat from its receipt). Any other write may have been done before the connection closed, so it reports the
   * error and the next call reconnects.
   */
  const forwarded = async (method: string, given: object, cancelled?: AbortSignal): Promise<unknown> => {
    // A write that takes a `commandId` gets one here, before the first send, so that the repeat reuses it.
    const row = rows.get(method)
    // A cancel ends only what reads or waits; a write already sent is not undone or repeated, the Host finishes it (its response is not sent).
    const signal = row?.read || method === LOGIN_WAIT ? cancelled : undefined
    if (method === LOGIN_WAIT && signal) {
      // The wait ends as `system workers login --remote` ends it on Ctrl-C: a call of its own, on its own connection.
      signal.addEventListener(
        'abort',
        () => {
          void open(who, () => {})
            .then(async (own) => {
              try {
                await own.call(LOGIN_WAIT, { ...(given as { ref: string }), cancel: true })
              } finally {
                own.close()
              }
            })
            .catch(() => {})
        },
        { once: true },
      )
    }
    const params = withCommandId(row, given, 'mcp-')
    const again = repeatable(row, params)
    let client: Client
    try {
      client = await link()
    } catch (error) {
      throw failed(error)
    }
    try {
      return await client.call(method, params, undefined, signal)
    } catch (error) {
      if (signal?.aborted) throw error
      if (!lost(error) || !again) throw failed(error)
      session = undefined
    }
    try {
      return await (await link()).call(method, params, undefined, signal)
    } catch (error) {
      if (signal?.aborted) throw error
      throw failed(error)
    }
  }
  /** The result of a tool call, as `tools/call` answers it: an error is the result's `isError`, never a protocol error. */
  const callTool = async (name: string, given: Record<string, unknown>, meta: unknown, cancelled?: AbortSignal) => {
    try {
      if (name === DECIDE) {
        const result = await decide(given, meta)
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], structuredContent: result }
      }
      if (Object.hasOwn(FORWARDED, name)) {
        const result = await forwardApproval(name, given, meta)
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], structuredContent: (result ?? {}) as Record<string, unknown> }
      }
      if (!current.some((tool) => tool.name === name)) throw new Error(`unknown tool ${name}`)
      let args = withWorkflowFile(name, given)
      if (name === 'artifact.cat' && args.maxBytes === undefined) args = { ...args, maxBytes: CAT_PART }
      return shownResult(name, await forwarded(name, args, cancelled))
    } catch (error) {
      return { isError: true, content: [{ type: 'text' as const, text: (error as Error).message }] }
    }
  }
  /** A Host result as the tool result `system mcp` gives: bounded text, and `structuredContent` when the row declares a result. */
  const shownResult = (name: string, result: unknown) => {
    const shown = name === 'work.show' ? boundShow(result) : result
    const method = methods.get(name)
    return {
      content: [{ type: 'text' as const, text: boundText(JSON.stringify(shown) ?? 'null', name) }],
      ...(method?.result ? { structuredContent: structuredOf(method, shown) } : {}),
    }
  }
  server.setRequestHandler('tools/call', ({ params }, ctx) => callTool(params.name, params.arguments ?? {}, ctx.mcpReq.envelope, ctx.mcpReq.signal))
  /**
   * The Tasks adapter (ADR-0037). The SDK's server (@modelcontextprotocol/server 2.5.0) has no runtime for the 2026-07-28 Tasks extension, so
   * `work.submit` offered Tasks and `tasks/*` are answered here, before it. Nothing is kept: a task is the Work, and its ID is the Work ID.
   * Delete this adapter when typescript-sdk issue #2189 ships a server runtime for the extension.
   */
  const tasks = async (message: Request): Promise<Answer | undefined> => {
    const refuse = (code: number, text: string): Answer => ({ error: { code, message: text } })
    if (message.method === 'tools/call') {
      if (message.params?.name !== 'work.submit' || !offersTasks(message)) return undefined
      const result = await callTool('work.submit', message.params.arguments ?? {}, message.params._meta)
      const id = (result.structuredContent as { id?: unknown } | undefined)?.id
      // A refused or failed admission is today's answer; the Work is admitted before a task is named.
      if ('isError' in result || typeof id !== 'string') return { result }
      const now = new Date().toISOString()
      const record = result.structuredContent as { state?: { status?: string } }
      return { result: { resultType: 'task', ...taskOf(id, record, now, now) } }
    }
    if (!message.method.startsWith('tasks/')) return undefined
    if (!offersTasks(message)) return refuse(-32021, `${message.method}: the client did not offer the ${TASKS} extension on this request`)
    if (message.method !== 'tasks/get' && message.method !== 'tasks/cancel') return undefined
    const taskId = message.params?.taskId
    if (typeof taskId !== 'string' || !taskId) return refuse(-32602, `${message.method}: taskId must be a Work ID`)
    if (message.method === 'tasks/cancel') {
      try {
        const status = ((await forwarded('work.show', { workId: taskId })) as { state?: { status?: string } }).state?.status
        // A Work already ended is left as it is; the next tasks/get reports its real end.
        if (status === 'running' || status === 'held') await forwarded('work.cancel', { workId: taskId, reason: 'cancelled through MCP tasks/cancel' })
      } catch (error) {
        if (error instanceof RpcError) return refuse(-32602, `no task ${taskId}: ${error.message}`)
        return refuse(-32603, (error as Error).message)
      }
      return { result: { resultType: 'complete' } }
    }
    let record: unknown
    try {
      record = await forwarded('work.show', { workId: taskId })
    } catch (error) {
      // The Host answered and refused (it knows no such Work): the ID names no task. Anything else is a Host that does not answer.
      if (error instanceof RpcError) return refuse(-32602, `no task ${taskId}: ${error.message}`)
      const now = new Date().toISOString()
      return {
        result: {
          resultType: 'complete',
          taskId,
          status: 'failed',
          createdAt: now,
          lastUpdatedAt: now,
          ttlMs: null,
          error: { code: -32603, message: (error as Error).message },
        },
      }
    }
    const events = (record as { events?: { at?: string }[] }).events ?? []
    const state = (record as { state?: { status?: string } }).state?.status
    const task = taskOf(taskId, record as never, events[0]?.at ?? new Date().toISOString(), events.at(-1)?.at ?? new Date().toISOString())
    return {
      result: {
        resultType: 'complete',
        ...task,
        ...(task.status === 'completed' ? { result: { ...shownResult('work.show', record), ...(state === 'succeeded' ? {} : { isError: true }) } } : {}),
      },
    }
  }
  server.setRequestHandler('resources/list', async () => ({
    resources: ((await forwarded('work.list', {})) as { id: string; status: string }[]).map((work) => ({
      uri: `system://work/${work.id}`,
      name: work.id,
      description: `Work ${work.id}: ${work.status}`,
      mimeType: 'application/json',
    })),
  }))
  /** The data of a resource: a Work's record, the `items.query` of a repository, or one Item of it. */
  const readResource = async (resource: Resource, cancelled?: AbortSignal): Promise<{ data: unknown; tool: string }> => {
    if (resource.kind === 'work') return { data: boundShow(await forwarded('work.show', { workId: resource.workId }, cancelled)), tool: 'work.show' }
    const query = (await forwarded('items.query', { repository: resource.repository }, cancelled)) as { items: { id: string }[] }
    if (resource.kind === 'items') return { data: query, tool: 'items.query' }
    const item = query.items.find((i) => i.id === resource.item)
    if (!item)
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, `resource not found: no Item ${resource.item} in ${resource.repository}`, {
        uri: `system://item/${resource.repository}/${resource.item}`,
      })
    return { data: { repository: resource.repository, item }, tool: 'items.query' }
  }
  server.setRequestHandler('resources/read', async ({ params }, ctx) => {
    const { data, tool } = await readResource(resourceOf(params.uri), ctx.mcpReq.signal)
    return { contents: [{ uri: params.uri, mimeType: 'application/json', text: boundText(JSON.stringify(data), tool) }] }
  })
  server.setRequestHandler('resources/templates/list', () => ({
    resourceTemplates: [
      { uriTemplate: 'system://work/{id}', name: 'work', description: 'A Work: its record (`work.show`).', mimeType: 'application/json' },
      {
        uriTemplate: 'system://items/{repository}',
        name: 'items',
        description: 'The Items of a repository with their state and Works, and the totals (`items.query`).',
        mimeType: 'application/json',
      },
      {
        uriTemplate: 'system://item/{repository}/{id}',
        name: 'item',
        description: 'One Item of a repository, with its state and Works.',
        mimeType: 'application/json',
      },
    ],
  }))
  return {
    server,
    async close() {
      ended = true
      if (session) (await session.catch(() => undefined))?.close()
    },
    tasks,
  }
}

/** A Work's status as the fields of a task (ADR-0037 decision 2): a running or held Work is `working`; a succeeded or failed Work is `completed`, a failed one with `isError` on its result; a cancelled Work is `cancelled`, with its reason as the `statusMessage` (changed 2026-12-10, Item mcptask-3). */
function taskOf(taskId: string, record: { state?: { status?: string; awaiting?: string; reason?: string } }, createdAt: string, lastUpdatedAt: string) {
  const status = record.state?.status
  const ended = status !== undefined && status !== 'running' && status !== 'held'
  return {
    taskId,
    status: status === 'cancelled' ? ('cancelled' as const) : ended ? ('completed' as const) : ('working' as const),
    ...(status === 'held' ? { statusMessage: `held, awaiting ${record.state?.awaiting ?? 'a decision'}` } : {}),
    ...(status === 'cancelled' && record.state?.reason ? { statusMessage: record.state.reason } : {}),
    createdAt,
    lastUpdatedAt,
    ttlMs: null,
    pollIntervalMs: CLOCKS.taskPollMs,
  }
}

const isRequest = (message: JSONRPCMessage): message is JSONRPCMessage & { id: string | number; method: string; params?: any } =>
  'method' in message && 'id' in message

const PROTOCOL_VERSION = 'io.modelcontextprotocol/protocolVersion'

/** The answer to a request that names no protocol version (-32602) or a 2025 `initialize`: the session predates MCP 2026-07-28 and reconnects. */
const RECONNECT =
  'This session opened before `system mcp` moved to MCP 2026-07-28, or speaks an older MCP: it names no protocol version. Reconnect the server (`/mcp` in Claude Code).'

/** The answer to a `subscriptions/listen` that names resources. */
const NO_RESOURCE_SUBSCRIPTIONS =
  '`system mcp` serves no resource subscriptions: read the resource (`resources/read`), or run `system work wait <id>` as a background command. A listen may name only `toolsListChanged`.'

/** An open `subscriptions/listen`: its request id (the `subscriptionId` of what it hears) and what it asked for. */
interface Listen {
  id: string | number
  filter: SubscriptionFilter
}

const SUBSCRIPTION_ID = 'io.modelcontextprotocol/subscriptionId'
/** The listens an exec hands to the next process: a JSON array of `Listen`. */
const LISTENS_ENV = 'SYSTEM_MCP_LISTENS'

/** How a server follows the install's `current` link (ADR-0035): where it is, how often an idle server looks at it. */
export interface Follow {
  /** The install's `current` link (or a checkout, which never moves). */
  install: string
  /** How often an idle server looks at the link, in ms; default 30 s. */
  pollMs?: number
}

/**
 * A stdio transport over the process's own stdin and stdout. It reads the lines itself (the SDK's stdio transport keeps its buffer private,
 * and a server may exec only when none is held), answers before the SDK entry sees them what `system mcp` does not serve (a request naming
 * no protocol version: -32602, reconnect; a `subscriptions/listen` naming `resourceSubscriptions`: -32602), and, when the `current` link
 * points to another release, replaces the process with that release's `system mcp` (ADR-0035).
 */
function stdioTransport(
  onClosed: () => void,
  follow: Follow | undefined,
  tasks: (message: Request) => Promise<Answer | undefined>,
): Transport & { announceHanded(): void } {
  const { stdin, stdout } = process
  const wrapper: Transport & { announceHanded(): void } = {
    start: async () => {
      stdin.on('data', onData)
      stdin.on('error', (error) => wrapper.onerror?.(error))
      stdin.on('end', close)
      stdin.on('close', close)
      stdout.on('error', (error) => {
        if (closed) return
        wrapper.onerror?.(error)
        close()
      })
      wrapper.announceHanded()
      if (follow) setInterval(attempt, follow.pollMs ?? 30_000).unref()
    },
    send: (message) => {
      if (closed) return Promise.reject(new Error('stdio transport is closed'))
      return new Promise<void>((resolve, reject) => {
        const settle = (error?: Error | null) => (error ? reject(error) : resolve())
        stdout.write(`${JSON.stringify(message)}\n`, settle)
        if (!('method' in message) && 'id' in message && message.id !== undefined) {
          open.delete(keyOf(message.id))
          listens.delete(keyOf(message.id))
          attempt()
        }
      })
    },
    close: async () => close(),
    /**
     * Tell each listen a replaced process had open, still open and asking for it, that the tools may have changed. The SDK's router knows
     * only the listens it read itself, so `sendToolListChanged` writes nothing for these; this writes through the wrapper (README).
     */
    announceHanded: () => {
      for (const listen of handed)
        if (listens.has(keyOf(listen.id)) && listen.filter.toolsListChanged === true)
          void wrapper.send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed', params: { _meta: { [SUBSCRIPTION_ID]: listen.id } } }).catch(() => {})
    },
  }
  const keyOf = (id: unknown) => `${typeof id}:${String(id)}`
  const parseListens = (): Listen[] => {
    const text = process.env[LISTENS_ENV]
    delete process.env[LISTENS_ENV]
    try {
      const value = text ? (JSON.parse(text) as unknown) : []
      return Array.isArray(value) ? value.filter((l): l is Listen => !!l && typeof l === 'object' && 'id' in l && !!l.filter) : []
    } catch {
      return []
    }
  }
  const handed = parseListens()
  /** The requests received and not answered, and the open listens (a listen is a request that stays open). */
  const open = new Set<string>()
  const listens = new Map<string, Listen>(handed.map((listen) => [keyOf(listen.id), listen]))
  /** The bytes of a line not yet ended. */
  let partial: Buffer = Buffer.alloc(0)
  /** The lines the entry has not finished with. */
  let unprocessed = 0
  let queue: Promise<void> = Promise.resolve()
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    stdin.off('data', onData)
    onClosed()
    wrapper.onclose?.()
  }

  const deliver = async (message: JSONRPCMessage): Promise<void> => {
    if (isRequest(message)) {
      if (message.params?._meta?.[PROTOCOL_VERSION] === undefined) {
        // basic/index `_meta`: a request missing a required field MUST get -32602 (an unsupported version is -32022, served by the SDK).
        // A 2025 `initialize` is a version no server of this era supports: -32022 with what is supported.
        const error =
          message.method === 'initialize' ? { code: -32022, message: RECONNECT, data: { supported: ['2026-07-28'] } } : { code: -32602, message: RECONNECT }
        await wrapper.send({ jsonrpc: '2.0', id: message.id, error })
        return
      }
      if (message.method === 'subscriptions/listen' && (message.params?.notifications as SubscriptionFilter | undefined)?.resourceSubscriptions !== undefined) {
        await wrapper.send({ jsonrpc: '2.0', id: message.id, error: { code: -32602, message: NO_RESOURCE_SUBSCRIPTIONS } })
        return
      }
    }
    if (isRequest(message) && (message.method === 'tools/call' || message.method.startsWith('tasks/'))) {
      const answer = await tasks(message).catch((error): Answer => ({ error: { code: -32603, message: (error as Error).message } }))
      if (answer) {
        await wrapper.send({ jsonrpc: '2.0', id: message.id, ...answer } as JSONRPCMessage)
        return
      }
    }
    wrapper.onmessage?.(message)
  }
  const receive = (line: string) => {
    let message: JSONRPCMessage
    try {
      message = JSON.parse(line) as JSONRPCMessage
      if (!message || typeof message !== 'object' || (message as { jsonrpc?: unknown }).jsonrpc !== '2.0') throw new Error('not a JSON-RPC message')
    } catch (error) {
      wrapper.onerror?.(error as Error)
      return
    }
    if (isRequest(message)) {
      if (message.method === 'subscriptions/listen') listens.set(keyOf(message.id), { id: message.id, filter: message.params?.notifications ?? {} })
      else open.add(keyOf(message.id))
    } else if ('method' in message && message.method === 'notifications/cancelled') {
      const id = (message.params as { requestId?: unknown } | undefined)?.requestId
      open.delete(keyOf(id))
      listens.delete(keyOf(id))
    }
    unprocessed++
    // In order, so that the answers keep the order of the requests.
    queue = queue
      .then(() => deliver(message))
      .catch((error) => wrapper.onerror?.(error))
      .finally(() => {
        unprocessed--
        attempt()
      })
  }
  function onData(chunk: Buffer | string): void {
    let buffer = Buffer.concat([partial, typeof chunk === 'string' ? Buffer.from(chunk) : chunk])
    for (let at = buffer.indexOf(10); at !== -1; at = buffer.indexOf(10)) {
      const line = buffer.subarray(0, at).toString('utf8').replace(/\r$/, '')
      buffer = buffer.subarray(at + 1)
      if (line.trim()) receive(line)
    }
    partial = Buffer.from(buffer)
    attempt()
  }

  // Following the link: the release this process runs, and the releases it will not try again.
  const real = (): string | undefined => {
    try {
      return follow ? realpathSync(follow.install) : undefined
    } catch {
      return undefined
    }
  }
  const started = real()
  const refused = new Set<string>()
  const refuse = (release: string, why: string) => {
    refused.add(release)
    process.stderr.write(`system: mcp: ${why}\n`)
  }
  let flushing = false
  /**
   * When `current` points to another release: wait until no request is open but listens, pause stdin, and when nothing is held in either
   * direction exec into that release's `system mcp` at once, the open listens in the environment. Otherwise stdin flows again and the next
   * answer, chunk or turn tries again. The process never execs with stdout bytes queued: that drops them.
   */
  function attempt(): void {
    const now = real()
    if (closed || now === undefined || now === started || refused.has(now) || open.size > 0 || unprocessed > 0) return
    let entry: string
    try {
      entry = releaseEntry(now, existsSync)
    } catch (error) {
      refuse(now, (error as Error).message)
      return
    }
    stdin.pause()
    if (partial.length > 0 || stdin.readableLength > 0 || stdout.writableLength > 0) {
      stdin.resume()
      // A partial line is completed by the next chunk, which tries again; queued output tells when it is written.
      if (stdout.writableLength > 0 && !flushing) {
        flushing = true
        stdout.write('', () => {
          flushing = false
          attempt()
        })
      }
      return
    }
    try {
      const env = { ...process.env, [LISTENS_ENV]: JSON.stringify([...listens.values()]) }
      ;(process as unknown as { execve(file: string, args: string[], env: NodeJS.ProcessEnv): never }).execve(
        process.execPath,
        [process.execPath, entry, 'mcp'],
        env,
      )
    } catch (error) {
      stdin.resume()
      refuse(now, `cannot replace itself with ${now}: ${(error as Error).message}`)
    }
  }
  return wrapper
}

/** Serve MCP 2026-07-28 on stdio until the client closes it; resolves the exit code. `follow` is the install to replace itself from. */
export async function runMcp(
  args: string[],
  home: string,
  open: (who: Caller, onCode: (code: Code) => void, operator?: boolean) => Promise<Client>,
  follow?: Follow,
): Promise<number> {
  try {
    parseArgs({ args, options: {}, allowPositionals: false })
  } catch (error) {
    process.stderr.write(`system: mcp: ${(error as Error).message}\nusage: system mcp\n`)
    return 2
  }
  const sessions: McpSession[] = []
  let ended!: () => void
  const closed = new Promise<void>((resolve) => {
    ended = resolve
  })
  /** The Tasks adapter answers through the newest session (one per connection); with none yet, a session of its own, closed with the others. */
  const tasks = (message: Request) => {
    let session = sessions.at(-1)
    if (!session) sessions.push((session = createMcpServer(home, open, () => transport.announceHanded())))
    return session.tasks(message)
  }
  const transport = stdioTransport(ended, follow, tasks)
  serveStdio(
    () => {
      const session = createMcpServer(home, open, () => transport.announceHanded())
      sessions.push(session)
      return session.server
    },
    {
      legacy: 'reject',
      transport,
      onerror: (error) => process.stderr.write(`system: mcp: ${error.message}\n`),
    },
  )
  await closed
  await Promise.all(sessions.map((session) => session.close()))
  return 0
}
