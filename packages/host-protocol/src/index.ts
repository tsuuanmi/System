/**
 * The Host's transport (PROP-0004 C5, C17): JSON-RPC 2.0 over a Unix socket,
 * one JSON object per line as MCP's stdio transport frames it. The methods
 * are a table, `method -> { handler, authority }`; the Work operations are rows
 * added to it.
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createConnection, createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Caller, Host, WorkChange } from '@system/work'
import { CLOCKS, AnchorError, ItemFinishedError, callerSchema, describeIssues, z } from '@system/work/contract'

export type { WorkTrace } from './trace.ts'

/** The package version, shown by `host.hello`; it does not tell two builds apart. */
export const PACKAGE_VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

/** Packages whose files are not what the Host runs: the shared test stand-ins and smoke tests. */
const NOT_RUN = new Set(['test'])

/** The built `lib` of every workspace package under `root` (`packages/*` with a `package.json`), read at call time so a new package needs no edit here. */
const libsOf = (root: string): Record<string, string> => {
  let names: string[] = []
  try {
    names = readdirSync(join(root, 'packages'), { withFileTypes: true })
      .filter((e) => e.isDirectory() && !NOT_RUN.has(e.name) && existsSync(join(root, 'packages', e.name, 'package.json')))
      .map((e) => e.name)
  } catch {
    /* no packages */
  }
  return Object.fromEntries(names.map((name) => [name, join(root, 'packages', name, 'lib')]))
}

const jsFiles = (dir: string, at = ''): string[] =>
  readdirSync(join(dir, at), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? jsFiles(dir, join(at, e.name)) : e.name.endsWith('.js') ? [join(at, e.name)] : [],
  )

/** The unbuilt scripts of a package (every `.mjs` under its `bin`): run as they are, such as install's service.mjs through the pending install check. */
const mjsFiles = (dir: string, at = ''): string[] =>
  readdirSync(join(dir, at), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? mjsFiles(dir, join(at, e.name)) : e.name.endsWith('.mjs') ? [join(at, e.name)] : [],
  )

/** Files besides the built code that change what the Host does: the bundle's Cordis patch, `pnpm-lock.yaml` (dependency versions and patch hashes), the Workflows read at run time and the packages' unbuilt scripts. */
const behaviourFilesOf = (root: string): string[] => {
  let workflows: string[] = []
  try {
    workflows = readdirSync(join(root, 'packages', 'workflows'))
      .filter((f) => f.endsWith('.yaml'))
      .sort()
      .map((f) => join(root, 'packages', 'workflows', f))
  } catch {
    /* none */
  }
  const scripts = Object.keys(libsOf(root))
    .sort()
    .flatMap((name) => {
      const bin = join(root, 'packages', name, 'bin')
      try {
        return mjsFiles(bin)
          .sort()
          .map((file) => join(bin, file))
      } catch {
        return []
      }
    })
  return [join(root, 'packages', 'bundle', 'cordis.patch.yml'), join(root, 'pnpm-lock.yaml'), ...workflows, ...scripts]
}

/** The checkout this module sits in. */
const CHECKOUT = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '')

/** The shipped UI maps and their schema: data, but part of what the runtime-web row runs, so changing one is an upgrade (WW6f). */
const uiOf = (root: string): string => join(root, 'packages', 'runtime-web', 'ui')

/**
 * What identifies the code: a short sha256 over the built `.js` files of the
 * System packages, in a stable order, and the `extra` files that change
 * behaviour (the bundle's Cordis patch, `pnpm-lock.yaml`, the Workflows and
 * the unbuilt `bin` scripts), and the UI maps in `ui` (`*.yaml`, `*.json`). A directory that is not built counts as
 * empty. The Host and each client compute it from their own files, so a
 * Host still running old code refuses a client built from new code.
 */
