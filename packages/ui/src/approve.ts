/**
 * Reads the evidence of a pull request again and merges only the head it was given, for an operator who approved that head.
 * One request on standard input, one JSON line back. It runs on the Host's machine and starts the gate, `gh` and `git` as
 * processes; nothing of a request reaches a shell, and `gh` gets only a number and a head of a checked form.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { writeSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { join } from 'node:path'
import type { Readable } from 'node:stream'

const USAGE = 'usage: approve [--gate <file>] [--limit <seconds>] <checkout>'
export const BASE = 'dev'
const CHECK = 'check'
/** The states of a run that GitHub will still end. */
const GOING = ['queued', 'in_progress', 'waiting', 'requested', 'pending']
/** The longest request, without the end of its line: a merge brings the reasons that were shown, and a read is at most 1 MiB. */
const LINE = 2 * 1024 * 1024
/** How often the pull request is read after the merge call, until one read answers. */
const READS = 3
/** The milliseconds between two of those reads. */
const PAUSE = 1000
/** The most a program may print. */
const OUTPUT = 4 * 1024 * 1024
/** How many of the newest commits of `dev` are looked at for a run of `check` that ended with a result. */
const COMMITS = 20
/** Why nothing is merged of a pull request that was ready, and is a draft now. */
const DRAFT = 'the pull request is a draft again'
/** How the comment that records an approval begins. */
const TITLE = '**Dashboard (approve command)**'
/** The gate's line for a run of `check` that tested the join with an older `dev`: the one an approval passes over. */
const OUTDATED = new RegExp(`^missing: the run of \`${CHECK}\` tested the join with ${BASE} [0-9a-f]{40}, which is out of date: `)
/** How far ahead of this machine's clock a press may be, for a dashboard on another device: its comment waits for that time. */
const AHEAD = 60_000
/** What `gh` says when GitHub refused a merge. A failure that says none of this can have reached GitHub and still go through. */
const REFUSED = /(Head|Base) branch was modified|is not mergeable|is still a draft|base branch policy prohibits/i
/** What `gh pr ready` says, with success, of one that is no draft: it changed nothing. */
const ALREADY = /is already "ready for review"/
/** The seconds each step may take, when `--limit` names no other. */
export const SECONDS = { input: 30, git: 30, gh: 60, gate: 600, lock: 900 }
const SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const

/**
 * For `merge`, `answer` and `reasons` are what the operator was shown of the gate, `ready` that it was no draft then, and
 * `pressed` is the ISO time of the press.
 */
export type Request =
  { do: 'read'; number: number } | { do: 'merge'; number: number; head: string; answer: 'merge' | 'ask'; reasons: string[]; ready?: true; pressed?: string }

export interface Reply {
  ok: boolean
  number?: number
  title?: string
  head?: string
  url?: string
  answer?: string
  reasons?: string[]
  /** For `read`, and with `unshown` or `later`: the pull request is no draft. */
  ready?: true
  /** For `merge`: the gate now gives what was not shown, so nothing was sent; `answer` and `reasons` are what is to be shown. */
  unshown?: true
  /** For `merge`: whether the pull request was merged, `unknown` when GitHub could not be asked. */
  merged?: boolean | 'unknown'
  /** For `merge`: this run sent nothing, and what stopped it can pass, so the same request may be made again. */
  later?: true
  /** With `later`: what stopped it is that `dev` is red. */
  red?: true
  reason?: string
  /** For `merge`: the command saw the comment that records the approval written. */
  recorded?: true
  /** For `read`: the pull request is no longer open. `into` is its base, and `commit` what its merge made. */
  closed?: { merged: boolean; into: string; commit?: string }
}

export interface Setup {
  checkout: string
  gate: string
  seconds: (step: keyof typeof SECONDS) => number
}

/**
 * A program that merges on the gate's `merge` alone, not on an approval. It holds the lock already, its request is what the
 * gate answered just now, and a draft is not its to touch.
 */
export interface Program {
  /** What `comment` records, for the messages. */
  records: string
  comment: string
}

