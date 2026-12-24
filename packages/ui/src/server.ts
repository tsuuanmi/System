/**
 * The server of the dashboard: the page and the view it shows. It answers GET only, has no route that changes System,
 * and keeps the last good view in memory.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { join } from 'node:path'
import { read, type Session } from './read.ts'
import type { View } from './view.ts'

export interface Options {
  /** A new route to the Host, for one read. */
  open(): Session
  /** The one Tailscale login that is answered; without it only requests to this machine by its own name are. */
  allow?: string
  /** The operator's names file, read with every read. */
  names?: string
  now?: () => number
  readMs?: number
}

/** A view older than this is read again when it is asked for. */
const STALE_MS = 5 * 60_000
/** No read begins sooner than this after the one before began. */
const FLOOR_MS = 15_000

/** The last good view, and why the last read failed. */
function keeper({ open, names, now = Date.now, readMs }: Options) {
  let good: { view: View; began: number } | undefined
  let error: string | undefined
  let began: number | undefined
  let reading: Promise<void> | undefined
  return async (refresh: boolean): Promise<Partial<View> & { error?: string }> => {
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
}

/** The policy that lets the browser run the page's own script and style, and ask its own origin, and nothing else. */
function policyOf(page: string): string {
  const hash = (tag: string) => `'sha256-${createHash('sha256').update(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(page)![1]!).digest('base64')}'`
  return `default-src 'none'; script-src ${hash('script')}; style-src ${hash('style')}; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
}

/**
 * Whether a request is answered. With a login, `tailscale serve` must have named it. Without one, the request must name
 * this machine, so that a website whose name resolves here reads nothing, and must not come through `tailscale serve`.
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
  return createServer(async (request, response) => {
    const send = (status: number, type: string, body: string) => {
      response.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'content-security-policy': policy, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })
      response.end(body)
    }
    if (!allowed(request, options.allow)) return send(403, 'text/plain', 'Not allowed.\n')
    if (request.method !== 'GET') return send(405, 'text/plain', 'This page only reads.\n')
    const [path, query] = (request.url ?? '').split('?')
    if (path === '/') return send(200, 'text/html', page)
    if (path === '/view.json') return send(200, 'application/json', JSON.stringify(await view(query === 'refresh')))
    send(404, 'text/plain', 'Not found.\n')
  })
}