export function codeVersion(
  libs: Record<string, string> = libsOf(CHECKOUT),
  extra: string[] = behaviourFilesOf(CHECKOUT),
  ui: string = uiOf(CHECKOUT),
): string {
  const hash = createHash('sha256')
  for (const name of Object.keys(libs).sort()) {
    let files: string[] = []
    try {
      files = jsFiles(libs[name]!).sort()
    } catch {
      /* not built */
    }
    for (const file of files)
      hash
        .update(`${name}/${file}\0`)
        .update(readFileSync(join(libs[name]!, file)))
        .update('\0')
  }
  for (const file of extra) {
    let bytes: Buffer | undefined
    try {
      bytes = readFileSync(file)
    } catch {
      /* not shipped here */
    }
    if (bytes)
      hash
        .update(`${file.split('/').at(-1)}\0`)
        .update(bytes)
        .update('\0')
  }
  let maps: string[] = []
  try {
    maps = readdirSync(ui)
      .filter((f) => f.endsWith('.yaml') || f.endsWith('.json'))
      .sort()
  } catch {
    /* no maps */
  }
  for (const file of maps)
    hash
      .update(`ui/${file}\0`)
      .update(readFileSync(join(ui, file)))
      .update('\0')
  return hash.digest('hex').slice(0, 12)
}

export const VERSION: string = codeVersion()

/** The code a Host watches for an upgrade: `SYSTEM_CODE` (an install's `current` link, set by `system`), else this checkout. */
export const codeRoot = (env: Record<string, string | undefined> = process.env): string => env.SYSTEM_CODE ?? CHECKOUT

/** The code version of the code under `root`, read through it at each call, so a switched link reads the other code. */
export const codeVersionAt = (root: string): string => codeVersion(libsOf(root), behaviourFilesOf(root), uiOf(root))

/** The largest line, in bytes, either side accepts. */
export const MAX_FRAME = 1024 * 1024
/** Whether base64 text leaves room in a frame for the rest of its message. */
export const fitsFrame = (base64: string): boolean => base64.length <= MAX_FRAME - 1024
/**
 * How long a call may go without any sign of life from the Host, in milliseconds. It is a backstop for a Host that is gone or too busy to answer, not
 * a limit on a call's duration: while a call is pending the client sends `host.alive` and any reply to it counts, so a call on an open connection
 * whose Host answers pings is never cut. `ConnectOptions.timeout` (the `SYSTEM_CALL_TIMEOUT_MS` of the CLI) replaces it.
 */
const CALL_TIMEOUT = CLOCKS.callStallMs
/** The method a client sends while a call is pending; the Host answers it before `host.hello` and whatever its table holds. */
const PING_METHOD = 'host.alive'

/** The line is not JSON; the connection stays open. */
const PARSE_ERROR = -32700
/** Not a JSON-RPC 2.0 request, or a line over `MAX_FRAME` (the connection is closed). */
const INVALID_REQUEST = -32600
const METHOD_NOT_FOUND = -32601
/** A malformed hello, or params that do not fit the row's schema. */
const INVALID_PARAMS = -32602
/** The handler failed. */
const INTERNAL_ERROR = -32603
/** Refused by the Host: no hello yet, or a version mismatch. */
export const REFUSED = -32000
/** An operation the caller lacks Authority for (e.g. an `operator` operation called by an agent). */
export const NOT_ALLOWED = -32001
/** A hello from the code on disk, refused because this Host is upgrading to it: retry in a moment. */
export const UPGRADING = -32002
/** `task.new` refused an Item line that breaks the Anchor rule (ADR-0029): a Pass skips the Item, it does not count it failed. */
export const ANCHORS_REQUIRED = -32003
/** `task.new` refused an Item ID that a merged Work already finished: a Pass skips the Item, it does not count it failed. */
export const ITEM_FINISHED = -32004

export class RpcError extends Error {
  readonly code: number
  /** Structured fields of the refusal (e.g. `problems` of ANCHORS_REQUIRED, `work` of ITEM_FINISHED); a caller reads these, never the message. */
  readonly data?: unknown
  constructor(code: number, message: string, data?: unknown) {
    super(message)
    this.code = code
    this.data = data
  }
}

/** Nothing listens at the socket: the Host is not running. */
export class NotRunning extends Error {}

/** A call got no answer in time. A client may repeat a call that carries a `commandId`. */
export class NotAnswering extends Error {}

/** Who may call an operation (GLOSSARY, Authority): `operator` (a human at a terminal, never over MCP), `caller` (an operator or caller session, exposed over MCP), or `worker` (no Host operation today). */
export const AUTHORITIES = ['operator', 'caller', 'worker'] as const
export type Authority = (typeof AUTHORITIES)[number]

