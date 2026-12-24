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
const BASE = 'dev'
const CHECK = 'check'
/** The longest request, without the end of its line. */
const LINE = 1024
/** The most a program may print. */
const OUTPUT = 4 * 1024 * 1024
/** The seconds each step may take, when `--limit` names no other. */
const SECONDS = { input: 30, git: 30, gh: 60, gate: 300, lock: 600 }
const SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const

export type Request = { do: 'read'; number: number } | { do: 'merge'; number: number; head: string }

export interface Reply {
  ok: boolean
  number?: number
  title?: string
  head?: string
  url?: string
  answer?: string
  reasons?: string[]
  /** For `merge`: whether the pull request was merged, `unknown` when GitHub could not be asked. */
  merged?: boolean | 'unknown'
  commented?: boolean
  reason?: string
}

interface Setup { checkout: string; gate: string; limit?: number }

/** What is known so far, for a stop halfway. */
interface Progress { step: string; merged: boolean | 'unknown' }

/** The process groups that run now. Each program leads a group of its own, so what it starts in that group ends with it. */
const groups = new Set<number>()
function end(group: number): void {
  try {
    process.kill(-group, 'SIGKILL')
  } catch {
    // Nothing of the group runs any more.
  }
}

interface Ran { status: number | null; out: string; err: string }

/** Run one program. It has ended, and its group has been killed, when this settles. */
function run(step: string, file: string, args: string[], { cwd, input, seconds }: { cwd: string; input?: string; seconds: number }): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, detached: true, stdio: 'pipe', env: { ...process.env, GH_PROMPT_DISABLED: '1' } })
    const group = child.pid
    const out: Buffer[] = []
    const err: Buffer[] = []
    let size = 0
    let stopped: string | undefined
    let drain: NodeJS.Timeout | undefined
    // A process that left the group may hold a pipe open: the pipes are closed, so it holds nothing up.
    const close = () => { child.stdout.destroy(); child.stderr.destroy() }
    const stop = (why: string) => {
      stopped ??= why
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
    child.on('error', error => { stopped = `${step} could not start: ${error.message}` })
    child.on('exit', () => {
      if (group) end(group)
      drain = setTimeout(close, 1000)
    })
    child.on('close', status => {
      clearTimeout(timer)
      clearTimeout(drain)
      if (group) groups.delete(group)
      if (stopped) reject(new Error(stopped))
      else resolve({ status, out: Buffer.concat(out).toString(), err: Buffer.concat(err).toString() })
    })
  })
}

/** What a program said of a failure, on one line and not without end. */
const said = ({ err, status }: Ran): string => err.trim().replace(/\s+/g, ' ').slice(0, 500) || `it ended with status ${status}`

interface Pull { number: number; title: string; url: string; state: string; isDraft: boolean; baseRefName: string; headRefOid: string }

/** The request of one line, or an error that says why it is none. */
function requestOf(line: string): Request {
  let found: unknown
  try {
    found = JSON.parse(line)
  } catch {
    throw new Error('the line is not JSON')
  }
  if (typeof found !== 'object' || found === null || Array.isArray(found)) throw new Error('the line is not an object')
  const { do: verb, number, head } = found as Record<string, unknown>
  if (verb !== 'read' && verb !== 'merge') throw new Error('`do` is `read` or `merge`')
  const fields = verb === 'read' ? ['do', 'number'] : ['do', 'number', 'head']
  if (Object.keys(found).some(key => !fields.includes(key))) throw new Error(`the request of \`${verb}\` has a field it does not know`)
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) throw new Error('`number` is a positive whole number')
  if (verb === 'read') return { do: verb, number }
  if (typeof head !== 'string' || !/^[0-9a-f]{40}$/.test(head)) throw new Error('`head` is 40 lowercase hexadecimal digits')
  return { do: verb, number, head }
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
      if (Buffer.byteLength(text) > LINE) return reject(new Error('the line is over 1 KiB'))
      resolve(text)
    }
    const timer = setTimeout(() => done(new Error(`reading the request did not answer within ${seconds} s`)), seconds * 1000)
    stream.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
      size += chunk.length
      // One byte more than a line: its end.
      if (size > LINE + 1) done(new Error('the line is over 1 KiB'))
    })
    stream.on('end', () => done())
    stream.on('error', done)
  })
}

/**
 * The lock of the merges of one repository: an abstract Unix socket, which the kernel releases when its process ends, however
 * it ends. Only Linux has one.
 */
