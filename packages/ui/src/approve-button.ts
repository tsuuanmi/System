/**
 * The dashboard's side of an approval: it starts the operator's command, which reaches `bin/approve.ts`, writes one JSON
 * line to it and reads one back. A read or a merge is not held by a request of the browser: it goes on here, and what is
 * known of it is kept in memory. A merge is passed on only for a head that a read showed as one to approve, with the answer
 * and reasons of the gate that the pressed page showed. One merge runs at a time: a press waits for those due before it, and
 * one that the command says has only to wait is due again later. No time ends a press, and a file has those that have no end
 * yet, for the next start of the page. One page at a time has that file, by a lock that ends with its process: another page
 * offers no approval, and takes up those of the file when it gets the lock.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fsOf, literalsIn, replace, stringsIn, textOf } from './names.ts'

/** The one repository, and the command that reads and merges its pull requests: the operator's file, or what the row gives. */
export interface Setup {
  repository: string
  command: [string, ...string[]]
  /** The whole environment of the command; without it, that of this process. */
  env?: NodeJS.ProcessEnv
}

/** A repository by its name, `owner/name`. */
export const REPOSITORY = /^[\w.-]+\/[\w.-]+$/

export interface Read {
  title?: string
  head?: string
  url?: string
  answer?: 'merge' | 'ask' | 'not-yet'
  reasons?: string[]
  /** Of one that is open, stands for `answer` and `reasons`: a press of Merge gives it back, to say what was shown. */
  shown?: string
  /** It was no draft: a press then holds only while it is none. */
  ready?: true
  /** Of a pull request that is no longer open. `answer` and `reasons` beside it are for a page that knows no `closed`. */
  closed?: { merged: boolean; into: string; commit?: string }
  /** Why there is no answer. */
  failed?: string
}

/** What a press waits for: the merge of that number, a `dev` that is not red, what the gate misses, or only its next try. */
type Waits = number | 'dev' | 'gate' | 'again'

export interface Merge {
  head: string
  url: string
  waits?: Waits
  /** Absent while it waits or runs. */
  merged?: boolean | 'unknown'
  ok?: boolean
  reason?: string
  answer?: string
  reasons?: string[]
  /** Nothing was sent, since the gate gave what was not shown: `answer` and `reasons` are shown now. */
  unshown?: true
  /** With `unshown`, or while it waits: the pull request is no draft now. */
  ready?: true
  /** The command saw the comment that records the approval written. */
  recorded?: true
  /** When it ended. */
  ended?: string
  /** Given with a state: the end is over 30 minutes old. */
  old?: true
  /** Given with a state: why a new start would try this one again, though it is over. */
  unkept?: string
}

/** One press of Merge, and what of it is over. */
interface Press {
  number: number
  head: string
  url: string
  answer: 'merge' | 'ask'
  reasons: string[]
  ready?: true | undefined
  at: number
  /** How often this start of the page had an answer of the command. */
  asks: number
  /** Its merge was started, and no answer has said since that nothing was merged. */
  begun?: true | undefined
  again?: NodeJS.Timeout
  /** What the last answer said to wait for. */
  later?: Pick<Merge, 'waits' | 'reason' | 'reasons'>
  /** Of any answer. */
  recorded?: true | undefined
  end?: Omit<Merge, 'head' | 'url'> & { ended: string }
}

/** What every page that may approve is told, with ISO times: a press by when it was made and ended, a closed one by its read. */
export interface Told {
  presses: { number: number; head: string; url: string; at: string; state: 'waits' | 'runs' | 'merged' | 'not-merged' | 'not-known'; waits?: Waits; reason?: string; reasons?: string[]; ended?: string }[]
  closed: { number: number; url: string; at: string; merged: boolean; into: string; commit?: string }[]
  /** Why the file of the approvals that go on could not be read or written. */
  trouble?: string
}

export interface State {
  number: number
  reading?: true
  read?: Read
  merge?: Merge
}