export interface Method {
  /** One line for the API reference: what it does and returns. */
  summary?: string
  /** The shape of `params`; a call that does not fit is refused with -32602 (by `row`), and the handler gets the parsed value. */
  params?: z.ZodType
  /** The shape of the reply (ADR-0033 decision 5); required for a `caller` row, whose MCP tool declares it as `outputSchema`. */
  result?: z.ZodType
  /** Takes the params as received: `row` checks them against `params` before its own handler sees them. */
  handler: (host: Host, params: unknown, caller: Caller) => unknown | Promise<unknown>
  /** Who may call this operation (GLOSSARY, Authority); required for every row of the table. */
  authority: Authority
  /** It only reads: while the Host upgrades, a read-only connection of any code version may call it. */
  read?: boolean
  /** A write that destroys or overwrites what it touches (MCP `destructiveHint`); meaningless for a read. */
  destructive?: boolean
  /** A write that is safe to repeat with the same arguments (MCP `idempotentHint`). A write is not by its `commandId` through MCP: the server makes a fresh one per call. */
  idempotent?: boolean
  /** The tool's title where the one derived from the operation name is not right. */
  title?: string
}
export type Methods = Record<string, Method>

/** What a row's own handler gets: the output of its `params` schema (`unknown` for a row without one). */
type ParamsOf<P> = P extends z.ZodType ? z.output<P> : unknown

/**
 * A row of the table: its `handler` is written against the parsed `params`; the row it returns takes `unknown` and checks the params
 * against the row's own schema first, refusing a call that does not fit with -32602.
 */
export function row<P extends z.ZodType | undefined = undefined, R = unknown>(
  spec: Omit<Method, 'params' | 'handler'> & { params?: P; handler: (host: Host, params: ParamsOf<P>, caller: Caller) => R },
): Omit<Method, 'params' | 'handler'> & { params: P; handler: (host: Host, params: unknown, caller: Caller) => R } {
  const { params: schema, handler, ...rest } = spec
  return {
    ...rest,
    params: schema as P,
    handler(host, params, caller) {
      if (!schema) return handler(host, params as ParamsOf<P>, caller)
      const parsed = schema.safeParse(params ?? {})
      if (!parsed.success) throw new RpcError(INVALID_PARAMS, `invalid params: ${describeIssues(parsed.error, 'params')}`)
      return handler(host, parsed.data as ParamsOf<P>, caller)
    },
  }
}

/** A JSON-RPC 2.0 request as a connection reads it: `params`, when given, is an object. */
const requestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.number(), z.string()]),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
})

/** A message the client reads: a reply (`id`, with a `result` or an `error`); the Host sends nothing else. */
const messageSchema = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string(), data: z.unknown().optional() }).optional(),
})

export interface ServeOptions {
  /** The caller socket: it serves every operation whose Authority is not `operator`. */
  path: string
  /** The operator socket (ADR-0016 decision 4): serves the whole table, so the operations of the Operator's Authority are reachable only here. Without it no operator operation is served at all. */
  operatorPath?: string
  /** Extra rows over the built-in `host.*` ones. */
  methods?: Methods
  /** The code version a hello must carry; default: this build's `VERSION`. */
  version?: string
  /** Called with the version of a hello that differs from this Host's: the code the Host is (now) upgrading to, if it is, so the refusal says to retry and a read-only hello is served. */
  upgrading?: (clientVersion: string) => string | undefined
  /** The code version on disk (the install's `current`): a refusal then names the older side. Without it the refusal says to restart the Host. */
  onDisk?: () => string
  /** Milliseconds `close` lets admitted calls finish before it drops the connections; default `STOP_GRACE`. */
  grace?: number
}

/** How long a stopping Host lets admitted calls finish, in milliseconds. */
const STOP_GRACE = CLOCKS.stopGraceMs

export interface Served {
  /** Stop accepting, let admitted calls finish for the grace, drop every connection, and close. Never waits on a client. */
  close(): Promise<void>
}