/** Where the command is, for a stop halfway. */
export interface Progress {
  step: string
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
class NotStarted extends Error {}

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

interface Pull {
  number: number
  title: string
  url: string
  state: string
  isDraft: boolean
  baseRefName: string
  headRefOid: string
  mergeCommit?: { oid: string } | null
}

/** The request of one line, or an error that says why it is none. */
export function requestOf(line: string): Request {
  let found: unknown
  try {
    found = JSON.parse(line)
  } catch {
    throw new Error('the line is not JSON')
  }
  if (typeof found !== 'object' || found === null || Array.isArray(found)) throw new Error('the line is not an object')
  const { do: verb, number, head, answer, reasons, ready, pressed } = found as Record<string, unknown>
  if (verb !== 'read' && verb !== 'merge') throw new Error('`do` is `read` or `merge`')
  const fields = verb === 'read' ? ['do', 'number'] : ['do', 'number', 'head', 'answer', 'reasons', 'ready', 'pressed']
  if (Object.keys(found).some((key) => !fields.includes(key))) throw new Error(`the request of \`${verb}\` has a field it does not know`)
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) throw new Error('`number` is a positive whole number')
  if (verb === 'read') return { do: verb, number }
  if (typeof head !== 'string' || !/^[0-9a-f]{40}$/.test(head)) throw new Error('`head` is 40 lowercase hexadecimal digits')
  if (answer !== 'merge' && answer !== 'ask') throw new Error('`answer` is `merge` or `ask`, as it was shown')
  if (!Array.isArray(reasons) || !reasons.every((one) => typeof one === 'string')) throw new Error('`reasons` is a list of texts, as they were shown')
  if (ready !== undefined && ready !== true) throw new Error('`ready` is `true`, or is left out')
  const merge: Request = { do: verb, number, head, answer, reasons, ...(ready ? { ready } : {}) }
  if (pressed === undefined) return merge
  const at = typeof pressed === 'string' ? new Date(pressed) : undefined
  // Another text can be read as a time that it does not name, such as one of 30 February.
  if (!at || Number.isNaN(at.getTime()) || at.toISOString() !== pressed) throw new Error('`pressed` is an ISO time of the form 2026-01-15T10:00:00.000Z')
  if (at.getTime() - Date.now() > AHEAD) throw new Error('`pressed` lies in the future')
  return { ...merge, pressed }
}

/** The one line of a stream. No more is read than a line may hold. */
function lineOf(stream: Readable, seconds: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const done = (error?: Error) => {
      clearTimeout(timer)
      stream.destroy()
      if (error) return reject(error)
      const text = Buffer.concat(chunks).toString().replace(/\n$/, '')
      if (text.includes('\n')) return reject(new Error('there is a second line'))
      if (Buffer.byteLength(text) > LINE) return reject(new Error('the line is over 2 MiB'))
      resolve(text)
    }
    const timer = setTimeout(() => done(new Error(`reading the request did not answer within ${seconds} s`)), seconds * 1000)
    stream.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
      size += chunk.length
      // One byte more than a line: its end.
      if (size > LINE + 1) done(new Error('the line is over 2 MiB'))
    })
    stream.on('end', () => done())
    stream.on('error', done)
  })
}