const READ_MS = 11 * 60_000
const MERGE_MS = 35 * 60_000
/** How long a read's answer can be acted on, and the end of a merge is shown as of now. */
const GOOD_MS = 30 * 60_000
/** From an answer that says to wait to the next try: for the first `SOON` answers, and after them. */
const AGAIN_MS = 60_000
const SOON = 10
const LATER_MS = 10 * 60_000
/** Between two tries of a page to get the approvals that another page has. */
const TAKE_MS = 5000
/** Why a page offers no approval. */
const OTHER = 'another dashboard page of this Host home carries out the approvals, so this one offers none until that one has ended'
/** Between SIGTERM, on which `bin/approve.ts` ends what it started in other groups, and SIGKILL. */
const GRACE_MS = 2000
/** The most the command may print. */
const OUTPUT = 1024 * 1024

export function readSetup(path: string): Setup {
  const text = textOf(path)
  let file: unknown
  try {
    file = JSON.parse(text)
  } catch {
    throw new Error('it is not JSON')
  }
  if (literalsIn(text) !== stringsIn(file)) throw new Error('a key stands twice in it')
  if (typeof file !== 'object' || file === null || Array.isArray(file)) throw new Error('it is not an object')
  if (Object.keys(file).some((key) => key !== 'repository' && key !== 'command')) throw new Error('it has a field that is not repository or command')
  const { repository, command } = file as Record<string, unknown>
  if (typeof repository !== 'string' || !REPOSITORY.test(repository)) throw new Error('repository is not a text of the form owner/name')
  if (!Array.isArray(command) || !command.every((one) => typeof one === 'string' && !one.includes('\0')) || !command[0]) throw new Error('command is not a list of texts that starts with a program')
  return { repository, command: command as [string, ...string[]] }
}

interface Ran {
  out: string
  err: string
  status: number | null
  /** Why it was not started. */
  unstarted?: string
  /** Why it was ended here. */
  stopped?: string
}

/** Told of the process group of each command when it starts and when it has ended. */
export type Watch = (group: number, running: boolean) => void

const signal = (group: number, name: NodeJS.Signals) => {
  try {
    process.kill(-group, name)
  } catch {
    // Nothing of the group runs any more.
  }
}

/**
 * Start the command with one line on its input. It leads a process group of its own, which is ended at the time limit, by
 * `stop`, and when the command itself has ended.
 */
export function run({ command: [file, ...args], env }: Setup, line: string, ms: number, watch: Watch): { ran: Promise<Ran>; stop(why: string): void } {
  let stop: (why: string) => void = () => {}
  const ran = new Promise<Ran>((resolve) => {
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(file, args, { detached: true, stdio: 'pipe', ...(env ? { env } : {}) })
    } catch (error) {
      return resolve({ out: '', err: '', status: null, unstarted: (error as Error).message })
    }
    // Without the file descriptors for its pipes there are none, and the reason comes as an event.
    if (!child.stdout) return void child.on('error', (error) => resolve({ out: '', err: '', status: null, unstarted: error.message }))
    const group = child.pid
    if (group) watch(group, true)
    const out: Buffer[] = []
    let size = 0
    let err = ''
    let stopped: string | undefined
    let unstarted: string | undefined
    let kill: NodeJS.Timeout | undefined
    let drain: NodeJS.Timeout | undefined
    // A process that left the group may hold a pipe open: the pipes are closed, so it holds nothing up.
    const close = () => { child.stdout!.destroy(); child.stderr!.destroy() }
    stop = (why) => {
      if (stopped !== undefined || !group) return
      stopped = why
      signal(group, 'SIGTERM')
      kill = setTimeout(() => { signal(group, 'SIGKILL'); close() }, GRACE_MS)
    }
    const timer = setTimeout(() => stop(`the command did not answer within ${ms / 60_000} min`), ms)
    child.stdout!.on('data', (chunk: Buffer) => {
      if ((size += chunk.length) <= OUTPUT) out.push(chunk)
      else stop('the command said more than 1 MiB')
    })
    // The end of what it says of a failure.
    child.stderr!.on('data', (chunk: Buffer) => (err = (err + chunk.toString()).slice(-2000)))
    // A command that ends before it reads closes the pipe.
    child.stdin!.on('error', () => {})
    child.stdin!.end(`${line}\n`)
    child.on('error', (error) => { if (!group) unstarted = error.message })
    child.on('exit', () => {
      if (group) {
        signal(group, 'SIGKILL')
        watch(group, false)
      }
      drain = setTimeout(close, 1000)
    })
    child.on('close', (status) => {
      clearTimeout(timer)
      clearTimeout(kill)
      clearTimeout(drain)
      resolve({ out: size <= OUTPUT ? Buffer.concat(out).toString() : '', err: err.trim().replace(/\s+/g, ' ').slice(-300), status, ...(unstarted === undefined ? {} : { unstarted }), ...(stopped === undefined ? {} : { stopped }) })
    })
  })
  return { ran, stop: (why) => stop(why) }
}

