/** What the program starts: the gate, `gh` and `git` as processes, which end with it, and the lock that one merge at a time holds. */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:net'

export const BASE = 'dev'
const CHECK = 'check'
/** The states of a run that GitHub will still end. */
const GOING = ['queued', 'in_progress', 'waiting', 'requested', 'pending']
/** The most a program may print. */
const OUTPUT = 4 * 1024 * 1024
const SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const

export interface Setup {
  checkout: string
  gate: string
  seconds: (step: 'git' | 'gh' | 'gate') => number
}

/** Where the program is, for a stop halfway: `at` is the pull request. */
export interface Progress {
  step: string
  at?: number
}

/** The process groups that run now. Each program leads a group of its own, so what it starts in that group ends with it. */
const groups = new Set<number>()
function end(group: number): void {
  try {
    process.kill(-group, 'SIGKILL')
  } catch {
    // Nothing of the group runs any more.
  }
}

/** What this process started ends with it. A signal is told, by its name, and ends it. */
export function endTogether(tell: (signal: string) => void): void {
  process.on('exit', () => groups.forEach(end))
  for (const signal of SIGNALS)
    process.on(signal, () => {
      tell(signal)
      process.exit(1)
    })
}

interface Ran {
  status: number | null
  out: string
  err: string
}

/** A program that did not start: nothing of what it was to do was done. */
export class NotStarted extends Error {}

/** Run one program. It has ended, and its group has been killed, when this settles. */
function run(step: string, file: string, args: string[], { cwd, input, seconds }: { cwd: string; input?: string; seconds: number }): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, detached: true, stdio: 'pipe', env: { ...process.env, GH_PROMPT_DISABLED: '1' } })
    const unstarted = (error: Error) => new NotStarted(`${step} could not start: ${error.message}`)
    // With no file descriptor to spare the child has no pipes and never closes: its error is all there is.
    if (!child.stdout) {
      child.on('error', (error) => reject(unstarted(error)))
      return
    }
    const group = child.pid
    const out: Buffer[] = []
    const err: Buffer[] = []
    let size = 0
    let stopped: Error | undefined
    let drain: NodeJS.Timeout | undefined
    // A process that left the group may hold a pipe open: the pipes are closed, so it holds nothing up.
    const close = () => {
      child.stdout.destroy()
      child.stderr.destroy()
    }
    const stop = (why: string) => {
      stopped ??= new Error(why)
      if (group) end(group)
      close()
    }
    const timer = setTimeout(() => stop(`${step} did not answer within ${seconds} s`), seconds * 1000)
    const keep = (into: Buffer[]) => (chunk: Buffer) => {
      size += chunk.length
      if (size > OUTPUT) stop(`${step} said more than ${OUTPUT / 1024 / 1024} MiB`)
      else into.push(chunk)
    }
    if (group) groups.add(group)
    child.stdout.on('data', keep(out))
    child.stderr.on('data', keep(err))
    // A program that exits before it reads closes the pipe: its exit status is the answer.
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    child.on('error', (error) => {
      stopped = unstarted(error)
    })
    child.on('exit', () => {
      if (group) end(group)
      // When this process was held up, the timer is due before the loop has read what waits in the pipes. An immediate comes
      // after that read, which takes all that a pipe holds.
      drain = setTimeout(() => setImmediate(close), 1000)
    })
    child.on('close', (status) => {
      clearTimeout(timer)
      clearTimeout(drain)
      if (group) groups.delete(group)
      if (stopped) reject(stopped)
      else resolve({ status, out: Buffer.concat(out).toString(), err: Buffer.concat(err).toString() })
    })
  })
}

/** What a program said of a failure, on one line and not without end. */
const said = ({ err, status }: Ran): string => err.trim().replace(/\s+/g, ' ').slice(0, 500) || `it ended with status ${status}`

export interface Pull {
  url: string
  state: string
  isDraft: boolean
  baseRefName: string
  headRefOid: string
  labels: { name: string }[]
}

/**
 * The lock of the merges of one repository: an abstract Unix socket, which the kernel releases when its process ends, however
 * it ends. Only Linux has one. An abstract socket is seen within one network namespace, and any user there can take its name.
 * Nothing is given when it was not free in time. Every release takes this name, so that two releases never merge at once.
 */
