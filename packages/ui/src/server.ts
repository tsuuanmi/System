/**
 * The server of the dashboard: the page and the view it shows. It has no route of its own that changes System, and keeps
 * the last good view in memory. It writes the label of an Account in the operator's names file, and starts the operator's
 * command that reads and merges a pull request. Both only on a Unix socket with a login to allow, the one with that file
 * and the other with `--approve`. The command starts no socket without a login to allow.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { join } from 'node:path'
import type { Approvals } from './approve-button.ts'
import { readNames, writeLabel } from './names.ts'
import { read, type Session } from './read.ts'
import type { View } from './view.ts'

export interface Options {
  /** A new route to the Host, for one read. */
  open(): Session
  /** The one Tailscale login that is answered; without it only requests to this machine by its own name are. */
  allow?: string
  /** The operator's names file, read with every read, and written by a save of a label. */
  names?: string
  /** Reads and merges for the operator. */
  approve?: Approvals
  now?: () => number
  readMs?: number
}

/** A view older than this is read again when it is asked for. */
const STALE_MS = 5 * 60_000
/** No read begins sooner than this after the one before began. */
const FLOOR_MS = 15_000
/** A write is a ref, a label and a token. */
const MOST_BODY = 4096

/** The last good view, and why the last read failed. */
function keeper({ open, names, now = Date.now, readMs }: Options) {
  let good: { view: View; began: number } | undefined
  let error: string | undefined
  let began: number | undefined
  let reading: Promise<void> | undefined
  const view = async (refresh: boolean): Promise<Partial<View> & { error?: string }> => {
    const at = now()
    const wanted = refresh || !good || at - good.began >= STALE_MS
    if (!reading && wanted && (began === undefined || at - began >= FLOOR_MS)) {
      began = at
      reading = read(open(), readMs, names)
        .then((view) => { good = { view, began: at }; error = undefined }, (failure: Error) => { error = failure.message })
        .finally(() => (reading = undefined))
    }
    await reading
    return { ...good?.view, ...(error === undefined ? {} : { error }) }
  }
  /** The Accounts of the last good view. */
  return Object.assign(view, { accounts: () => good?.view.accounts })
}

/**
 * The view with what the names file holds now of its Accounts, so that a saved label shows before the next read of
 * System, with its email and resets also when the file was refused at that read. A file that cannot be taken leaves the
 * view as it was read.
 */
async function relabelled(view: Partial<View>, path: string): Promise<Partial<View>> {
  const { accounts, labels } = view
  const names = accounts && await readNames(path)
  if (!accounts || !names || 'failed' in names) return view
  const refs = new Set(accounts.map(({ ref }) => ref))
  const now = accounts.flatMap(({ ref }) => {
    const label = names.result.get(ref)?.label
    return label === undefined ? [] : [[ref, label]]
  })
  const named = accounts.map((account) => ({ ...account, email: names.result.get(account.ref)?.email, resets: names.result.get(account.ref)?.resets }))
  return { ...view, accounts: named, labels: Object.fromEntries([...Object.entries(labels ?? {}).filter(([ref]) => !refs.has(ref)), ...now]), namesFailed: undefined }
}

/** The body of a request, or none when it is too long or did not arrive whole. */
async function bodyOf(request: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  try {
    // A body that is too long is still read, so that the answer arrives.
    for await (const chunk of request as AsyncIterable<Buffer>) if ((size += chunk.length) <= MOST_BODY) chunks.push(chunk)
  } catch {
    return
  }
  return size <= MOST_BODY ? Buffer.concat(chunks).toString('utf8') : undefined
}