/**
 * The lock of the merges of one repository: an abstract Unix socket, which the kernel releases when its process ends, however
 * it ends. Only Linux has one. An abstract socket is seen within one network namespace, and any user there can take its name.
 * Nothing is given when it was not free in time.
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
      await gh('gh pr view', [
        'pr',
        'view',
        String(number),
        '--repo',
        repository,
        '--json',
        'number,title,url,state,isDraft,baseRefName,headRefOid,mergeCommit',
      ]),
    ) as Pull

  const gate = async (number: number) => {
    const ran = await start('the gate', process.execPath, [setup.gate, String(number)], setup.seconds('gate'))
    const [answer = '', subject = '', ...reasons] = ran.out.trimEnd().split('\n')
    const head = new RegExp(`^pull request #${number} at ([0-9a-f]{40})$`).exec(subject)?.[1]
    const status = ({ merge: 0, 'not-yet': 3, ask: 4 } as Record<string, number>)[answer]
    if (status === undefined || status !== ran.status || !head) throw new Error(`the gate gave no answer: ${said(ran)}`)
    return { answer, head, reasons }
  }

  /** Every run of `check` on a commit, the newest first: a newer run has a higher ID. */
  const runs = async (ref: string, name: string) => {
    const found = JSON.parse(
      await gh(`the read of \`${CHECK}\` on ${name}`, [
        'api',
        '--method',
        'GET',
        `repos/${repository}/commits/${ref}/check-runs?check_name=${CHECK}&filter=all&per_page=100`,
      ]),
    ) as { check_runs: { id: number; name: string; status: string; conclusion: string | null; check_suite: { id: number } }[] }
    return found.check_runs.filter((one) => one.name === CHECK).sort((a, b) => b.id - a.id)
  }
  /** The newest run of `check` in each suite of a commit, which can have a suite for each event. */
  const checks = async (ref: string, name: string) => [...new Map((await runs(ref, name)).reverse().map((one) => [one.check_suite.id, one])).values()]
  /** Why a program may merge nothing into `dev` now: `check` has not succeeded on its newest commit. */
  const red = async (): Promise<string | undefined> => {
    const newest = await checks(`heads/${BASE}`, BASE)
    if (!newest.length) return `\`${CHECK}\` has not run on the newest ${BASE}`
    const open = newest.filter(({ status, conclusion }) => status !== 'completed' || conclusion !== 'success')
    // One that no wait mends is told before one that still goes.
    const found = open.find(({ status }) => !GOING.includes(status)) ?? open[0]
    return found && `\`${CHECK}\` on ${BASE} ${found.status === 'completed' ? `ended ${found.conclusion}` : `is ${found.status}`}`
  }
  /** Why an approval waits: the newest run of `check` on `dev` that ended with a result, on whichever commit, did not succeed. */
  const failing = async (): Promise<string | undefined> => {
    const result = async (ref: string) =>
      (await runs(ref, BASE)).find(({ status, conclusion }) => status === 'completed' && conclusion !== 'cancelled' && conclusion !== 'skipped')
    let found = await result(`heads/${BASE}`)
    if (!found) {
      const commits = JSON.parse(
        await gh(`the read of the commits of ${BASE}`, [
          'api',
          '--method',
          'GET',
          `repos/${repository}/commits?sha=${BASE}&per_page=${COMMITS}`,
          '--jq',
          '[.[].sha]',
        ]),
      ) as string[]
      for (const commit of commits.slice(1)) if ((found = await result(commit))) break
    }
    return found && found.conclusion !== 'success' ? `\`${CHECK}\` on ${BASE} ended ${found.conclusion}` : undefined
  }
  return { repository, call, gh, view, gate, checks, red, failing }
}

/** What the gate's answer is for an approval, which passes over the line of an older `dev` and no other. */
function approvable(answer: string, reasons: string[]): string {
  const left = reasons.filter((one) => !OUTDATED.test(one))
  if (answer !== 'not-yet' || left.length === reasons.length || !left.every((one) => one.startsWith('ask: '))) return answer
  return left.length ? 'ask' : 'merge'
}

/**
 * Answer one request. A merge waits for the lock, unless it is for a program, which holds it. `asked` is the time that the
 * comment of an approval names: that of the press, or without one that at which the request was read.
 */
