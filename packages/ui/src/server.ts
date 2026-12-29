/**
 * The server of the dashboard: the page and the view it shows. It asks System for no change, and keeps
 * the last good view in memory. It writes in three cases, and takes both only with a login to allow and a Unix socket or, on
 * Linux, a port: with a login to allow, a port there answers only connections of the page's own user. It writes the label
 * of an Account in the operator's names file, when it has that file; and it starts the command that reads and merges a
 * pull request, when it was given one; and it edits the Schedules in the settings file of its Host home and their
 * Question files, when it was given them. `bin/ui.ts` gives it either of these two on a port only for the row, which does so with `serve`
 * alone: the address of a port run by hand can stay when the page has ended. The command starts no socket without a login
 * to allow. With a path, which the row gives with `serve`, only what is
 * asked under it is answered.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { Socket } from 'node:net'
import type { Approvals } from './approve-button.ts'
import type { Changelogs } from './changelog-read.ts'
import { HOME_SCREEN } from './icons.ts'
import { readNames, writeLabel } from './names.ts'
import { readPage } from './page.ts'
import { ownConnections } from './peer.ts'
import { readLearning } from './learning.ts'
import { read, readAnswer, readWorks, type Session } from './read.ts'
import { createQuestions } from './questions.ts'
import { Refused, type Schedules } from './schedules.ts'
import { pressSchedule } from './schedules-press.ts'
import type { View } from './view.ts'

export interface Options {
  /** A new route to the Host, for one read. */
  open(): Session
  /** The one Tailscale login that is answered; without it only requests to this machine by its own name are. */
  allow?: string
  /** With it, only a request under `/<path>/` is answered, as the request for what follows it. */
  path?: string
  /** The operator's names file, read with every read, and written by a save of a label. */
  names?: string
  /** Reads and merges for the operator. */
  approve?: Approvals
  /** Tells what each release brought, to whoever may read the page. */
  changelog?: Changelogs
  /** The Schedules of the page's own Host home, which it shows and, where it may write, edits. */
  schedules?: Schedules
  now?: () => number
  readMs?: number
  /** The system the page runs on, and the file that names the user of a connection; for tests. */
  platform?: NodeJS.Platform
  table?: string
}

type Send = (status: number, type: string, body: string | Buffer) => void

/** A view this old is read again when it is asked for. Under the 5 minutes after which the page asks again, so that a view that one ask read is read again by the next. */
const STALE_MS = 4.5 * 60_000
/** No read that is asked for begins sooner than this after the one before began. */
const FLOOR_MS = 15_000
/** After a read that failed, only a press on "Read again" begins one sooner than this: a page that waits for a read would else have a Host that fails slowly read without end. */
const RETRY_MS = 60_000
/** The most Works of a task one answer holds. */
const WORKS = 10
/** A write is a ref, a label and a token. */
const MOST_BODY = 4096
/** A new Question holds a brief. */
const MOST_BRIEF = 512 * 1024