/** The `host.*` rows every Host serves, besides `host.hello`, which the connection itself handles. */
const builtin = (version: string): Methods => ({
  'host.status': {
    authority: 'caller',
    read: true,
    result: z.looseObject({ version: z.string(), pid: z.number(), works: z.number(), recordBytes: z.number() }),
    summary:
      'Whether the Host answers, and the memory report (C18) counted from the records, for the growth budget: `{ version, pid, works, recordBytes }`, and `lane: { section, since }` while a commit lane section runs.',
    handler(host) {
      const records = host.view.list()
      const lane = host.view.lane()
      return {
        version,
        pid: process.pid,
        works: records.length,
        recordBytes: records.reduce((n, r) => n + Buffer.byteLength(JSON.stringify(r)), 0),
        ...(lane ? { lane } : {}),
      }
    },
  },
})

/** An operation name as a short human title: `work.verifyAgain` is "Work verify again". */
const titleOf = (name: string): string => {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\./g, ' ')
    .toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The MCP tool annotations of an operation: the one place they are derived from the table (the approval tools of `system mcp` too). */
export const annotationsOf = (
  name: string,
  row: Pick<Method, 'read' | 'destructive' | 'idempotent' | 'title'>,
): { title: string; readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: false } => ({
  title: row.title ?? titleOf(name),
  readOnlyHint: row.read === true,
  destructiveHint: row.read !== true && row.destructive === true,
  idempotentHint: row.read === true || row.idempotent === true,
  // Every tool talks only to the local Host.
  openWorldHint: false,
})

/** A row's JSON Schema of its params, as an MCP tool and `system schema` give it. */
export const paramsSchemaOf = (row: Method): { type: 'object'; [key: string]: unknown } =>
  z.toJSONSchema(row.params ?? z.object({}).strict(), { io: 'input' }) as { type: 'object'; [key: string]: unknown }

const resultJson = (row: Method) => (row.result ? (z.toJSONSchema(row.result, { io: 'output' }) as { type?: string; [key: string]: unknown }) : undefined)

/**
 * A row's result as the root object an MCP `outputSchema` must be: a result whose schema is not an object (a list, a text, a union)
 * is the `result` property of one, and `structuredOf` makes the matching value.
 */
export const outputSchemaOf = (row: Method): { type: 'object'; [key: string]: unknown } | undefined => {
  const json = resultJson(row)
  if (!json) return undefined
  return json.type === 'object' ? (json as { type: 'object' }) : { type: 'object', properties: { result: json }, required: ['result'] }
}

/** The `structuredContent` of a result for `outputSchemaOf`. */
export const structuredOf = (row: Method, value: unknown): Record<string, unknown> =>
  resultJson(row)?.type === 'object' ? (value as Record<string, unknown>) : { result: value ?? null }

/** One printed row of the operation table (`system schema`). */
interface OperationSchema {
  name: string
  summary: string
  authority: Authority
  access: 'read' | 'write'
  destructive: boolean
  params: { type: 'object'; [key: string]: unknown }
}

/** The operation table as data: each operation's name, summary, Authority, read or write, destructive and params. */
export const schemaOf = (table: Methods): OperationSchema[] =>
  Object.entries(table).map(([name, row]) => ({
    name,
    summary: row.summary ?? '',
    authority: row.authority,
    access: row.read === true ? 'read' : 'write',
    destructive: annotationsOf(name, row).destructiveHint,
    params: paramsSchemaOf(row),
  }))

/** The whole table a Host serves: the built-in rows and `extra`. */
export const tableOf = (extra: Methods = {}, version: string = VERSION): Methods => ({ ...builtin(version), ...extra })