export async function perform(setup: Setup, request: Request, asked: Date, progress: Progress, program?: Program): Promise<Reply> {
  const { number } = request
  const github = await reader(setup, progress)
  const { repository, gh } = github
  const of = [String(number), '--repo', repository]
  const view = () => github.view(number)
  const gate = () => github.gate(number)

  if (request.do === 'read') {
    /** Of one that is no longer open the gate has nothing to add. `answer` and `reasons` are for a dashboard that knows no `closed`. */
    const over = (pull: Pull): Reply | undefined => {
      if (pull.state === 'OPEN') return undefined
      const merged = pull.state === 'MERGED'
      const commit = merged ? pull.mergeCommit?.oid : undefined
      return {
        ok: true,
        number,
        title: pull.title,
        head: pull.headRefOid,
        url: pull.url,
        answer: 'not-yet',
        reasons: ['missing: the pull request is closed'],
        closed: { merged, into: pull.baseRefName, ...(commit ? { commit } : {}) },
      }
    }
    const pull = await view()
    const early = over(pull)
    if (early) return early
    let judged: Awaited<ReturnType<typeof gate>>
    try {
      judged = await gate()
    } catch (error) {
      // Someone else may have merged or closed it while the gate ran. A read that fails leaves the first failure.
      const now = await view().catch(() => undefined)
      const late = now && over(now)
      if (late) return late
      throw error
    }
    const last = await view()
    const late = over(last)
    if (late) return late
    const { head, reasons } = judged
    const answer = approvable(judged.answer, reasons)
    if (head !== pull.headRefOid) throw new Error('the head moved while the pull request was read; read it again')
    return { ok: true, number, title: pull.title, head, url: pull.url, answer, reasons, ...(last.isDraft ? {} : { ready: true }) }
  }

  const { head } = request
  const records = program?.records ?? 'the approval'
  let url: string | undefined
  /** What the last look found. */
  let seen: Pull | undefined
  const no = (reason: string, more: Partial<Reply> = {}): Reply => ({
    ok: false,
    number,
    head,
    ...(url === undefined ? {} : { url }),
    merged: false,
    reason,
    ...(recorded ? { recorded: true as const } : {}),
    ...(seen?.isDraft === false && (more.unshown || more.later) ? { ready: true as const } : {}),
    ...more,
  })
  const look = async (): Promise<Pull> => {
    seen = await view()
    url = seen.url
    return seen
  }
  /** Whether `gh pr ready` was sent, also when it failed. */
  let readied = false
  /** Whether that call may have made the change: not when it found the pull request ready. */
  let marked = false
  /** Whether `gh pr comment` was sent, also when it failed, and whether the comment is seen to be written. */
  let commentSent = false
  let recorded = false
  /** Why the comment is not seen to be written, once that stopped the merge. */
  let uncommented: string | undefined
  /** What to add where the head is another than the one the written comment names. */
  const earlier = (now: string): string => (recorded && now !== head ? `; ${records} was written for the earlier head ${head}` : '')
  /** The answer for a pull request that is merged already, when nothing more is to be sent. `failure` is told in place of what was sent. */
  const already = (pull: Pull, failure?: string): Reply | undefined => {
    if (pull.state !== 'MERGED') return undefined
    const steps = [...(readied ? ['`gh pr ready`'] : []), ...(commentSent ? ['the comment'] : [])]
    const sent = failure ?? (steps.length ? `only ${steps.join(' and ')} ${steps.length > 1 ? 'were' : 'was'} sent` : 'nothing was sent')
    const elsewhere = pull.baseRefName === BASE ? '' : `, into ${pull.baseRefName}, not ${BASE}`
    if (pull.headRefOid !== head)
      return no(`it was merged already${elsewhere}, at the head ${pull.headRefOid}, not ${head}; ${sent}${earlier(pull.headRefOid)}`, { merged: true })
    if (elsewhere) return no(`it was merged already${elsewhere}; ${sent}`, { merged: true })
    const look = recorded ? '' : `. Look on the pull request for the comment that records ${records}`
    return { ok: true, number, head, url: pull.url, merged: true, reason: `it was merged already; ${sent}${look}` }
  }
  const wrong = (pull: Pull): string | undefined => {
    if (pull.state !== 'OPEN') return `the pull request is closed${earlier(pull.headRefOid)}`
    if (pull.baseRefName !== BASE) return `the pull request goes into ${pull.baseRefName}, not ${BASE}${earlier(pull.headRefOid)}`
    if (pull.headRefOid !== head) return `the head is ${pull.headRefOid}, not ${head}${earlier(pull.headRefOid)}`
    if ((program || request.ready) && pull.isDraft) return DRAFT
    return undefined
  }

  /** What an answer adds where the same request may be made again: this run has sent nothing. */
  const again = (): Partial<Reply> => (program || readied || commentSent ? {} : { later: true })
  /**
   * The answer when a step before the merge failed or refused: what the pull request is now, read once more. `passes` is what
   * it adds while the pull request is still the one approved.
   */
  const stopped = async (reason: string, passes = again()): Promise<Reply> => {
    let pull: Pull
    try {
      pull = await look()
    } catch (error) {
      return no(`${reason}; and whether it was merged cannot be read: ${(error as Error).message}`, { merged: 'unknown', ...passes })
    }
    const done = already(pull)
    // Merged by someone else: the answer is `ok`, and still says that the comment failed.
    if (done) return uncommented ? { ...done, reason: `${done.reason}; ${uncommented}` } : done
    const added = earlier(pull.headRefOid)
    const ends = wrong(pull)
    return no(added ? `${reason}; the head is now ${pull.headRefOid}${added}` : ends === DRAFT ? `${reason}; ${ends}` : reason, ends ? {} : passes)
  }

  const body =
    program?.comment ??
    `${TITLE}\n\nThe operator approved on the dashboard, at ${asked.toISOString().slice(0, 19).replace('T', ' ')} UTC, the merge of head \`${head}\`. The approval holds for that head alone. This comment does not say that the pull request was merged.\n`
  const isBody = (one: string) => one.replace(/\r\n/g, '\n').trim() === body.trim()
  /** Whether an earlier run for the same press wrote its comment. Only what the account of `gh` wrote is heard. */
  const noted = async (): Promise<boolean> =>
    (
      JSON.parse(
        await gh('the read of the comments', [
          'pr',
          'view',
          ...of,
          '--json',
          'comments',
          '--jq',
          `[.comments[] | select(.viewerDidAuthor and (.body | contains("${head}"))) | .body]`,
        ]),
      ) as string[]
    ).some(isBody)

  /** Write the comment that records the approval: nothing when it is seen to be written, else why no merge may be sent. */
  const record = async (): Promise<string | undefined> => {
    // A comment names no time to come, and each try for one press has to write the same.
    const early = asked.getTime() - Date.now()
    if (early > 0) await new Promise((resolve) => setTimeout(resolve, early))
    const written = Date.now()
    commentSent = true
    try {
      await gh('gh pr comment', ['pr', 'comment', ...of, '--body-file', '-'], body)
    } catch (error) {
      const failure = (error as Error).message
      const unwritten = (how: string) => `the comment that records ${records} ${how}, so no merge was sent: ${failure}`
      if (error instanceof NotStarted) {
        commentSent = false
        return unwritten('could not be written')
      }
      // A comment that was sent may still arrive.
      const unseen = unwritten('was not seen to be written')
      // The reply may be lost after the comment was written. An hour back, for a clock that differs from GitHub's. One
      // page: the first 100 comments changed since then.
      const since = new Date(written - 3_600_000).toISOString()
      try {
        const found = JSON.parse(
          await gh('the read of the comments', ['api', '--method', 'GET', `repos/${repository}/issues/${number}/comments?per_page=100&since=${since}`]),
        ) as { body: string }[]
        if (!found.some((one) => isBody(one.body))) return unseen
      } catch (unread) {
        return `whether the comment that records ${records} was written is not known, so no merge was sent: ${failure}; ${(unread as Error).message}`
      }
    }
    recorded = true
    return undefined
  }

  /** Everything before the merge call: an answer when it is not to be made, else the last read of the pull request. */
  const prepare = async (): Promise<{ reply: Reply } | { last: Pull }> => {
    const first = await look()
    const early = already(first)
    if (early) return { reply: early }
    const refusal = wrong(first)
    if (refusal) return { reply: no(refusal) }

    const judged = program ? request : await gate()
    const verdict = { answer: approvable(judged.answer, judged.reasons), reasons: judged.reasons }
    // Read again before the answer of the gate is told: it takes a while, and someone else may have merged.
    const now = await look()
    const meanwhile = already(now)
    if (meanwhile) return { reply: meanwhile }
    if (judged.head !== head) return { reply: no(`the gate judged the head ${judged.head}, not ${head}`, verdict) }
    const late = wrong(now)
    if (late) return { reply: no(late) }
    // Under `merge` the gate says what holds, and there is nothing to decide. Under `ask` each reason but the passed one is to
    // decide, and under `not-yet` each `ask:` line.
    const added =
      verdict.answer === 'merge'
        ? []
        : judged.reasons.filter((one) => !request.reasons.includes(one) && (verdict.answer === 'ask' ? !OUTDATED.test(one) : one.startsWith('ask: ')))
    const unshown = (reason: string) => ({ reply: no(reason, { ...verdict, unshown: true }) })
    if (added.length) return unshown(`the gate now answers ${verdict.answer} with what was not shown: ${added.join('; ')}`)
    if (verdict.answer === 'not-yet') return { reply: no('the gate answers not-yet', { ...verdict, ...again() }) }
    if (verdict.answer === 'ask' && request.answer !== 'ask') return unshown('the gate now answers ask, where merge was shown')
    const stop = await (program ? github.red() : github.failing())
    if (stop) return { reply: await stopped(stop, program ? {} : { later: true, red: true }) }
    // Before anything is sent, so that a run that could not read it can be made again.
    if (!program && request.pressed) recorded = await noted()

    if (now.isDraft) {
      readied = marked = true
      try {
        marked = !ALREADY.test((await github.call('gh pr ready', ['pr', 'ready', ...of])).err)
      } catch (error) {
        readied = marked = !(error instanceof NotStarted)
        // The reply may be lost after the change was made. A read that fails leaves the first failure.
        const after = await view().catch(() => undefined)
        if (!after || after.isDraft) throw error
      }
    }

    /** Read the pull request: an answer when it is merged or may not be merged, else what was read. */
    const still = async (): Promise<{ reply: Reply } | { last: Pull }> => {
      const pull = await look()
      const done = already(pull)
      if (done) return { reply: done }
      const changed = wrong(pull)
      return changed ? { reply: no(changed) } : { last: pull }
    }
    // What stops a merge is looked for before the comment, so that a refused merge leaves none where that can be seen.
    const before = await still()
    if ('reply' in before) return before
    // Before the merge call, so that no merge of this command is without its record.
    uncommented = recorded ? undefined : await record()
    if (uncommented) return { reply: await stopped(uncommented) }
    // The last look, right before the merge: the base has no condition in the call.
    return still()
  }

  /**
   * The answer, once a draft that this run marked ready and did not merge is a draft again: the approval was for one head, and
   * the mark would hold for any later one. Nothing is sent where the merge may still go through, nor to one that is closed.
   */
  const undone = async (reply: Reply): Promise<Reply> => {
    if (!marked || reply.merged === true) return reply
    if (reply.merged === 'unknown' || seen?.state !== 'OPEN') return { ...reply, reason: `${reply.reason}; \`gh pr ready\` was sent and is not undone` }
    if (seen.isDraft) return reply
    try {
      await gh('gh pr ready --undo', ['pr', 'ready', ...of, '--undo'])
    } catch (error) {
      // The reply may be lost after the change was made, and someone else may have merged since the last look.
      const after = await view().catch(() => undefined)
      const done = after && already(after, reply.reason)
      if (done) return done
      if (!after?.isDraft) return { ...reply, reason: `${reply.reason}; it is still ready: ${(error as Error).message}` }
    }
    return reply
  }

  progress.step = 'waiting for the lock of the merges'
  let held: Server | undefined
  try {
    if (!program) held = await lock(repository, setup.seconds('lock'))
  } catch (error) {
    // On another system than Linux no wait gives one.
    return stopped((error as Error).message, process.platform === 'linux' ? again() : {})
  }
  // While another holds the lock, it may be merging this pull request.
  if (!program && !held) {
    const busy = `the lock of the merges of this repository was not free after ${setup.seconds('lock')} s, and nothing was sent`
    let pull: Pull
    try {
      pull = await look()
    } catch (error) {
      return no(`${busy}; whether the pull request was merged cannot be read: ${(error as Error).message}`, { merged: 'unknown', ...again() })
    }
    const done = already(pull)
    if (done) return done
    if (pull.state !== 'OPEN') return no(`${busy}; the pull request is closed`)
    const ends = wrong(pull)
    return no(`${busy}; ${ends === DRAFT ? `${ends}; ` : ''}it is open, and whoever holds the lock may still merge it`, {
      merged: 'unknown',
      ...(ends ? {} : again()),
    })
  }
  const carry = async (): Promise<Reply> => {
    let ready: Awaited<ReturnType<typeof prepare>>
    try {
      ready = await prepare()
    } catch (error) {
      return await stopped((error as Error).message)
    }
    if ('reply' in ready) return ready.reply
    const { last } = ready

    let failure: string | undefined
    try {
      await gh('gh pr merge', ['pr', 'merge', ...of, '--squash', '--match-head-commit', head])
    } catch (error) {
      // Nothing was sent, so this is a step before the merge that failed.
      if (error instanceof NotStarted) return await stopped(error.message)
      failure = (error as Error).message
    }
    let after: Pull
    for (let reads = 1; ; reads++) {
      try {
        after = await look()
        break
      } catch (error) {
        if (reads < READS) {
          await new Promise((resolve) => setTimeout(resolve, PAUSE))
          continue
        }
        const unread = (error as Error).message
        const what = failure ? `${failure}; and whether it was merged cannot be read` : 'the merge was sent and could not be read back'
        return no(`${what}: ${unread}; ${records} is written on the pull request; look at ${last.url}`, { merged: 'unknown' })
      }
    }
    if (after.state !== 'MERGED' || after.headRefOid !== head) {
      // What GitHub did not clearly refuse can still go through.
      const merged = after.state === 'MERGED' || (after.state === 'OPEN' && !(failure && REFUSED.test(failure)) ? 'unknown' : false)
      const pending = merged === 'unknown' ? '; it is still open, and may still be merged' : ''
      const moved = after.headRefOid === head ? '' : `; the head is now ${after.headRefOid}${earlier(after.headRefOid)}`
      return no(`${failure ?? 'gh pr merge ended without a failure'}; GitHub, read after it, does not say that this head was merged${moved}${pending}`, {
        merged,
      })
    }
    const elsewhere = after.baseRefName !== BASE ? `it was merged into ${after.baseRefName}, not ${BASE}` : undefined

    return { ok: !elsewhere, number, head, url: last.url, merged: true, ...(elsewhere ? { reason: elsewhere, recorded: true as const } : {}) }
  }
  try {
    return await undone(await carry())
  } finally {
    held?.close()
  }
}