/** The last good view, and why the last read failed. */
function keeper({ open, names, now = Date.now, readMs }: Options) {
  let good: { view: View & { began: string }; began: number } | undefined
  let error: string | undefined
  let began: number | undefined
  /** When the last read that ended failed; nothing after a good one. */
  let failedAt: number | undefined
  let reading: Promise<void> | undefined
  /** The writes of the settings so far. */
  let writes = 0
  /** A merge ended during the read that runs, which may not show it. */
  let another = false
  const begin = () => {
    const at = (began = now())
    const after = writes
    reading = (async () => read(open(), readMs, names))()
      .then(
        (view) => {
          good = { view: { ...view, began: new Date(at).toISOString() }, began: after === writes ? at : -Infinity }
          error = failedAt = undefined
        },
        (failure: Error) => {
          error = failure.message
          failedAt = after === writes ? now() : undefined
        },
      )
      .finally(() => {
        reading = undefined
        if (another) begin()
      })
    another = false
  }
  /**
   * The last good view, at once: a read that is wanted goes on, and `reading` says so. Without a view the read is waited for.
   * A read that began before a write does not show it, so the next ask begins another.
   */
  const view = async (asked?: 'refresh' | 'open'): Promise<Partial<View> & { began?: string; error?: string; reading?: true }> => {
    const at = now()
    // A time before that of the last read says that the clock was set back: how long ago it was is not known.
    const past = (since: number, ms: number) => at < since || at - since >= ms
    const wanted = asked === 'refresh' || !good || ((asked === 'open' || past(good.began, STALE_MS)) && (failedAt === undefined || past(failedAt, RETRY_MS)))
    if (!reading && wanted && (began === undefined || past(began, FLOOR_MS))) begin()
    if (!good) await reading
    return { ...good?.view, ...(error === undefined ? {} : { error }), ...(good && reading ? { reading: true as const } : {}) }
  }
  const details = new Map<string, ReturnType<typeof readWorks>>()
  /**
   * The Works of a task that the last good view lists, at most `WORKS` of them from the one at `from`; none for any other
   * query. Presses that ask for the same Works while they are read share that read.
   */
  const item = (query: string | undefined) =>
    some(query, ['project', 'item'], (view, params) => {
      const task = view.tasks.find((one) => one.project === params.get('project') && one.id === params.get('item'))
      return task && (task.works ?? [])
    })
  /** The Works of the row of failed Works that holds the Work `work`, or that Work where it runs or is a published change, in the same way. */
  const failed = (query: string | undefined) =>
    some(query, ['work'], (view, params) => {
      const asked = params.get('work')
      const one = [...view.running, ...view.ended.done.filter(({ workflow, url }) => workflow === 'development' && url)].find(({ id }) => id === asked)
      return view.failures.rows.find((row) => row.works.some(({ id }) => id === asked))?.works ?? (one && [one])
    })
  const some = async (
    query: string | undefined,
    keys: string[],
    listed: (view: View, params: URLSearchParams) => { id: string; title?: string | undefined }[] | undefined,
  ) => {
    const params = new URLSearchParams(query)
    const from = params.get('from') ?? '0'
    if ([...params.keys()].some((key) => !['from', ...keys].includes(key)) || !/^\d{1,6}$/.test(from)) return
    if (!good) await view()
    // Without a view it is not known whether the task is listed.
    if (!good) return { failed: error ?? 'System was not read' }
    const all = listed(good.view, params)
    if (!all) return
    const asked = all.slice(Number(from), Number(from) + WORKS)
    const key = asked.map(({ id }) => id).join()
    let shown = details.get(key)
    if (!shown && asked.length)
      details.set(key, (shown = readWorks(open(), asked, good.view.worksNext, readMs, good.view.unconfirmed).finally(() => details.delete(key))))
    try {
      return { works: (await shown) ?? [] }
    } catch (failure) {
      return { failed: (failure as Error).message }
    }
  }
  /** The whole text of the answer `work`, which the last good view lists; none for any other query. */
  const answer = async (query: string | undefined): Promise<Awaited<ReturnType<typeof readAnswer>> | undefined> => {
    const params = new URLSearchParams(query)
    if ([...params.keys()].join() !== 'work') return
    if (!good) await view()
    if (!good) return { failed: error ?? 'System was not read' }
    const work = params.get('work')!
    if (!good.view.results.some(({ id }) => id === work)) return
    return readAnswer(open(), work, readMs).catch((failure: Error) => ({ failed: failure.message }))
  }
  // After a write of the settings the next ask reads System again, however soon.
  const written = () => {
    writes++
    began = failedAt = undefined
    if (good) good.began = -Infinity
  }
  /** After a merge System is read again by itself: at once, or when the read that runs is over. */
  const merged = () => {
    written()
    if (reading) another = true
    else begin()
  }
  /** The Accounts and the Projects are those of the last good view. */
  return Object.assign(view, { accounts: () => good?.view.accounts, projects: () => good?.view.projects ?? [], item, failed, answer, written, merged })
}

/**
 * The view with what the names file holds now of its Accounts, so that a saved label shows before the next read of
 * System, with its email and resets also when the file was refused at that read. A file that cannot be taken leaves the
 * view as it was read.
 */
async function relabelled(view: Partial<View>, path: string): Promise<Partial<View>> {
  const { accounts, labels } = view
  const names = accounts && (await readNames(path))
  if (!accounts || !names || 'failed' in names) return view
  const refs = new Set(accounts.map(({ ref }) => ref))
  const now = accounts.flatMap(({ ref }) => {
    const label = names.result.get(ref)?.label
    return label === undefined ? [] : [[ref, label]]
  })
  const named = accounts.map((account) => ({ ...account, email: names.result.get(account.ref)?.email, resets: names.result.get(account.ref)?.resets }))
  return {
    ...view,
    accounts: named,
    labels: Object.fromEntries([...Object.entries(labels ?? {}).filter(([ref]) => !refs.has(ref)), ...now]),
    namesFailed: undefined,
  }
}

