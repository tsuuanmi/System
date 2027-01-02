/**
 * The server of the dashboard: the page and the view it shows. It asks System for no change, and keeps
 * the last good view in memory. It writes in two cases: it stores the login of a website Account that the
 * website took, when it was given `logins`, and keeps what the operator answers on research as a file, when it was given
 * `feedback` with `schedules`. It takes either only with a login to allow and a Unix socket or, on Linux, a port:
 * with a login to allow, a port there answers only connections of the page's own user. `bin/ui.ts` gives it these on a port only for the row, which
 * does so with `serve` alone: the address of a port run by hand can stay when the page has ended. The command starts no socket without a login
 * to allow. With a path, which the row gives with `serve`, only what is
 * asked under it is answered.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { Socket } from 'node:net'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import type { Result } from '@system/api'
import { readLearning } from '@system/research/learning'
import { TOO_LONG, type FeedbackPresses } from './feedback.ts'
import type { Logins } from './logins.ts'
import { HOME_SCREEN } from './icons.ts'
import { readNames } from './names.ts'
import { readPage } from './page.ts'
import { ownConnections } from './peer.ts'
import { readOperations } from './operations.ts'
import { read, readAnswer, readRuns, readWorks, type Session } from './read.ts'
import { createQuestions } from './questions.ts'
import { lay, type Rows } from './runs.ts'
import type { Schedules } from './schedules.ts'
import type { View } from './view.ts'

export interface Options {
  /** A new route to the Host, for one read. */
  open(): Session
  /** The one Tailscale login that is answered; without it only requests to this machine by its own name are. */
  allow?: string
  /** With it, only a request under `/<path>/` is answered, as the request for what follows it. */
  path?: string
  /** The operator's names file, read with every read, and for every view. */
  names?: string
  /** The Schedules of the page's own Host home, which it shows. */
  schedules?: Schedules
  /** Checks a pasted login of a website Account and stores it. */
  logins?: Logins
  /** Keeps what the operator answers on research; only with `schedules`, which shows it. */
  feedback?: FeedbackPresses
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
/** What runs is read by itself when an ask comes this long after it was last read, or tried. Under the minute after which the page asks again, so that an ask that comes a little early reads it too. */
const RUNS_MS = 45_000
/** The most Works of a task one answer holds. */
const WORKS = 50
/** A text of at most this many characters goes as it is: compressed it is hardly shorter. */
const SHORT = 1000
/** A pasted login can be a whole request, or the list of every cookie of a site. */
const MOST_LOGIN = 256 * 1024
/** While a new login waits for the word of the Host, its view is read this often: a refusal rests the Account for ten minutes or more, and tells nothing afterwards. */
const LOOK_MS = 5 * 60_000