const same = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** The policy that lets the browser run the page's own script and style, and ask its own origin, and nothing else. */
function policyOf(page: string): string {
  const hash = (tag: string) => `'sha256-${createHash('sha256').update(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(page)![1]!).digest('base64')}'`
  return `default-src 'none'; script-src ${hash('script')}; style-src ${hash('style')}; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
}

/**
 * Whether a request is answered. With a login, `tailscale serve` must have named it. Without one, which is on a port
 * alone, the request must name this machine, so that a website whose name resolves here reads nothing, and must not carry
 * a login.
 */
function allowed({ headers }: IncomingMessage, allow: string | undefined): boolean {
  const login = headers['tailscale-user-login']
  if (allow !== undefined) return login === allow
  return login === undefined && /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(headers.host ?? '')
}

export function createUi(options: Options): Server {
  const page = readFileSync(join(import.meta.dirname, 'page.html'), 'utf8')
  const policy = policyOf(page)
  const view = keeper(options)
  /** Given only in the view, so that a write comes from a page that could read it. */
  const token = randomBytes(32).toString('hex')
  const server = createServer(async (request, response) => {
    const send = (status: number, type: string, body: string) => {
      response.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'content-security-policy': policy, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })
      response.end(body)
    }
    if (!allowed(request, options.allow)) return send(403, 'text/plain', 'Not allowed.\n')
    const [path, query] = (request.url ?? '').split('?')
    // On a port any process could send the login, so there the page writes nothing. A socket has a path for address.
    const { allow, names } = options
    const socket = allow !== undefined && typeof server.address() === 'string'
    const writes = socket ? names : undefined
    const approve = socket ? options.approve : undefined
    const json = ([status, body]: [number, object]) => send(status, 'application/json', JSON.stringify(body))
    if (writes !== undefined && request.method === 'POST' && path === '/label') return json(await save(request, writes))
    if (approve && request.method === 'POST' && path === '/approve') return json(await press(request, approve))
    if (request.method !== 'GET') return send(405, 'text/plain', 'This page only reads.\n')
    if (path === '/') return send(200, 'text/html', page)
    if (path === '/view.json') {
      const answer = await view(query === 'refresh')
      const labelled = writes === undefined ? answer : { ...await relabelled(answer, writes), write: token }
      return json([200, approve ? { ...labelled, approve: { repository: approve.repository, token } } : labelled])
    }
    const number = /^number=([1-9]\d{0,14})$/.exec(query ?? '')?.[1]
    if (approve && path === '/approve' && number) return json([200, approve.state(Number(number))])
    send(404, 'text/plain', 'Not found.\n')
  })
  /** The body of a write that comes from this page, or the status and the reason of its refusal. */
  async function written(request: IncomingMessage): Promise<{ body: Record<string, unknown> } | [number, { refused: string }]> {
    const { origin, 'x-forwarded-host': name, 'content-type': type } = request.headers
    const text = await bodyOf(request)
    // `tailscale serve` gives the page an HTTPS address. To a socket it sends `Host: localhost`, and the name that was
    // asked for in `X-Forwarded-Host`, which it sets itself over anything a client sent.
    if (name === undefined || origin !== `https://${name}`) return [403, { refused: 'the request is not from this page' }]
    // A form of another site can send text, not JSON.
    if (type?.split(';')[0]!.trim() !== 'application/json' || text === undefined) return [400, { refused: 'the request is not a short JSON one' }]
    let body: Record<string, unknown> | null
    try {
      body = JSON.parse(text) as typeof body
    } catch {
      return [400, { refused: 'the request is not a short JSON one' }]
    }
    if (typeof body?.token !== 'string' || !same(body.token, token)) return [403, { refused: 'this page was started again since it was read: try once more' }]
    return { body }
  }
  /** One press of a button of an approval. */
  async function press(request: IncomingMessage, approve: Approvals): Promise<[number, object]> {
    const found = await written(request)
    if (Array.isArray(found)) return found
    const { do: verb, number, head } = found.body
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) return [400, { refused: '`number` is a positive whole number' }]
    if (verb === 'read') return [200, approve.read(number)]
    if (verb !== 'merge' || typeof head !== 'string') return [400, { refused: '`do` is `read`, or `merge` with a `head`' }]
    const state = approve.merge(number, head)
    return typeof state === 'string' ? [409, { refused: state }] : [200, state]
  }
  /** One save of a label: the status and the answer. */
  async function save(request: IncomingMessage, names: string): Promise<[number, { label?: string; refused?: string }]> {
    const found = await written(request)
    if (Array.isArray(found)) return found
    const { ref, label } = found.body
    if (typeof ref !== 'string' || typeof label !== 'string') return [400, { refused: 'a ref and a label are texts' }]
    if (!view.accounts()?.some((account) => account.ref === ref)) return [422, { refused: 'that is no Account of System' }]
    try {
      writeLabel(names, ref, label)
    } catch (error) {
      return [422, { refused: (error as Error).message }]
    }
    return [200, label === '' ? {} : { label: label.trim() }]
  }
  return server
}