/** The caller a hello declares, or nothing when it does not fit the shape. */
const callerOf = (value: unknown): Caller | undefined => {
  const parsed = callerSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

/** Listen on `options.path` (and `options.operatorPath`); each connection must say `host.hello` before any other method. */
export async function serve(host: Host, options: ServeOptions): Promise<Served> {
  const version = options.version ?? VERSION
  const methods = tableOf(options.methods, version)
  const sockets = new Set<Socket>()
  const inflight = new Set<Promise<void>>()
  let stopping = false
  /** `operatorSocket`: the connection came in on the operator socket; which socket it is decides what it may call, whatever its hello says. */
  const accept =
    (operatorSocket: boolean) =>
    (socket: Socket): void => {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
      socket.on('error', () => socket.destroy())
      let caller: Caller | undefined
      /** Set for a read-only connection of other code, served while this Host upgrades: the code it upgrades to. */
      let upgradingTo: string | undefined
      const send = (message: object) => {
        if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`)
      }
      const fail = (id: unknown, code: number, message: string, data?: unknown) =>
        send({ jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } })

      async function handle(line: string): Promise<void> {
        let json: unknown
        try {
          json = JSON.parse(line)
        } catch {
          return fail(null, PARSE_ERROR, 'parse error: not JSON')
        }
        const checked = requestSchema.safeParse(json)
        if (!checked.success) {
          const given = typeof json === 'object' && json !== null && 'id' in json ? json.id : undefined
          return fail(
            typeof given === 'number' || typeof given === 'string' ? given : null,
            INVALID_REQUEST,
            'invalid request: expected a JSON-RPC 2.0 request with a string method, an id and, if any, object params',
          )
        }
        const request = checked.data
        const id = request.id
        try {
          if (request.method === PING_METHOD) return send({ jsonrpc: '2.0', id, result: {} })
          if (request.method === 'host.hello') {
            const hello = request.params ?? {}
            const next = callerOf(hello.caller)
            if (!next) throw new RpcError(INVALID_PARAMS, 'host.hello needs caller: { type: "human" | "agent", operatorId }')
            if (hello.version !== version) {
              const to = options.upgrading?.(String(hello.version))
              // While it waits on attempts to upgrade, a client of any code may still read (`readOnly`), so it can tell a Host draining from one hung.
              if (to && hello.readOnly === true) {
                caller = next
                upgradingTo = to
                return send({ jsonrpc: '2.0', id, result: { version, packageVersion: PACKAGE_VERSION, readOnly: true } })
              }
              if (to)
                throw new RpcError(
                  UPGRADING,
                  `the Host runs code ${version} and is upgrading to the code on disk, ${to}: it restarts when its running attempts finish; retry in a moment`,
                )
              const diskCode = () => {
                try {
                  return options.onDisk?.()
                } catch {
                  return undefined
                }
              }
              const seen = `the Host runs code ${version} and the client ${String(hello.version)}`
              // The Host runs the code on disk: the client is the older side, and restarting the Host would change nothing.
              if (diskCode() === version)
                throw new RpcError(REFUSED, `${seen}; the client is older: restart the client (for \`system mcp\`, the session or its MCP server)`)
              throw new RpcError(REFUSED, `${seen}; restart the Host: systemctl --user restart system (or restart \`system host\`)`)
            }
            caller = next
            return send({ jsonrpc: '2.0', id, result: { version, packageVersion: PACKAGE_VERSION } })
          }
          const method = Object.hasOwn(methods, request.method) ? methods[request.method] : undefined
          if (!method) throw new RpcError(METHOD_NOT_FOUND, `unknown method ${request.method}`)
          if (!caller) throw new RpcError(REFUSED, `say host.hello first: ${request.method} needs a version and a caller`)
          if (upgradingTo && !method.read)
            throw new RpcError(
              UPGRADING,
              `${request.method}: this Host is upgrading to ${upgradingTo}; retry after it has restarted (a read-only connection only reads)`,
            )
          if (method.authority === 'operator' && !operatorSocket)
            throw new RpcError(NOT_ALLOWED, `${request.method}: operator authority is served only on the operator socket`)
          if (method.authority === 'operator' && caller.type !== 'human')
            throw new RpcError(NOT_ALLOWED, `${request.method}: operator authority required (not allowed for agents)`)
          if (method.authority === 'worker') throw new RpcError(NOT_ALLOWED, `${request.method}: worker authority only`)
          send({ jsonrpc: '2.0', id, result: (await method.handler(host, request.params, caller)) ?? null })
        } catch (error) {
          if (error instanceof RpcError) fail(id, error.code, error.message, error.data)
          else if (error instanceof AnchorError) fail(id, ANCHORS_REQUIRED, error.message, { problems: error.problems })
          else if (error instanceof ItemFinishedError) fail(id, ITEM_FINISHED, error.message, { item: error.item, work: error.work })
          else fail(id, INTERNAL_ERROR, error instanceof Error ? error.message : String(error))
        }
      }

      let buffer = Buffer.alloc(0)
      socket.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk])
        for (let at = buffer.indexOf(10); at >= 0 && at <= MAX_FRAME; at = buffer.indexOf(10)) {
          const line = buffer.subarray(0, at)
          buffer = buffer.subarray(at + 1)
          if (!line.length || stopping) continue
          const call = handle(line.toString('utf8')).finally(() => inflight.delete(call))
          inflight.add(call)
        }
        if (buffer.length > MAX_FRAME) {
          fail(null, INVALID_REQUEST, `invalid request: a line is larger than ${MAX_FRAME} bytes`)
          buffer = Buffer.alloc(0)
          socket.end()
        }
      })
    }
  const servers = [
    { path: options.path, server: createServer(accept(false)) },
    ...(options.operatorPath === undefined ? [] : [{ path: options.operatorPath, server: createServer(accept(true)) }]),
  ]
  try {
    for (const { path, server } of servers) {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(path, () => {
          server.off('error', reject)
          resolve()
        })
      })
    }
  } catch (error) {
    for (const { server } of servers) if (server.listening) server.close()
    throw error
  }
  return {
    async close() {
      stopping = true
      const closed = Promise.all(servers.map(({ server }) => new Promise<void>((resolve) => server.close(() => resolve()))))
      let timer: NodeJS.Timeout | undefined
      await Promise.race([
        Promise.allSettled(inflight),
        new Promise((resolve) => {
          timer = setTimeout(resolve, options.grace ?? STOP_GRACE)
        }),
      ])
      clearTimeout(timer)
      for (const socket of sockets) socket.destroy()
      await closed
    },
  }
}