/** The body of a request, or none when it is too long or did not arrive whole. */
async function bodyOf(request: IncomingMessage, most: number): Promise<string | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  try {
    // A body that is too long is still read, so that the answer arrives.
    for await (const chunk of request as AsyncIterable<Buffer>) if ((size += chunk.length) <= most) chunks.push(chunk)
  } catch {
    return
  }
  return size <= most ? Buffer.concat(chunks).toString('utf8') : undefined
}

const same = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** The policy that lets the browser run the page's own script and style, load its manifest and icons and ask its own origin, and nothing else. */
function policyOf(page: string): string {
  const hash = (tag: string) =>
    `'sha256-${createHash('sha256')
      .update(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(page)![1]!)
      .digest('base64')}'`
  return `default-src 'none'; script-src ${hash('script')}; style-src ${hash('style')}; connect-src 'self'; img-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
}

/** A name of this machine by itself, and one that a tailnet gives. */
const HERE = /^(localhost|127\.0\.0\.1)(:\d+)?$/i
const TAILNET = /^([\w-]+\.)+ts\.net(:\d+)?$/i

/** The routes that the log names; any other could hold what somebody typed, or the path of the page. */
const ROUTES = [
  '/',
  '/view.json',
  '/questions.json',
  '/changelog.json',
  '/item.json',
  '/failed.json',
  '/answer.json',
  '/approve',
  '/label',
  '/schedule',
  ...HOME_SCREEN.keys(),
]

/**
 * Whether a request is answered. With a login, `tailscale serve` must have named it. On a port, the request must also
 * name this machine or one of a tailnet, so that a website whose name resolves here reads nothing; without a login to
 * allow, which is on a port alone, it must name this machine and carry no login.
 */
function allowed({ headers }: IncomingMessage, allow: string | undefined, onPort: boolean): boolean {
  const login = headers['tailscale-user-login']
  const host = headers.host ?? ''
  if (allow !== undefined) return login === allow && (!onPort || HERE.test(host) || TAILNET.test(host))
  return login === undefined && HERE.test(host)
}

export function createUi(options: Options): Server {
  const page = readPage()
  const policy = policyOf(page)
  const view = keeper(options)
  options.approve?.onEnd(view.merged)
  const questions = options.schedules && createQuestions(options.schedules)
  /** Given only in the view, so that a write comes from a page that could read it. */
  const token = randomBytes(32).toString('hex')
  /** On Linux a port with a login to allow answers only connections of this user: any other could send that header. */
  const guarded = options.allow !== undefined && (options.platform ?? process.platform) === 'linux'
  /** May this server write: only behind a login that no other user of the machine can send. A socket has a path for address. */
  const mayWrite = () => options.allow !== undefined && (typeof server.address() === 'string' || guarded)
  const under = options.path === undefined ? '' : `/${options.path}`
  const server = createServer((request, response) => {
    const send: Send = (status, type, body) => {
      response.writeHead(status, {
        'content-type': type === 'image/png' ? type : `${type}; charset=utf-8`,
        'content-security-policy': policy,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      })
      response.end(body)
    }
    // Without this an exception would end the process, and with it a merge that runs. Its message can hold a line of a file.
    answer(request, send).catch((error: unknown) => {
      const route = (request.url ?? '').slice(under.length).split('?')[0]!
      process.stderr.write(`ui: ${error instanceof Error ? error.name : 'an exception'} in ${ROUTES.includes(route) ? route : 'another route'}\n`)
      if (response.headersSent) response.end()
      else send(500, 'text/plain', 'The page could not answer.\n')
    })
  })
  async function answer(request: IncomingMessage, send: Send): Promise<void> {
    const url = request.url ?? ''
    if (!allowed(request, options.allow, typeof server.address() !== 'string') || (under !== '' && !same(url.slice(0, under.length + 1), `${under}/`)))
      return send(403, 'text/plain', 'Not allowed.\n')
    const [path, query] = url.slice(under.length).split('?')
    const writes = mayWrite() ? options.names : undefined
    const approve = mayWrite() ? options.approve : undefined
    const json = ([status, body]: [number, object]) => send(status, 'application/json', JSON.stringify(body))
    if (writes !== undefined && request.method === 'POST' && path === '/label') return json(await save(request, writes))
    if (approve && request.method === 'POST' && path === '/approve') return json(await press(request, approve))
    const schedules = mayWrite() ? options.schedules : undefined
    if (schedules && request.method === 'POST' && path === '/schedule')
      return json(await pressSchedule(await written(request, MOST_BRIEF), schedules, questions!, view.projects(), view.written))
    if (request.method !== 'GET') return send(405, 'text/plain', 'This page only reads.\n')
    if (path === '/') return send(200, 'text/html', page)
    const file = HOME_SCREEN.get(path!)
    if (file) return send(200, ...file())
    if (path === '/view.json') {
      const params = new URLSearchParams(query)
      const { error, reading, ...answer } = await view(params.has('refresh') ? 'refresh' : params.has('open') ? 'open' : undefined)
      const labelled = writes === undefined ? answer : { ...(await relabelled(answer, writes)), write: token }
      const settings = options.schedules?.view()
      // Both begin before anything is waited for, so that the turns are those of the entries.
      const [aside, turns] = settings ? await Promise.all([questions!.kept(settings.aside), questions!.turns()]) : []
      const scheduled = options.schedules
        ? {
            ...labelled,
            settings: { ...settings, aside, turns, ...(schedules ? { token } : {}) },
            learning: readLearning(options.schedules.home),
          }
        : labelled
      // A page that holds this very view is told only what is beside it.
      const tag = answer.at && createHash('sha256').update(JSON.stringify(scheduled)).digest('base64url').slice(0, 16)
      return json([
        200,
        {
          ...(tag && params.get('have') === tag ? {} : scheduled),
          tag,
          error,
          reading,
          ...(approve ? { approve: { repository: approve.repository, token, ...approve.told() } } : {}),
        },
      ])
    }
    if (questions && path === '/questions.json') {
      const listed = await questions
        .list(new URLSearchParams(query).get('schedule'))
        .catch((error: unknown) => ({ failed: error instanceof Refused ? error.message : 'the Questions could not be read' }))
      return json([200, listed])
    }
    // It answers with what is known. `?read` is of a page that was opened, or of Refresh.
    if (options.changelog && path === '/changelog.json') return json([200, options.changelog.ask(query === 'read')])
    const route = path === '/item.json' ? view.item : path === '/failed.json' ? view.failed : path === '/answer.json' ? view.answer : undefined
    if (route) {
      const answer = await route(query)
      if (answer) return send(200, 'application/json', JSON.stringify(answer))
    }
    const number = /^number=([1-9]\d{0,14})$/.exec(query ?? '')?.[1]
    if (approve && path === '/approve' && number) return json([200, approve.state(Number(number))])
    send(404, 'text/plain', 'Not found.\n')
  }
  /** The body of a write that comes from this page, or the status and the reason of its refusal. */
  async function written(request: IncomingMessage, most = MOST_BODY): Promise<{ body: Record<string, unknown> } | [number, { refused: string }]> {
    const { origin, 'x-forwarded-host': name, 'content-type': type } = request.headers
    const text = await bodyOf(request, most)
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
    const { do: verb, number, head, shown } = found.body
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) return [400, { refused: '`number` is a positive whole number' }]
    const taken = verb === 'read' ? approve.read(number) : verb === 'take-back' && typeof head === 'string' ? approve.takeBack(number, head) : undefined
    if (taken === undefined && (verb !== 'merge' || typeof head !== 'string' || typeof shown !== 'string'))
      return [400, { refused: '`do` is `read`, `take-back` with a `head`, or `merge` with a `head` and what was `shown`' }]
    const state = taken ?? approve.merge(number, head as string, shown as string)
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
  if (guarded) guard(server, ownConnections(options.table ?? '/proc/net/tcp', process.getuid!()))
  return server
}

/** Closes a connection to a port that `own` does not answer for, before the server reads anything of it. */
function guard(server: Server, own: (socket: Socket) => Promise<boolean>): void {
  const [serve] = server.listeners('connection') as ((socket: Socket) => void)[]
  server.removeAllListeners('connection')
  server.on('connection', (socket: Socket) => {
    if (typeof server.address() === 'string') return serve!.call(server, socket)
    // Until the server takes it, nothing else hears that the other end is gone.
    const gone = () => {}
    socket.on('error', gone)
    void own(socket).then((yes) => {
      if (!yes || socket.destroyed) return socket.destroy()
      serve!.call(server, socket)
    })
  })
}