/** One request from `input`, one line of answer on standard output. The exit status is 0 when `ok`. */
export async function approve(args: string[], input: Readable): Promise<number> {
  const progress: Progress = { step: 'reading the request' }
  // Written at once, so that an exit cannot cut it. A reader that went away is no reason to stop halfway.
  const tell = (reply: Reply) => {
    try {
      writeSync(1, `${JSON.stringify(reply)}\n`)
    } catch {}
  }
  endTogether((signal) => tell({ ok: false, merged: 'unknown', reason: `stopped by ${signal} during ${progress.step}` }))

  let verb: Request['do'] | undefined
  try {
    let gate = join(import.meta.dirname, '..', '..', 'gate', 'bin', 'gate.ts')
    let limit: number | undefined
    const rest = [...args]
    while (rest[0] === '--gate' || rest[0] === '--limit') {
      const [flag, value = ''] = rest.splice(0, 2)
      if (flag === '--gate') gate = value
      else limit = Number(value)
    }
    const [checkout] = rest
    if (rest.length !== 1 || !checkout || !gate || (limit !== undefined && !(limit > 0))) throw new Error(USAGE)
    const request = requestOf(await lineOf(input, limit ?? SECONDS.input))
    const asked = new Date((request.do === 'merge' && request.pressed) || Date.now())
    verb = request.do
    const reply = await perform({ checkout, gate, seconds: (step) => limit ?? SECONDS[step] }, request, asked, progress)
    tell(reply)
    return reply.ok ? 0 : 1
  } catch (error) {
    // A request that was refused named no pull request. A merge gets here only when the checkout could not be read, which is
    // before anything is sent.
    tell({ ok: false, ...(verb === 'read' ? {} : verb ? { merged: 'unknown', later: true } : { merged: false }), reason: (error as Error).message })
    return 1
  }
}