/** The last good view, with what runs by a later short read, and why the last read of each kind failed. */
function keeper({ open, names, now = Date.now, readMs }: Options) {
  /** `turn` numbers the reads as they begin: of two, the one that began later says what runs. */
  let turn = 0
  let good: { view: View; began: number; turn: number } | undefined
  let runs: { rows: Rows; at: string; turn: number } | undefined
  let runsFailed: { why: string; turn: number } | undefined
  /** `good` with `runs` laid over it. */
  let shown: View | undefined
  /** The read that said last what runs, or the last short one that began. */
  let looked = { at: -Infinity, turn: 0 }
  let looking: Promise<void> | undefined
  let error: string | undefined
  let began: number | undefined
  /** When the last read that ended failed; nothing after a good one. */
  let failedAt: number | undefined
  let reading: Promise<void> | undefined
  /** The logins stored so far. */
  let writes = 0
  const join = () => {
    if (runs && runs.turn < good!.turn) runs = undefined
    if (runsFailed && runsFailed.turn < good!.turn) runsFailed = undefined
    shown = runs ? lay(good!.view, runs.rows) : good!.view
  }
  const begin = () => {
    const at = (began = now())
    const after = writes
    const mine = ++turn
    reading = (async () => read(open(), readMs, names))()
      .then(
        (view) => {
          good = { view, began: after === writes ? at : -Infinity, turn: mine }
          error = failedAt = undefined
          if (looked.turn < mine) looked = { at, turn: mine }
          join()
        },
        (failure: Error) => {
          error = failure.message
          failedAt = after === writes ? now() : undefined
        },
      )
      .finally(() => {
        reading = undefined
      })
  }
  /** Reads what runs alone, for the view that is there. */
  const look = () => {
    const at = now()
    const mine = ++turn
    looked = { at, turn: mine }
    looking = (async () => readRuns(open(), good!.view, readMs))()
      .then(
        (rows) => {
          runs = { rows, at: new Date(at).toISOString(), turn: mine }
          runsFailed = undefined
        },
        (failure: Error) => {
          runsFailed = { why: failure.message, turn: mine }
        },
      )
      .then(join)
      .finally(() => {
        looking = undefined
      })
  }
  /**
   * The last good view, at once: a read that is wanted goes on, and `reading` says so. Without a view the read is waited for.
   * A read that began before a write does not show it, so the next ask begins another. Where no whole read is due, and for
   * an ask of `runs`, which begins none while there is a view, what runs is read by itself when that is due, and waited for.
   */
  const view = async (
    asked?: 'refresh' | 'open' | 'runs',
  ): Promise<Partial<View> & { runsAt?: string | undefined; runsFailed?: string; error?: string; reading?: true }> => {
    const at = now()
    // A time before that of the last read says that the clock was set back: how long ago it was is not known.
    const past = (since: number, ms: number) => at < since || at - since >= ms
    const old = !good || past(good.began, STALE_MS)
    const due = asked === 'open' || (asked !== 'runs' && old)
    const wanted = asked === 'refresh' || !good || (due && (failedAt === undefined || past(failedAt, RETRY_MS)))
    const begins = !reading && wanted && (began === undefined || past(began, FLOOR_MS))
    if (begins) begin()
    if (!good) await reading
    else if (!begins) {
      if (!looking && (asked === 'runs' || !old) && past(looked.at, RUNS_MS)) look()
      await looking
    }
    return {
      ...shown,
      ...(shown && { runsAt: runs?.at ?? shown.at }),
      ...(runsFailed && { runsFailed: runsFailed.why }),
      ...(error === undefined ? {} : { error }),
      ...(good && reading ? { reading: true as const } : {}),
    }
  }
  const details = new Map<string, ReturnType<typeof readWorks>>()
  /**
   * Those of the Works named in `works`, at most `WORKS`, that the last good view lists for a task; none for any other
   * query. Presses that ask for the same Works while they are read share that read.
   */
  const item = async (query: string | undefined) => {
    const params = new URLSearchParams(query)
    const named = new Set(params.get('works')?.split(',').filter(Boolean))
    if ([...params.keys()].some((key) => !['works', 'project', 'item'].includes(key)) || !named.size || named.size > WORKS) return
    if (!good) await view()
    // Without a view it is not known whether the task is listed.
    if (!shown) return { failed: error ?? 'System was not read' }
    const task = shown.tasks.find((one) => one.project === params.get('project') && one.id === params.get('item'))
    if (!task) return
    const asked = (task.works ?? []).filter(({ id }) => named.has(id))
    const key = asked.map(({ id }) => id).join()
    let works = details.get(key)
    if (!works && asked.length)
      details.set(key, (works = readWorks(open(), asked, shown.worksNext, readMs, shown.unconfirmed).finally(() => details.delete(key))))
    try {
      return { works: (await works) ?? [] }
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
  // After a login was stored the next ask reads System again, however soon.
  const written = () => {
    writes++
    began = failedAt = undefined
    if (good) good.began = -Infinity
  }
  /** The Accounts are those of the last good view. */
  return Object.assign(view, { accounts: () => good?.view.accounts, results: () => good?.view.results ?? [], item, answer, written })
}

/**
 * The view with what the names file holds now of its Accounts, so that an edit shows before the next read of
 * System, also when the file was refused at that read. A file that cannot be taken leaves the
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
  const named = accounts.map((account) => ({ ...account, email: names.result.get(account.ref)?.email }))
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

/** The coding that makes a text shorter for this client, the best first; none where it names neither or refuses both. */
function codingOf({ headers }: IncomingMessage): 'br' | 'gzip' | undefined {
  const named = String(headers['accept-encoding'] ?? '')
    .toLowerCase()
    .split(',')
  const taken = named.flatMap((one) => {
    const [name, ...parameters] = one.split(';').map((part) => part.trim())
    const weight = parameters.find((part) => part.startsWith('q='))
    return weight === undefined || Number(weight.slice(2)) > 0 ? [name] : []
  })
  return (['br', 'gzip'] as const).find((one) => taken.includes(one))
}

/** A text in that coding, at a quality that is fast, for it is sent once. */
const shorter = (text: string, coding: 'br' | 'gzip') =>
  coding === 'br' ? brotliCompressSync(text, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }) : gzipSync(text)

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
const ROUTES = ['/', '/view.json', '/item.json', '/answer.json', '/login', '/feedback', ...HOME_SCREEN.keys()]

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
      const text = typeof body === 'string' ? body : undefined
      const coding = text !== undefined && text.length > SHORT ? codingOf(request) : undefined
      response.writeHead(status, {
        'content-type': type === 'image/png' ? type : `${type}; charset=utf-8`,
        'content-security-policy': policy,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        ...(text !== undefined && { vary: 'accept-encoding' }),
        ...(coding && { 'content-encoding': coding }),
      })
      response.end(coding ? shorter(text!, coding) : body)
    }
    // Without this an exception would end the process. Its message can hold a line of a file.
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
    const json = ([status, body]: [number, object]) => send(status, 'application/json', JSON.stringify(body))
    const logins = mayWrite() ? options.logins : undefined
    if (logins && request.method === 'POST' && path === '/login') {
      const found = await written(request, 'That text is too long: copy the cookie alone.')
      if (Array.isArray(found)) return json(found)
      const pressed = await logins.press(found.body, workersNow)
      if (pressed[0] === 200) view.written()
      return json(pressed)
    }
    const feedback = mayWrite() && options.schedules ? options.feedback : undefined
    if (feedback && request.method === 'POST' && path === '/feedback') {
      const found = await written(request, TOO_LONG)
      if (Array.isArray(found)) return json(found)
      const [status, answer] = await feedback.press(found.body, topicsNamed)
      return json([status, 'learning' in answer ? { ...answers(answer), order: answer.order } : answer])
    }
    if (request.method !== 'GET') return send(405, 'text/plain', 'This page only reads.\n')
    if (path === '/') return send(200, 'text/html', page)
    const file = HOME_SCREEN.get(path!)
    if (file) return send(200, ...file())
    if (path === '/view.json') {
      const params = new URLSearchParams(query)
      const { error, reading, runsAt, ...answer } = await view((['refresh', 'open', 'runs'] as const).find((one) => params.has(one)))
      const signed = logins ? { ...logins.shown(answer), logins: token } : answer
      const labelled = options.names === undefined ? signed : await relabelled(signed, options.names)
      const scheduled = options.schedules
        ? {
            ...labelled,
            settings: { ...options.schedules.view(), turns: await questions!.turns(answer.holdAt ?? 0) },
            ...(feedback ? answers(feedback.shown()) : { learning: readLearning(options.schedules.home) }),
            operations: readOperations(options.schedules.home),
          }
        : labelled
      // A page that holds this very view is told only what is beside it, when what runs was read too where that was later.
      const tag = answer.at && createHash('sha256').update(JSON.stringify(scheduled)).digest('base64url').slice(0, 16)
      const held = tag && params.get('have') === tag
      return json([
        200,
        {
          ...(held ? {} : scheduled),
          ...(held && runsAt === answer.at ? {} : { runsAt }),
          tag,
          error,
          reading,
        },
      ])
    }
    const route = path === '/item.json' ? view.item : path === '/answer.json' ? view.answer : undefined
    if (route) {
      const answer = await route(query)
      if (answer) return send(200, 'application/json', JSON.stringify(answer))
    }
    send(404, 'text/plain', 'Not found.\n')
  }
  const answers = ({ learning, feedback }: ReturnType<FeedbackPresses['shown']>) => ({ learning, feedback: { token, ...feedback } })
  /** The Topics, as `<project>/<topic>`, that the page has only from an answer of the last good view or from a Schedule. */
  async function topicsNamed(): Promise<Set<string>> {
    const turns = new Map((await questions!.turns(0)).map((turn) => [turn.name, turn]))
    const ofSchedules = options.schedules!.view().entries.flatMap(({ name, project }) => {
      const turn = turns.get(name)
      const topics = turn && 'questions' in turn ? [...turn.questions, ...turn.refused].map((one) => one.topic) : []
      return (topics.length ? topics : [name]).map((topic) => `${project}/${topic}`)
    })
    return new Set([...ofSchedules, ...view.results().map(({ project, topic }) => `${project}/${topic}`)])
  }
  /** The body of a write that comes from this page, or the status and the reason of its refusal. */
  async function written(request: IncomingMessage, tooLong: string): Promise<{ body: Record<string, unknown> } | [number, { refused: string }]> {
    const { origin, 'x-forwarded-host': name, 'content-type': type } = request.headers
    const text = await bodyOf(request, MOST_LOGIN)
    // `tailscale serve` gives the page an HTTPS address. To a socket it sends `Host: localhost`, and the name that was
    // asked for in `X-Forwarded-Host`, which it sets itself over anything a client sent.
    if (name === undefined || origin !== `https://${name}`) return [403, { refused: 'the request is not from this page' }]
    // A form of another site can send text, not JSON.
    if (type?.split(';')[0]!.trim() !== 'application/json') return [400, { refused: 'the request is not a short JSON one' }]
    if (text === undefined) return [400, { refused: tooLong }]
    let body: Record<string, unknown> | null
    try {
      body = JSON.parse(text) as typeof body
    } catch {
      return [400, { refused: 'the request is not a short JSON one' }]
    }
    if (typeof body?.token !== 'string' || !same(body.token, token)) return [403, { refused: 'this page was started again since it was read: try once more' }]
    return { body }
  }
  /** The Workers as the Host has them now, or as they were read last where it does not say. */
  async function workersNow() {
    const session = options.open()
    let timer: NodeJS.Timeout | undefined
    try {
      const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error('no answer')), 5_000)))
      return ((await Promise.race([session.ask('worker.list', {}), late])) as Result<'worker.list'>).workers
    } catch {
      return (view.accounts() ?? []).map(({ ref, rest }) => ({
        ref,
        state: rest === undefined ? 'blind' : 'signed-out',
        ...(rest && rest !== 'blocked' ? { until: rest } : {}),
      }))
    } finally {
      clearTimeout(timer)
      await session.close()
    }
  }
  if (options.logins) {
    const { logins } = options
    const looks = setInterval(() => {
      if (logins.waits()) void view().then(({ error: _, reading: __, ...answer }) => logins.shown(answer))
    }, LOOK_MS).unref()
    server.on('close', () => clearInterval(looks))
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