/** The same answer with the same reasons, in any order, gives the same text. */
const shownOf = (answer: string, reasons: string[]): string => createHash('sha256').update(JSON.stringify([answer, [...reasons].sort()])).digest('hex')

const text = (value: unknown): value is string => typeof value === 'string'
const texts = (value: unknown): value is string[] => Array.isArray(value) && value.every(text)

/** The object of the line the command answered, or why there is none. */
export function answerOf({ out, err, status, unstarted, stopped }: Ran): Record<string, unknown> | string {
  if (unstarted !== undefined) return `the command could not start: ${unstarted}`
  try {
    const found = JSON.parse(out) as Record<string, unknown> | null
    if (typeof found?.ok === 'boolean') return found
  } catch {}
  // Also when it was ended here: what it answered before that holds.
  if (stopped !== undefined) return stopped
  const said = err ? `: ${err}` : ''
  return out.trim() ? `the command's answer is not the one JSON line that was expected${said}` : `the command ended without an answer (${status === null ? 'by a signal' : `status ${status}`})${said}`
}

function readIn(ran: Ran, number: number, repository: string): Read {
  const found = answerOf(ran)
  if (typeof found === 'string') return { failed: found }
  const { ok, title, head, url, answer, reasons, reason, ready } = found
  if (!ok) return { failed: text(reason) ? reason : 'the command gave no reason' }
  if (found.number !== number || !text(title) || !text(head) || !/^[0-9a-f]{40}$/.test(head) || !text(url) || !(answer === 'merge' || answer === 'ask' || answer === 'not-yet') || !texts(reasons)) return { failed: 'the command\'s answer is not one to this read' }
  // GitHub does not tell the cases of a name apart.
  if (url.toLowerCase() !== `https://github.com/${repository}/pull/${number}`.toLowerCase()) return { failed: `the command read ${url}, which is not pull request #${number} of ${repository}` }
  if (found.closed !== undefined) {
    const { merged, into, commit } = (found.closed ?? {}) as Record<string, unknown>
    if (answer !== 'not-yet' || typeof merged !== 'boolean' || !text(into) || !(commit === undefined || (text(commit) && /^[0-9a-f]{40}$/.test(commit)))) return { failed: 'the command\'s answer is not one to this read' }
    return { title, head, url, answer, reasons, closed: { merged, into, ...(commit === undefined ? {} : { commit }) } }
  }
  return { title, head, url, answer, reasons, shown: shownOf(answer, reasons), ...(ready === true ? { ready } : {}) }
}