export interface Client {
  /** `timeout` overrides the connection's for this call; `signal` ends the wait for the answer (the request stays sent: the Host finishes it) and rejects with the signal's reason. */
  call(method: string, params?: unknown, timeout?: number, signal?: AbortSignal): Promise<unknown>
  close(): void
}

export interface ConnectOptions {
  /** Milliseconds a call may go without any sign of life from the Host (its answer or a reply to a ping); default `CALL_TIMEOUT`. */
  timeout?: number
  /** Milliseconds between pings while a call is pending; default a quarter of `timeout`, at most 30 s. */
  pingMs?: number
  /** Milliseconds to keep trying while the Host is away, such as in the swap of an upgrade; default 0, one try. */
  retry?: number
}

/** How long to wait between tries while a Host is away. */
const RETRY_EVERY = CLOCKS.socketRetryMs

/** Connect to a Host's socket, trying again for `options.retry` ms. A refusal that lasts says the Host is not running. */
export async function connect(path: string, options: ConnectOptions = {}): Promise<Client> {
  const until = Date.now() + (options.retry ?? 0)
  for (;;) {
    try {
      return await connectOnce(path, options)
    } catch (error) {
      if (!(error instanceof NotRunning) || Date.now() >= until) throw error
      await new Promise((resolve) => setTimeout(resolve, RETRY_EVERY))
    }
  }
}

export interface HelloOptions extends ConnectOptions {
  version: string
  caller: Caller
  /** Ask only to read: a Host upgrading to other code then serves its read rows to any version. */
  readOnly?: boolean
  /**
   * Wait for an upgrading Host: each `UPGRADING` answer is progress (the Host lives and finishes its attempts), so it
   * starts the `retry` clock again and calls this with the answer's message. Without it, `retry` counts through the
   * upgrade, which suits a caller that only asks whether a Host answers.
   */
  onUpgrading?: (message: string) => void
  /**
   * Asked when `retry` is over and the Host is still away: true (a unit that is coming up) starts the clock again, so
   * the wait is bounded by progress, not by a constant. False or absent: the refusal is the error.
   */
  keepTrying?: () => Promise<boolean>
}

/**
 * Connect and say hello, trying again for `options.retry` ms while the Host is away or is upgrading to this
 * client's code. After that the last refusal is the error: not running, or the upgrade that has not finished.
 * With `onUpgrading` the clock counts only while no Host answers.
 */
export async function connectHello(path: string, options: HelloOptions): Promise<Client> {
  let until = Date.now() + (options.retry ?? 0)
  for (;;) {
    try {
      const client = await connectOnce(path, options)
      try {
        await client.call('host.hello', { version: options.version, caller: options.caller, ...(options.readOnly ? { readOnly: true } : {}) })
        return client
      } catch (error) {
        client.close()
        throw error
      }
    } catch (error) {
      const upgrading = error instanceof RpcError && error.code === UPGRADING
      if (upgrading && options.onUpgrading) {
        options.onUpgrading(error.message)
        until = Date.now() + (options.retry ?? 0)
      }
      const away = error instanceof NotRunning || upgrading
      if (!away) throw error
      if (Date.now() >= until) {
        if (!(await options.keepTrying?.())) throw error
        until = Date.now() + (options.retry ?? 0)
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_EVERY))
    }
  }
}

