/**
 * The dashboard's side of an approval: it starts the operator's command, which reaches `bin/approve.ts`, writes one JSON
 * line to it and reads one back. A read or a merge is not held by a request of the browser: it goes on here, and what is
 * known of it is kept in memory. A merge is passed on only for a head that a read of this start showed as one to approve,
 * with the answer and reasons of the gate that the pressed page showed.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { literalsIn, stringsIn, textOf } from './names.ts'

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
  /** Of a pull request that is no longer open. `answer` and `reasons` beside it are for a page that knows no `closed`. */
  closed?: { merged: boolean; into: string; commit?: string }
  /** Why there is no answer. */
  failed?: string
}

export interface Merge {
  head: string
  url: string
  /** Absent while it runs. */
  merged?: boolean | 'unknown'
  ok?: boolean
  reason?: string
  answer?: string
  reasons?: string[]
  /** Nothing was sent, since the gate gave what was not shown: `answer` and `reasons` are shown now. */
  unshown?: true
  /** The command saw the comment that records the approval written. */
  recorded?: true
  /** When it ended. */
  ended?: string
  /** Given with a state: the end is over 30 minutes old. */
  old?: true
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
function run({ command: [file, ...args], env }: Setup, line: string, ms: number, watch: Watch): { ran: Promise<Ran>; stop(why: string): void } {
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
function answerOf({ out, err, status, unstarted, stopped }: Ran): Record<string, unknown> | string {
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
  const { ok, title, head, url, answer, reasons, reason } = found
  if (!ok) return { failed: text(reason) ? reason : 'the command gave no reason' }
  if (found.number !== number || !text(title) || !text(head) || !/^[0-9a-f]{40}$/.test(head) || !text(url) || !(answer === 'merge' || answer === 'ask' || answer === 'not-yet') || !texts(reasons)) return { failed: 'the command\'s answer is not one to this read' }
  // GitHub does not tell the cases of a name apart.
  if (url.toLowerCase() !== `https://github.com/${repository}/pull/${number}`.toLowerCase()) return { failed: `the command read ${url}, which is not pull request #${number} of ${repository}` }
  if (found.closed !== undefined) {
    const { merged, into, commit } = (found.closed ?? {}) as Record<string, unknown>
    if (answer !== 'not-yet' || typeof merged !== 'boolean' || !text(into) || !(commit === undefined || (text(commit) && /^[0-9a-f]{40}$/.test(commit)))) return { failed: 'the command\'s answer is not one to this read' }
    return { title, head, url, answer, reasons, closed: { merged, into, ...(commit === undefined ? {} : { commit }) } }
  }
  return { title, head, url, answer, reasons, shown: shownOf(answer, reasons) }
}

function mergeIn(ran: Ran, number: number, head: string): Omit<Merge, 'head' | 'url'> {
  const found = answerOf(ran)
  // A command that never started has merged nothing.
  if (typeof found === 'string') return { ok: false, merged: ran.unstarted === undefined ? 'unknown' : false, reason: found }
  const { ok, merged, reason, answer, reasons, unshown, recorded } = found
  if ((found.number !== undefined && found.number !== number) || (found.head !== undefined && found.head !== head)) return { ok: false, merged: 'unknown', reason: 'the command answered about another pull request or head' }
  if (merged !== true && merged !== false && merged !== 'unknown') return { ok: false, merged: 'unknown', reason: text(reason) ? reason : 'the command\'s answer does not say what happened' }
  return { ok: ok as boolean, merged, ...(text(reason) ? { reason } : {}), ...(text(answer) ? { answer } : {}), ...(texts(reasons) ? { reasons } : {}), ...(recorded === true ? { recorded } : {}), ...(unshown === true && merged === false && (answer === 'merge' || answer === 'ask') && texts(reasons) ? { unshown } : {}) }
}

export function approvals(setup: Setup, { now = Date.now, readMs = READ_MS, mergeMs = MERGE_MS, watch = (() => {}) as Watch } = {}) {
  const { repository } = setup
  /** The last read of each number, what of it may be merged, and the last merge of each. */
  const reads = new Map<number, { read?: Read; at?: number }>()
  const grants = new Map<number, { head: string; url: string; answer: 'merge' | 'ask'; reasons: string[]; shown: string; at: number }>()
  const merges = new Map<number, Merge>()
  let merging: number | undefined
  const running = new Set<ReturnType<typeof run>>()
  let stopping: Promise<unknown> | undefined

  const start = (line: object, ms: number) => {
    const one = run(setup, JSON.stringify(line), ms, watch)
    running.add(one)
    return one.ran.finally(() => running.delete(one))
  }

  /** Let a merge be pressed for what a read, or the refusal of a merge, now shows. */
  const grant = (number: number, { head, url, answer, reasons, shown }: Read) => {
    if (answer === 'merge' || answer === 'ask') grants.set(number, { head: head!, url: url!, answer, reasons: reasons!, shown: shown!, at: now() })
  }

  const state = (number: number): State => {
    const { read, at } = reads.get(number) ?? {}
    const merge = merges.get(number)
    const reading = reads.has(number) && !read
    const old = merge?.ended !== undefined && now() - Date.parse(merge.ended) > GOOD_MS
    return { number, ...(reading ? { reading } : {}), ...(read && now() - at! <= GOOD_MS ? { read } : {}), ...(merge ? { merge: old ? { ...merge, old } : merge } : {}) }
  }

  return {
    repository,
    state,
    read(number: number): State {
      const under = reads.has(number) && !reads.get(number)!.read
      if (stopping || under || merging === number) return state(number)
      const entry: { read?: Read; at?: number } = {}
      reads.set(number, entry)
      grants.delete(number)
      merges.delete(number)
      void start({ do: 'read', number }, readMs).then((ran) => {
        const read = readIn(ran, number, repository)
        Object.assign(entry, { read, at: now() })
        grant(number, read)
      })
      return state(number)
    },
    /** The state with the merge that runs or ran, or why none was started. */
    merge(number: number, head: string, shown: string): State | string {
      // A second press, of this page or another, is answered with the first.
      const before = merges.get(number)
      if (before?.head === head && !grants.has(number)) return state(number)
      if (merging !== undefined) return `another merge is under way, of pull request #${merging}`
      if (stopping) return 'the dashboard is stopping'
      const granted = grants.get(number)
      if (granted?.head !== head || now() - granted.at > GOOD_MS) return 'no read of the last 30 minutes showed this head as one to approve: read it again'
      // Another page, or a later read, can have shown something else than the pressed page did.
      if (granted.shown !== shown) return 'another read of this pull request gave another answer: look at what is shown now'
      grants.delete(number)
      merging = number
      const merge: Merge = { head, url: granted.url }
      merges.set(number, merge)
      void start({ do: 'merge', number, head, answer: granted.answer, reasons: granted.reasons }, mergeMs).then((ran) => {
        const end = mergeIn(ran, number, head)
        merges.set(number, { ...merge, ...end, ended: new Date(now()).toISOString() })
        if (end.unshown) {
          const read: Read = { ...reads.get(number)!.read!, answer: end.answer as 'merge' | 'ask', reasons: end.reasons!, shown: shownOf(end.answer!, end.reasons!) }
          reads.set(number, { read, at: now() })
          grant(number, read)
        }
        merging = undefined
      })
      return state(number)
    },
    /** End what runs. */
    stop(): Promise<unknown> {
      return (stopping ??= Promise.all([...running].map((one) => (one.stop('the dashboard was stopped'), one.ran))))
    },
  }
}

export type Approvals = ReturnType<typeof approvals>