export async function lock(repository: string, seconds: number): Promise<Server | undefined> {
  if (process.platform !== 'linux') throw new Error(`merging needs Linux; this is ${process.platform}`)
  const path = `\0system-approve:${createHash('sha256').update(repository.toLowerCase()).digest('hex')}`
  for (const deadline = Date.now() + seconds * 1000; ; ) {
    const server = createServer((socket) => socket.destroy())
    const held = await new Promise<boolean>((resolve, reject) => {
      server.once('error', (error: NodeJS.ErrnoException) => (error.code === 'EADDRINUSE' ? resolve(false) : reject(error)))
      server.listen({ path }, () => resolve(true))
    })
    if (held) return server
    if (Date.now() > deadline) return undefined
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

/** What GitHub and the gate say of the repository that the checkout's `origin` names. */
export async function reader(setup: Setup, progress: Progress) {
  const start = (step: string, file: string, args: string[], seconds: number, input?: string) => {
    progress.step = step
    return run(step, file, args, { cwd: setup.checkout, seconds, ...(input === undefined ? {} : { input }) })
  }

  // Run from the root, so that a checkout that is not there is named by git.
  progress.step = 'git config'
  const origin = await run(progress.step, 'git', ['-C', setup.checkout, 'config', '--get', 'remote.origin.url'], { cwd: '/', seconds: setup.seconds('git') })
  const repository = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(origin.out.trim())?.[1]
  if (!repository) throw new Error(`the remote origin of the checkout is not a repository on github.com${origin.status === 0 ? '' : `: ${said(origin)}`}`)

  const call = async (step: string, args: string[], input?: string): Promise<Ran> => {
    const ran = await start(step, 'gh', args, setup.seconds('gh'), input)
    if (ran.status !== 0) throw new Error(`${step} failed: ${said(ran)}`)
    return ran
  }
  const gh = async (...asked: Parameters<typeof call>): Promise<string> => (await call(...asked)).out
  const view = async (number: number): Promise<Pull> =>
    JSON.parse(
      await gh('gh pr view', ['pr', 'view', String(number), '--repo', repository, '--json', 'url,state,isDraft,baseRefName,headRefOid,labels']),
    ) as Pull

  const gate = async (number: number) => {
    const ran = await start('the gate', process.execPath, [setup.gate, String(number)], setup.seconds('gate'))
    const [answer = '', subject = '', ...reasons] = ran.out.trimEnd().split('\n')
    const head = new RegExp(`^pull request #${number} at ([0-9a-f]{40})$`).exec(subject)?.[1]
    const status = ({ merge: 0, 'not-yet': 3, ask: 4 } as Record<string, number>)[answer]
    if (status === undefined || status !== ran.status || !head) throw new Error(`the gate gave no answer: ${said(ran)}`)
    return { answer, head, reasons }
  }

  /** The newest run of `check`, which has the highest ID, in each suite of a commit, which can have a suite for each event. */
  const checks = async (ref: string, name: string) => {
    const found = JSON.parse(
      await gh(`the read of \`${CHECK}\` on ${name}`, [
        'api',
        '--method',
        'GET',
        `repos/${repository}/commits/${ref}/check-runs?check_name=${CHECK}&filter=all&per_page=100`,
      ]),
    ) as { check_runs: { id: number; name: string; status: string; conclusion: string | null; check_suite: { id: number } }[] }
    const runs = found.check_runs.filter((one) => one.name === CHECK).sort((a, b) => a.id - b.id)
    return [...new Map(runs.map((one) => [one.check_suite.id, one])).values()]
  }
  /** The status of a run of the workflow `check` on a head that goes: before its first job and between two, no check tells of it. */
  const going = async (head: string, name: string): Promise<string | undefined> => {
    const asked = ['api', '--method', 'GET', `repos/${repository}/actions/runs?head_sha=${head}&per_page=100`]
    const found = JSON.parse(await gh(`the read of the workflows on ${name}`, asked)) as { workflow_runs: { name: string; status: string }[] }
    return found.workflow_runs.find((one) => one.name === CHECK && GOING.includes(one.status))?.status
  }
  /** Why nothing may be merged into `dev` now: `check` has not succeeded on its newest commit. */
  const red = async (): Promise<string | undefined> => {
    const newest = await checks(`heads/${BASE}`, BASE)
    if (!newest.length) return `\`${CHECK}\` has not run on the newest ${BASE}`
    const open = newest.filter(({ status, conclusion }) => status !== 'completed' || conclusion !== 'success')
    // One that no wait mends is told before one that still goes.
    const found = open.find(({ status }) => !GOING.includes(status)) ?? open[0]
    return found && `\`${CHECK}\` on ${BASE} ${found.status === 'completed' ? `ended ${found.conclusion}` : `is ${found.status}`}`
  }
  return { repository, call, gh, view, gate, checks, going, red }
}

export type Reader = Awaited<ReturnType<typeof reader>>