async function lock(repository: string, seconds: number): Promise<Server> {
  if (process.platform !== 'linux') throw new Error(`merging needs Linux; this is ${process.platform}`)
  const path = `\0system-approve:${createHash('sha256').update(repository.toLowerCase()).digest('hex')}`
  for (const deadline = Date.now() + seconds * 1000; ;) {
    const server = createServer(socket => socket.destroy())
    const held = await new Promise<boolean>((resolve, reject) => {
      server.once('error', (error: NodeJS.ErrnoException) => (error.code === 'EADDRINUSE' ? resolve(false) : reject(error)))
      server.listen({ path }, () => resolve(true))
    })
    if (held) return server
    if (Date.now() > deadline) throw new Error(`another merge is still running after ${seconds} s`)
    await new Promise(resolve => setTimeout(resolve, 100))
  }
}

async function perform(setup: Setup, request: Request, progress: Progress): Promise<Reply> {
  const limit = (step: keyof typeof SECONDS) => setup.limit ?? SECONDS[step]
  const { number } = request
  const start = (step: string, file: string, args: string[], seconds: number, input?: string) => {
    progress.step = step
    return run(step, file, args, { cwd: setup.checkout, seconds, ...(input === undefined ? {} : { input }) })
  }

  // Run from the root, so that a checkout that is not there is named by git.
  progress.step = 'git config'
  const origin = await run(progress.step, 'git', ['-C', setup.checkout, 'config', '--get', 'remote.origin.url'], { cwd: '/', seconds: limit('git') })
  const repository = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(origin.out.trim())?.[1]
  if (!repository) throw new Error(`the remote origin of the checkout is not a repository on github.com${origin.status === 0 ? '' : `: ${said(origin)}`}`)

  const gh = async (step: string, args: string[], input?: string): Promise<string> => {
    const ran = await start(step, 'gh', args, limit('gh'), input)
    if (ran.status !== 0) throw new Error(`${step} failed: ${said(ran)}`)
    return ran.out
  }
  const of = [String(number), '--repo', repository]
  const view = async (): Promise<Pull> => JSON.parse(await gh('gh pr view', ['pr', 'view', ...of, '--json', 'number,title,url,state,isDraft,baseRefName,headRefOid'])) as Pull

  const gate = async () => {
    const ran = await start('the gate', process.execPath, [setup.gate, String(number)], limit('gate'))
    const [answer = '', subject = '', ...reasons] = ran.out.trimEnd().split('\n')
    const head = new RegExp(`^pull request #${number} at ([0-9a-f]{40})$`).exec(subject)?.[1]
    const status = ({ merge: 0, 'not-yet': 3, ask: 4 } as Record<string, number>)[answer]
    if (status === undefined || status !== ran.status || !head) throw new Error(`the gate gave no answer: ${said(ran)}`)
    return { answer, head, reasons }
  }

  if (request.do === 'read') {
    const pull = await view()
    const { answer, head, reasons } = await gate()
    if (head !== pull.headRefOid) throw new Error('the head moved while the pull request was read; read it again')
    return { ok: true, number, title: pull.title, head, url: pull.url, answer, reasons }
  }

  const { head } = request
  progress.step = 'waiting for another merge'
  const held = await lock(repository, limit('lock'))
  try {
    const first = await view()
    const about = { number, head, url: first.url }
    const no = (reason: string, more: Partial<Reply> = {}): Reply => ({ ok: false, ...about, merged: false, reason, ...more })
    const wrong = (pull: Pull): string | undefined => {
      if (pull.state !== 'OPEN') return 'the pull request is closed'
      if (pull.baseRefName !== BASE) return `the pull request goes into ${pull.baseRefName}, not ${BASE}`
      if (pull.headRefOid !== head) return `the head is ${pull.headRefOid}, not ${head}`
      return undefined
    }
    if (first.state === 'MERGED') {
      progress.merged = true
      return first.headRefOid === head
        ? { ok: true, ...about, merged: true, reason: 'it was merged already; nothing was sent. Look on the pull request for the comment that records the approval' }
        : no(`it was merged already, at the head ${first.headRefOid}, not ${head}; nothing was sent`, { merged: true })
    }
    const early = wrong(first)
    if (early) return no(early)

    const judged = await gate()
    const verdict = { answer: judged.answer, reasons: judged.reasons }
    if (judged.answer === 'not-yet') return no('the gate answers not-yet', verdict)
    if (judged.head !== head) return no(`the gate judged the head ${judged.head}, not ${head}`, verdict)

    // Read again: the gate takes a while.
    const now = await view()
    const late = wrong(now)
    if (late) return no(late)
    const runs = JSON.parse(await gh(`the read of \`${CHECK}\` on ${BASE}`, ['api', '--method', 'GET', `repos/${repository}/commits/heads/${BASE}/check-runs?check_name=${CHECK}&per_page=100`])) as
      { check_runs: { id: number; name: string; status: string; conclusion: string | null }[] }
    // A newer run has a higher ID.
    const newest = runs.check_runs.filter(one => one.name === CHECK).sort((a, b) => b.id - a.id)[0]
    if (!newest) return no(`\`${CHECK}\` has not run on the newest ${BASE}`)
    if (newest.status !== 'completed') return no(`\`${CHECK}\` on ${BASE} is ${newest.status}`)
    if (newest.conclusion !== 'success') return no(`\`${CHECK}\` on ${BASE} ended ${newest.conclusion}`)

    if (now.isDraft) {
      try {
        await gh('gh pr ready', ['pr', 'ready', ...of])
      } catch (error) {
        // The reply may be lost after the change was made. A read that fails leaves the first failure.
        const after = await view().catch(() => undefined)
        if (!after || after.isDraft) throw error
      }
    }

    progress.merged = 'unknown'
    let failure: string | undefined
    try {
      await gh('gh pr merge', ['pr', 'merge', ...of, '--squash', '--match-head-commit', head])
    } catch (error) {
      failure = (error as Error).message
    }
    let after: Pull | undefined
    try {
      after = await view()
    } catch (error) {
      if (failure) return no(`${failure}; and whether it was merged cannot be read: ${(error as Error).message}`, { merged: 'unknown' })
    }
    if (after && (after.state !== 'MERGED' || after.headRefOid !== head)) {
      progress.merged = after.state === 'MERGED'
      const moved = after.headRefOid === head ? '' : `; the head is now ${after.headRefOid}`
      return no(`${failure ?? 'gh pr merge ended without a failure'}; GitHub, read after it, does not say that this head was merged${moved}`, { merged: progress.merged })
    }
    progress.merged = true

    const at = new Date()
    const body = `**Dashboard (approve command)**\n\nApproved on the dashboard at ${at.toISOString().slice(0, 19).replace('T', ' ')} UTC for head \`${head}\`.\n`
    try {
      await gh('gh pr comment', ['pr', 'comment', ...of, '--body-file', '-'], body)
    } catch (error) {
      // An hour back, for a clock that differs from GitHub's. One page: the first 100 comments changed since then.
      const since = new Date(at.getTime() - 3_600_000).toISOString()
      const posted = await gh('the read of the comments', ['api', '--method', 'GET', `repos/${repository}/issues/${number}/comments?per_page=100&since=${since}`])
        .then(text => (JSON.parse(text) as { body: string }[]).some(one => one.body.replace(/\r\n/g, '\n').trim() === body.trim()))
        .catch(() => false)
      if (!posted) return { ok: true, ...about, merged: true, commented: false, reason: `merged, but the comment that records the approval failed: ${(error as Error).message}` }
    }
    return { ok: true, ...about, merged: true, commented: true }
  } finally {
    held.close()
  }
}

/** One request from `input`, one line of answer on standard output. The exit status is 0 when `ok`. */
export async function approve(args: string[], input: Readable): Promise<number> {
  const progress: Progress = { step: 'reading the request', merged: false }
  // Written at once, so that an exit cannot cut it. A reader that went away is no reason to stop halfway.
  const tell = (reply: Reply) => {
    try {
      writeSync(1, `${JSON.stringify(reply)}\n`)
    } catch {}
  }
  process.on('exit', () => groups.forEach(end))
  for (const signal of SIGNALS) process.on(signal, () => {
    tell({ ok: false, merged: progress.merged, reason: `stopped by ${signal} during ${progress.step}` })
    process.exit(1)
  })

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
    verb = request.do
    const reply = await perform({ checkout, gate, ...(limit === undefined ? {} : { limit }) }, request, progress)
    tell(reply)
    return reply.ok ? 0 : 1
  } catch (error) {
    tell({ ok: false, ...(verb === 'read' ? {} : { merged: progress.merged }), reason: (error as Error).message })
    return 1
  }
}