function connectOnce(path: string, options: ConnectOptions): Promise<Client> {
  const timeout = options.timeout ?? CALL_TIMEOUT
  return new Promise((resolve, reject) => {
    const socket: Socket = createConnection(path)
    const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout; rearm: () => void }>()
    /** The ids of the pings in flight: a reply to one (an old Host's "unknown method" included) is a sign of life. */
    const pings = new Set<number>()
    let pinger: NodeJS.Timeout | undefined
    const pingMs = options.pingMs ?? Math.min(CLOCKS.pingMaxMs, Math.max(1, timeout / 4))
    const stopPinging = () => {
      if (!pending.size && pinger) {
        clearInterval(pinger)
        pinger = undefined
      }
    }
    let next = 1
    let gone: Error | undefined
    const drop = (error: Error) => {
      gone ??= error
      for (const call of pending.values()) {
        clearTimeout(call.timer)
        call.reject(gone)
      }
      pending.clear()
      stopPinging()
    }
    // ECONNRESET at connect: the Host closed its socket (stopped, or restarting) before accepting this connection.
    socket.once('error', (error: NodeJS.ErrnoException) => {
      reject(
        error.code === 'ENOENT' || error.code === 'ECONNREFUSED' || error.code === 'ECONNRESET'
          ? new NotRunning(`the Host is not running (no answer at ${path}); start it: systemctl --user start system`)
          : error,
      )
    })
    const closed = () =>
      new NotRunning('the Host closed the connection (it stopped or was restarted): the Host is not running; start it: systemctl --user start system')
    socket.on('error', (error: NodeJS.ErrnoException) => drop(error.code === 'ECONNRESET' || error.code === 'EPIPE' ? closed() : error))
    socket.on('close', () => drop(closed()))
    let buffer = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      buffer += chunk
      for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
        const line = buffer.slice(0, at)
        buffer = buffer.slice(at + 1)
        let json: unknown
        try {
          json = JSON.parse(line)
        } catch {
          continue
        }
        const read = messageSchema.safeParse(json)
        if (!read.success) continue
        const reply = read.data
        if (reply.id !== undefined && pings.delete(reply.id as number)) {
          for (const call of pending.values()) call.rearm()
          continue
        }
        const call = reply.id === undefined ? undefined : pending.get(reply.id as number)
        if (!call) {
          // An error without an id (an oversize frame) is for whoever waits.
          if (reply.error) drop(new RpcError(reply.error.code, reply.error.message, reply.error.data))
          continue
        }
        pending.delete(reply.id as number)
        clearTimeout(call.timer)
        stopPinging()
        if (reply.error) call.reject(new RpcError(reply.error.code, reply.error.message, reply.error.data))
        else call.resolve(reply.result)
      }
    })
    socket.once('connect', () =>
      resolve({
        call(method, params, callTimeout = timeout, signal) {
          if (gone) return Promise.reject(gone)
          if (signal?.aborted) return Promise.reject(signal.reason)
          const id = next++
          return new Promise((res, rej) => {
            const expire = () => {
              pending.delete(id)
              stopPinging()
              rej(new NotAnswering(`the Host is not answering ${method}: no sign of life for ${callTimeout} ms`))
            }
            const call = {
              resolve: res,
              reject: rej,
              timer: setTimeout(expire, callTimeout),
              rearm: () => {
                clearTimeout(call.timer)
                call.timer = setTimeout(expire, callTimeout)
              },
            }
            pending.set(id, call)
            signal?.addEventListener(
              'abort',
              () => {
                if (!pending.delete(id)) return
                clearTimeout(call.timer)
                stopPinging()
                rej(signal.reason)
              },
              { once: true },
            )
            pinger ??= setInterval(() => {
              const ping = next++
              pings.add(ping)
              if (!socket.destroyed) socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: ping, method: PING_METHOD })}\n`)
            }, pingMs)
            socket.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
          })
        },
        close() {
          socket.destroy()
        },
      }),
    )
  })
}