/** `waits`: nothing was sent, and the same press can be tried again. */
function mergeIn(ran: Ran, number: number, head: string): Omit<Merge, 'head' | 'url'> {
  const found = answerOf(ran)
  // A command that never started has sent nothing, and does not say what an earlier one did.
  if (typeof found === 'string') return { ok: false, merged: 'unknown', reason: found, ...(ran.unstarted === undefined ? {} : { waits: 'again' }) }
  const { ok, merged, reason, answer, reasons, unshown, ready, recorded, later, red } = found
  if ((found.number !== undefined && found.number !== number) || (found.head !== undefined && found.head !== head)) return { ok: false, merged: 'unknown', reason: 'the command answered about another pull request or head' }
  if (merged !== true && merged !== false && merged !== 'unknown') return { ok: false, merged: 'unknown', reason: text(reason) ? reason : 'the command\'s answer does not say what happened' }
  return { ok: ok as boolean, merged, ...(text(reason) ? { reason } : {}), ...(text(answer) ? { answer } : {}), ...(texts(reasons) ? { reasons } : {}), ...(recorded === true ? { recorded } : {}), ...(ready === true ? { ready } : {}), ...(unshown === true && merged === false && (answer === 'merge' || answer === 'ask' || answer === 'not-yet') && texts(reasons) ? { unshown } : later === true && merged !== true ? { waits: red === true ? 'dev' : answer === 'not-yet' ? 'gate' : 'again' } : {}) }
}

const isHead = (value: unknown): value is string => text(value) && /^[0-9a-f]{40}$/.test(value)

/** The presses that the file holds; none when it is not there. */
function keptIn(path: string): Press[] {
  if (!existsSync(path)) return []
  let found: unknown
  try {
    // Only the page writes it, as long as the reasons that were shown.
    found = JSON.parse(textOf(path, Infinity))
  } catch (error) {
    // The parser's own message quotes the file.
    throw error instanceof SyntaxError ? new Error('it is not JSON') : error
  }
  const refuse = () => new Error('it is not a list of approvals')
  if (!Array.isArray(found)) throw refuse()
  return found.map((one: Record<string, unknown> | null) => {
    const { number, head, url, answer, reasons, ready, at, begun } = one ?? {}
    if (!Number.isSafeInteger(number) || !isHead(head) || !text(url) || !(answer === 'merge' || answer === 'ask') || !texts(reasons) || !text(at) || Number.isNaN(Date.parse(at))) throw refuse()
    return { number: number as number, head, url, answer, reasons, at: Date.parse(at), asks: 0, ...(ready === true ? { ready } : {}), ...(begun === true ? { begun } : {}) }
  })
}

/**
 * The lock at `path`, or nothing while another has it. SQLite takes it as a lock of the operating system, which goes when the
 * process ends, however it ends. No other code may open the file: closing it anywhere in this process would free the lock.
 */
function lockAt(path: string): DatabaseSync | undefined {
  let lock: DatabaseSync | undefined
  try {
    lock = new DatabaseSync(path)
    // Nothing is ever written, so no journal is kept beside the file.
    lock.exec('PRAGMA journal_mode = MEMORY; BEGIN EXCLUSIVE')
    return lock
  } catch (error) {
    lock?.close()
    // SQLITE_BUSY, in the low byte of each of its codes.
    if (((error as { errcode?: number }).errcode ?? 0) % 256 === 5) return undefined
    throw new Error(`their lock cannot be taken (${(error as Error).message})`)
  }
}

