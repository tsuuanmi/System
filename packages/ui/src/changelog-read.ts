/**
 * The dashboard's side of the Changelog: it starts `bin/changelog.ts`, which reads GitHub, and keeps the last good answer in
 * memory. Nobody waits for a read: each ask is answered at once with what is known.
 */
import { spawn } from 'node:child_process'
import type { Part, Release, Told } from './changelog.ts'

/** The repository of a Changelog by its name, `owner/name`, as the command, `--changelog` and the row take it. */
export const CHANGELOG_REPOSITORY = /^[A-Za-z\d][A-Za-z\d-]*\/(?!\.{1,2}$)[\w.-]+$/

/** A read that nobody asked for by itself begins this long after the one before began. */
const REGULAR_MS = 5 * 60_000
/** Only a command that does not keep its own limit, which is shorter, reaches this one. */
const READ_MS = 3 * 60_000

/** Between SIGTERM, on which `bin/changelog.ts` ends what it started in other groups, and SIGKILL. */
const GRACE_MS = 2000
/** The most the command may print. */
const OUTPUT = 1024 * 1024

/** The repository, and the command that reads it. */
interface Setup {
  repository: string
  command: [string, ...string[]]
  /** The whole environment of the command; without it, that of this process. */
  env?: NodeJS.ProcessEnv
}

interface Ran {
  out: string
  status: number | null
  unstarted?: true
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
 * Start the command. It leads a process group of its own, which is ended at the time limit, by `stop`, and when the command
 * itself has ended.
 */
function run({ command: [file, ...args], env }: Setup, ms: number, watch: Watch): { ran: Promise<Ran>; stop(why: string): void } {
  let stop: (why: string) => void = () => {}
  const ran = new Promise<Ran>((resolve) => {
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(file, args, { detached: true, stdio: ['ignore', 'pipe', 'ignore'], ...(env ? { env } : {}) })
    } catch {
      return resolve({ out: '', status: null, unstarted: true })
    }
    // Without the file descriptors for its pipe there are none.
    if (!child.stdout) return void child.on('error', () => resolve({ out: '', status: null, unstarted: true }))
    const group = child.pid
    if (group) watch(group, true)
    const out: Buffer[] = []
    let size = 0
    let stopped: string | undefined
    let unstarted = false
    let kill: NodeJS.Timeout | undefined
    let drain: NodeJS.Timeout | undefined
    // A process that left the group may hold the pipe open: it is closed, so it holds nothing up.
    const close = () => void child.stdout!.destroy()
    stop = (why) => {
      if (stopped !== undefined || !group) return
      stopped = why
      signal(group, 'SIGTERM')
      kill = setTimeout(() => {
        signal(group, 'SIGKILL')
        close()
      }, GRACE_MS)
    }
    const timer = setTimeout(() => stop(`the command did not answer within ${ms / 60_000} min`), ms)
    child.stdout!.on('data', (chunk: Buffer) => {
      if ((size += chunk.length) <= OUTPUT) out.push(chunk)
      else stop('the command said more than 1 MiB')
    })
    child.on('error', () => {
      if (!group) unstarted = true
    })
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
      resolve({
        out: size <= OUTPUT ? Buffer.concat(out).toString() : '',
        status,
        ...(unstarted ? { unstarted } : {}),
        ...(stopped === undefined ? {} : { stopped }),
      })
    })
  })
  return { ran, stop: (why) => stop(why) }
}

/** The object of the line the command answered, or why there is none. What it wrote as an error can hold a path or a login. */
function answerOf({ out, status, unstarted, stopped }: Ran): Record<string, unknown> | string {
  if (unstarted) return 'the command could not start'
  try {
    const found = JSON.parse(out) as Record<string, unknown> | null
    if (typeof found?.ok === 'boolean') return found
  } catch {}
  // Also when it was ended here: what it answered before that holds.
  if (stopped !== undefined) return stopped
  return out.trim()
    ? "the command's answer is not the one JSON line that was expected"
    : `the command ended without an answer (${status === null ? 'by a signal' : `status ${status}`})`
}

type Good = Told & { at: string }
/** What the page is told: the last good answer with the time its read began, why the last read failed, and whether one runs. */
export interface Shown extends Partial<Good> {
  repository: string
  failed?: string
  reading?: true
}

type Fields = Record<string, unknown>
const isText = (value: unknown): value is string => typeof value === 'string'
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const isTime = (value: unknown): value is string => isText(value) && /^\d{4}-\d\d-\d\dT/.test(value) && !Number.isNaN(Date.parse(value))
const isPull = (one: Fields) => isCount(one.number) && isText(one.url) && one.url.startsWith('https://github.com/')
const isPart = (one: Fields) =>
  (one.lines as Fields[]).every((line) => isPull(line) && isText(line.sentence) && isTime(line.time)) &&
  (one.inside as Fields[]).every((pull) => isPull(pull) && isText(pull.title))

/** The answer, when it is whole; one of another form can throw. */
function toldIn({ next, releases, older, unread }: Fields): Told | undefined {
  const fits =
    isPart(next as Fields) &&
    (releases as Fields[]).every((one) => isCount(one.number) && isText(one.commit) && /^[0-9a-f]{40}$/.test(one.commit) && isTime(one.time) && isPart(one)) &&
    isCount(older) &&
    isCount(unread)
  return fits ? { next: next as Part, releases: releases as Release[], older, unread } : undefined
}

export function changelogs(setup: Setup, { now = Date.now, watch = (() => {}) as Watch } = {}) {
  let good: Good | undefined
  let failed: string | undefined
  let began: number | undefined
  let reading: ReturnType<typeof run> | undefined
  let stopped = false

  const begin = () => {
    const at = (began = now())
    const one = (reading = run(setup, READ_MS, watch))
    void one.ran.then((ran) => {
      reading = undefined
      const found = answerOf(ran)
      failed = undefined
      if (typeof found === 'string') failed = found
      else if (!found.ok) failed = isText(found.reason) ? found.reason : 'the command gave no reason'
      else {
        let told: Told | undefined
        try {
          told = toldIn(found)
        } catch {}
        if (told) good = { ...told, at: new Date(at).toISOString() }
        else failed = "the command's answer is not a whole Changelog"
      }
    })
  }

  return {
    /** What is known. A read begins when the page wants one now, or when the last began five minutes ago; one runs at a time. */
    ask(wanted: boolean): Shown {
      const at = now()
      // A last read that is still to come says that the clock was set back.
      if (!reading && !stopped && (wanted || began === undefined || at < began || at - began >= REGULAR_MS)) begin()
      return { repository: setup.repository, ...good, ...(failed === undefined ? {} : { failed }), ...(reading ? { reading: true } : {}) }
    },
    /** End the read that runs, and begin no other. */
    async stop(): Promise<void> {
      stopped = true
      reading?.stop('the dashboard was stopped')
      await reading?.ran
    },
  }
}

export type Changelogs = ReturnType<typeof changelogs>