/** `file` keeps the presses that have no end yet; without it they end with this process. */
export function approvals(setup: Setup, { now = Date.now, readMs = READ_MS, mergeMs = MERGE_MS, watch = (() => {}) as Watch, file = undefined as string | undefined } = {}) {
  const { repository } = setup
  /** The last read of each number, what of it may be merged, and the press that its dialog shows. */
  const reads = new Map<number, { read?: Read; at?: number }>()
  const grants = new Map<number, { head: string; url: string; answer: 'merge' | 'ask'; reasons: string[]; ready?: true | undefined; shown: string; at: number }>()
  const merges = new Map<number, Press>()
  /** Every press in its order, until it is no longer told of. */
  let presses: Press[] = []
  /** Those that wait for nothing but their turn, the one that has done so longest first. */
  const due: Press[] = []
  /** What a read here found merged or closed. */
  const shut = new Map<number, { url: string; closed: NonNullable<Read['closed']>; at: number }>()
  /** The press whose merge runs. */
  let merging: Press | undefined
  const running = new Set<ReturnType<typeof run>>()
  let stopping: Promise<unknown> | undefined
  let ended = () => {}
  /** The last merge and what follows from its answer. */
  let going: Promise<void> | undefined
  /** Why the file could not be read at the start, and why the last write of it failed. */
  let trouble: string | undefined
  let unkept: string | undefined
  /** The presses that the file holds, and the next write of it after one that failed. */
  let held: Press[] = []
  let rewrite: NodeJS.Timeout | undefined
  /** The lock of the file, while this page has it, and whether another page had it at the last try. */
  let lock: DatabaseSync | undefined
  let other = false
  /** What the file holds for a page of another repository: written back as it is. */
  let foreign: Press[] = []
  /** When a press ended here without the lock, by its number and head: the file may still have it. */
  const over = new Map<string, number>()
  /** Whether this page has the file. When it gets it, it takes up the presses there beside its own. */
  const own = (path: string): boolean => {
    if (lock) return true
    fsOf(() => mkdirSync(dirname(path), { recursive: true, mode: 0o700 }))
    lock = lockAt(join(dirname(path), 'approvals.lock'))
    other = !lock
    if (!lock) return false
    try {
      const kept = keptIn(path)
      const here = ({ url, number }: Press) => url.toLowerCase() === `https://github.com/${repository}/pull/${number}`.toLowerCase()
      foreign = kept.filter((press) => !here(press))
      // One that waits here too is this page's, and one that ended here is over, unless it was approved again since.
      held = kept.filter((press) => here(press) && !presses.some(({ number, head, end }) => !end && number === press.number && head === press.head) && !(press.at <= (over.get(`${press.number} ${press.head}`) ?? -Infinity)))
    } catch (error) {
      trouble = `The approvals that waited before the last start of the dashboard could not be read: ${(error as Error).message}. Press again for each that is not merged.`
    }
    presses = [...held, ...presses]
    for (const press of held) {
      // Of two heads both wait, and the dialog has the one approved last.
      const mine = merges.get(press.number)
      if (!mine || mine.end || mine.at < press.at) merges.set(press.number, press)
      due.push(press)
    }
    return true
  }
  /**
   * Write the presses that have no end, or with `write` false only get the file. A failure stops no merge: it is told, and the
   * file is written again until that goes well.
   */
  const keep = (write = true) => {
    if (file === undefined) return
    clearTimeout(rewrite)
    try {
      if (own(file)) {
        const left = presses.filter(({ end }) => !end)
        const going = [...foreign, ...left].map(({ number, head, url, answer, reasons, ready, at, begun }) => ({ number, head, url, answer, reasons, ready, at: new Date(at).toISOString(), begun }))
        if (write) {
          fsOf(() => {
            mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
            replace(file, `${JSON.stringify(going)}\n`)
          })
          held = left
        }
        unkept = undefined
        return
      }
      if (presses.some(({ end }) => !end)) throw new Error(OTHER)
      unkept = undefined
    } catch (error) {
      unkept = `could not be written: ${(error as Error).message}. It is tried again each minute.`
    }
    rewrite = setTimeout(() => { keep(); next() }, unkept === undefined ? TAKE_MS : AGAIN_MS).unref()
  }
  const unkeptSays = () => {
    const again = held.filter(({ end }) => end).map(({ number }) => `PR ${number}`)
    const unread = lock || other ? '' : ' Until then those that the file holds from before are neither shown nor carried out.'
    return `The approvals that wait ${unkept} ${again.length ? `A page that starts or takes over before that would try again what is over: the approval of ${again.join(', ')}.` : 'When a page starts or takes over before that, look at each of them.'}${unread}`
  }

  const start = (line: object, ms: number) => {
    const one = run(setup, JSON.stringify(line), ms, watch)
    running.add(one)
    return one.ran.finally(() => running.delete(one))
  }

  /** Let a merge be pressed for what a read, or the refusal of a merge, now shows. */
  const grant = (number: number, { head, url, answer, reasons, ready, shown }: Read) => {
    if (answer === 'merge' || answer === 'ask') grants.set(number, { head: head!, url: url!, answer, reasons: reasons!, ready, shown: shown!, at: now() })
  }

  const recent = (at: number) => now() - at <= GOOD_MS
  const waits = (press: Press): NonNullable<Press['later']> =>
    press === merging ? {} : due.includes(press) ? (merging ? { waits: merging.number } : { waits: 'again', ...(other ? { reason: OTHER } : {}) }) : press.later ?? {}
  const mergeOf = (press: Press): Merge => {
    const { head, url, end } = press
    const again = unkept !== undefined && end && held.includes(press)
    return { head, url, ...(end ?? waits(press)), ...(end && !recent(Date.parse(end.ended)) ? { old: true } : {}), ...(again ? { unkept: `Its end ${unkept} A page that starts or takes over before that would try this approval again.` } : {}) }
  }

  const state = (number: number): State => {
    const { read, at } = reads.get(number) ?? {}
    const press = merges.get(number)
    const reading = reads.has(number) && !read
    return { number, ...(reading ? { reading } : {}), ...(read && recent(at!) ? { read } : {}), ...(press ? { merge: mergeOf(press) } : {}) }
  }

  const finish = (press: Press, end: Omit<Merge, 'head' | 'url'>) => {
    clearTimeout(press.again)
    press.end = { ...end, ...(press.recorded ? { recorded: true } : {}), ended: new Date(now()).toISOString() }
    if (file !== undefined && !lock) over.set(`${press.number} ${press.head}`, now())
    keep()
  }

  /** Start the merge of the press that has been due longest; none while another page has the file. */
  const next = (): void => {
    if (merging || stopping) return
    const press = due.shift()
    if (!press) return
    if (press.end) return next()
    merging = press
    const { number, head, answer, reasons, ready, begun } = press
    press.begun = true
    keep()
    // Seen by `keep`, which tries for the file again.
    if (other) {
      merging = undefined
      press.begun = begun
      return void due.unshift(press)
    }
    going = start({ do: 'merge', number, head, answer, reasons, ready, pressed: new Date(press.at).toISOString() }, mergeMs).then((ran) => {
      const { waits: on, ...end } = mergeIn(ran, number, head)
      merging = undefined
      press.asks++
      press.recorded ??= end.recorded
      if (on) {
        // This try sent nothing; what one before a stop did is known only when the pull request was read.
        press.begun = end.merged === false ? undefined : begun
        press.ready ??= end.ready
        keep()
        press.later = { waits: on, ...(end.reason === undefined ? {} : { reason: end.reason }), ...(on === 'gate' && end.reasons ? { reasons: end.reasons } : {}) }
        if (!stopping) press.again = setTimeout(() => { due.push(press); next() }, press.asks <= SOON ? AGAIN_MS : LATER_MS).unref()
      } else if (!stopping || end.merged !== 'unknown') {
        finish(press, end)
        const before = reads.get(number)?.read
        // After a new start there is no read to say it of.
        if (end.unshown && before) {
          const read: Read = { ...before, answer: end.answer as Read['answer'] & string, reasons: end.reasons!, shown: shownOf(end.answer!, end.reasons!), ...(end.ready ? { ready: true } : {}) }
          reads.set(number, { read, at: now() })
          grant(number, read)
        }
        if (!stopping) ended()
      } else {
        // Ended with the page, so what became of it is not known: the file still has it, and the next start tries it again.
        press.end = { ...end, ended: new Date(now()).toISOString() }
      }
      next()
    })
  }

  keep(false)

  return {
    /**
     * That of the approvals this page offers: none, as a text that names no repository, while another page has them. With
     * presses of its own that wait it is named, since the browser offers only there to take one back.
     */
    get repository() { return other && presses.every(({ end }) => end) ? '' : repository },
    state,
    /** Go on with the presses that the file held. */
    start: next,
    /** Every press that waits, runs or ended in the last 30 minutes, and what the reads of that time found closed. */
    told(): Told {
      presses = presses.filter(({ end }) => !end || recent(Date.parse(end.ended)))
      return {
        presses: presses.map((press) => {
          const { number, head, url, at, end } = press
          const { waits: on, reason, reasons }: NonNullable<Press['later']> = end ? { ...(end.reason === undefined ? {} : { reason: end.reason }) } : waits(press)
          const state = end ? (end.merged === 'unknown' ? 'not-known' : end.merged ? 'merged' : 'not-merged') : on === undefined ? 'runs' : 'waits'
          return { number, head, url, at: new Date(at).toISOString(), state, ...(on === undefined ? {} : { waits: on }), ...(reason === undefined ? {} : { reason }), ...(reasons ? { reasons } : {}), ...(end ? { ended: end.ended } : {}) }
        }),
        closed: [...shut].filter(([, { at }]) => recent(at)).map(([number, { url, closed, at }]) => ({ number, url, at: new Date(at).toISOString(), ...closed })),
        ...(other || trouble || unkept ? { trouble: [other && `A${OTHER.slice(1)}.`, trouble, unkept && unkeptSays()].filter(Boolean).join(' ') } : {}),
      }
    },
    /** Call `listener` when a merge has ended, however it did. */
    onEnd(listener: () => void) {
      ended = listener
    },
    /** The state with the read that runs, or why this page starts none. */
    read(number: number): State | string {
      if (other) return OTHER
      const under = reads.has(number) && !reads.get(number)!.read
      const press = merges.get(number)
      if (stopping || under || (press && !press.end)) return state(number)
      const entry: { read?: Read; at?: number } = {}
      reads.set(number, entry)
      grants.delete(number)
      merges.delete(number)
      void start({ do: 'read', number }, readMs).then((ran) => {
        const read = readIn(ran, number, repository)
        const at = now()
        Object.assign(entry, { read, at })
        if (read.closed) shut.set(number, { url: read.url!, closed: read.closed, at })
        else if (!read.failed) shut.delete(number)
        grant(number, read)
      })
      return state(number)
    },
    /** The state with the merge that waits, runs or ran, or why the press was not taken. */
    merge(number: number, head: string, shown: string): State | string {
      // A second press, of this page or another, is answered with the first.
      const before = merges.get(number)
      if (before?.head === head && !grants.has(number)) return state(number)
      if (stopping) return 'the dashboard is stopping'
      if (other) return OTHER
      const granted = grants.get(number)
      if (granted?.head !== head || !recent(granted.at)) return 'no read of the last 30 minutes showed this head as one to approve: read it again'
      // Another page, or a later read, can have shown something else than the pressed page did.
      if (granted.shown !== shown) return 'another read of this pull request gave another answer: look at what is shown now'
      grants.delete(number)
      const { url, answer, reasons, ready } = granted
      const press: Press = { number, head, url, answer, reasons, ready, at: now(), asks: 0 }
      merges.set(number, press)
      presses.push(press)
      due.push(press)
      keep()
      next()
      return state(number)
    },
    /** Send nothing more for an approval that waits: the state with its end, or why it was not taken back. */
    takeBack(number: number, head: string): State | string {
      const press = merges.get(number)
      if (!press || press.end || press.head !== head) return 'no approval of this head waits'
      if (stopping) return 'the dashboard is stopping'
      if (press === merging) return 'its merge runs already, so it cannot be taken back'
      const had = lock
      finish(press, press.begun ? { ok: false, merged: 'unknown', reason: 'the approval was taken back, but its merge had begun before the dashboard was started again' } : { ok: false, merged: false, reason: 'the approval was taken back' })
      // The write may have got the file, and with it what waits there.
      if (!had) next()
      return state(number)
    },
    /**
     * End what runs, and send nothing more. The file has what has no end yet: it is written once more where the last write
     * failed, and then another page may have it.
     */
    stop(): Promise<unknown> {
      if (!stopping && unkept !== undefined) keep()
      return stopping ??= Promise.all([...running].map((one) => (one.stop('the dashboard was stopped'), one.ran))).then(() => going).then(() => {
        clearTimeout(rewrite)
        lock?.close()
      })
    },
  }
}

export type Approvals = ReturnType<typeof approvals>
