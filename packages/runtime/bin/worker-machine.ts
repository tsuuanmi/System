#!/usr/bin/env node
/**
 * The program on another machine that runs Attempts of the row `claude-code` for a Host, called for one request at a time
 * (`../src/machine-protocol.ts`). It never calls the Host and holds no queue. The run and the settlement are those of
 * `../src/claude-code.ts`. Everything it keeps is in `~/.system-workers`, as `@system/work/elsewhere` lays it out, and
 *
 *   attempts/<Attempt ID>/change.bundle  the change, for `fetch`
 *   accounts/                            the config directories of Accounts whose `configDir` is no absolute path
 *   locks/<Attempt ID>                   held by the one call that starts, stops or removes the Attempt
 *
 * The worktree of an Attempt is under the `root` of its config, as on the Host.
 *
 * `worker-machine.ts run <Attempt ID>` is the runner; `start` leaves it behind in a session of its own, so it outlives the
 * connection. The token of the Account reaches it on its stdin and is written nowhere.
 */
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { Context } from '@deepseek-ai/cordis'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import { git, resolve } from '@system/git'
import type { Worker, WorkerResult } from '@system/work'
import { keptAttempts, list, message, receive, requestOf, serve, there } from '@system/work/elsewhere'
import { inNamespace, probeNamespace, settleAttempt } from '@system/work/processes'
import { claudeCodeWorkers } from '../src/claude-code.ts'
import { resolved, workerEnv } from '../src/index.ts'
import { CHANGE_BYTES, PROTOCOL, requestSchema, TEXT_BYTES, type Outcome, type Request, type Start } from '../src/machine-protocol.ts'

/** By its real path, as git names a repository. */
const ROOT = join(realpathSync(homedir()), '.system-workers')
const LOCKS = join(ROOT, 'locks')
const repositoryPath = (name: string) => join(ROOT, 'repositories', `${name}.git`)
/** Where a commit that a Host sent is kept, and where `run` keeps a change. */
const sentRef = (commit: string) => `refs/workers/${commit}`
const changeRef = (attempt: string) => `refs/system/attempts/${attempt}`
/** How long after its limit an Attempt that no Host has removed is kept: its change is paid for, and a Host can be away for days. */
const ABANDONED_MS = 7 * 86_400_000
/** How long a runner that was asked to end may take: the time a Worker has to answer a cancel. */
const END_MS = 30_000
/** How long a call waits for another one of the same Attempt. */
const LOCK_S = 60

type Asked = Omit<Start, 'request' | 'attempt' | 'token' | 'bundle'>
/** The mark is the Attempt ID itself, which `claudeCodeWorkers` gives the processes it starts. */
const kept = keptAttempts<Asked>({ root: ROOT, program: import.meta.filename, mark: (attempt) => attempt })

/** The config with the paths that this machine gives: the default root is that of the row, and a runner has another `TMPDIR`. */
function settled(config: Start['config']): Start['config'] {
  const [account] = config.accounts
  return { ...config, root: config.root ?? join(tmpdir(), 'system-attempts'), accounts: [{ ...account!, configDir: resolvePath(ROOT, 'accounts', account!.configDir ?? account!.ref) }] }
}

/** The Worker of the row for `config`. Without a token and a subprocess service it can only `settle`. The repositories stay in view of its commands: git in the worktree reads them. */
function workerOf(config: Start['config'], token?: string, subprocess?: SubprocessRuntime): Worker {
  const own = ['attempts', 'tmp', 'accounts'].map((name) => join(ROOT, name))
  const denyRead = Array.isArray(config.denyRead) ? [...(config.denyRead as unknown[]), ...own] : (config.denyRead ?? own)
  const credentials = { resolve: async () => (token === undefined ? undefined : { value: token }) }
  return claudeCodeWorkers({ ...config, denyRead }, { subprocess: subprocess!, credentials })[0]!
}

/** What a short command of this machine prints. */
const said = (file: string, args: string[]) => new Promise<string>((done, fail) => {
  const child = execFile(file, args, { cwd: '/', env: workerEnv(), timeout: 30_000, killSignal: 'SIGKILL' }, (error, stdout, stderr) => {
    if (error) fail(new Error(`${file}: ${stderr.trim().slice(0, 500) || error.message}`))
    else done(stdout.trim().slice(0, 200))
  })
  child.stdin?.on('error', () => {})
  child.stdin?.end()
})

/** The versions of what an Attempt needs here, and why none can run. */
async function able(config: Start['config']): Promise<{ git: string; claude: string; unable?: string }> {
  const found = { git: '', claude: '' }
  try {
    if (process.platform !== 'linux') throw new Error(`it runs on ${process.platform}, not on Linux`)
    found.git = (await git('/', ['--version'])).trim()
    // Refuses a config that is not one of the row.
    workerOf(config)
    found.claude = await said(typeof config.command === 'string' ? config.command : 'claude', ['--version']).catch((error: unknown) => {
      throw new Error(`the Claude Code CLI does not run: ${message(error)}`)
    })
    await said('flock', ['--version'])
    await probeNamespace()
    if (config.sandbox === true) {
      // What the CLI makes its sandbox of, inside the namespace that every Attempt has.
      const [file, ...args] = inNamespace(['bwrap', '--dev-bind', '/', '/', '--unshare-net', '--unshare-pid', '--proc', '/proc', '--', '/bin/true'])
      await Promise.all([said('socat', ['-V']), said(file!, args)]).catch((error: unknown) => {
        throw new Error(`the sandbox that the config asks for cannot be made: ${message(error)}`)
      })
    }
    return found
  } catch (error) {
    return { ...found, unable: message(error) }
  }
}

/** Does `act` while no other call starts, stops or removes the Attempt. The kernel frees the lock when this process ends, however it ends. */
async function locked<T>(attempt: string, act: () => Promise<T>): Promise<T> {
  mkdirSync(LOCKS, { recursive: true, mode: 0o700 })
  const holder = spawn('flock', ['-w', String(LOCK_S), join(LOCKS, attempt), 'sh', '-c', 'echo held; exec cat'], { env: { PATH: process.env.PATH }, stdio: ['pipe', 'pipe', 'ignore'] })
  const ended = once(holder, 'close')
  // Its error is told by the race.
  ended.catch(() => {})
  await Promise.race([once(holder.stdout, 'data'), ended.then(() => { throw new Error(`another call for Attempt ${attempt} is still under way`) })])
  try {
    return await act()
  } finally {
    holder.stdin.end()
    await ended
  }
}

async function hello({ repository, config }: Extract<Request, { request: 'hello' }>) {
  await kept.sweep((asked) => (Number(asked?.config.timeoutMinutes) || 60) * 60_000 + ABANDONED_MS, remove)
  for (const name of list(LOCKS)) {
    if (!existsSync(kept.directory(name)) && !kept.isStopped(name) && Date.now() - statSync(join(LOCKS, name)).mtimeMs > ABANDONED_MS) rmSync(join(LOCKS, name), { force: true })
  }
  const path = repositoryPath(repository)
  const has = existsSync(path) ? (await git(path, ['for-each-ref', '--sort=-creatordate', '--count=64', '--format=%(objectname)', 'refs/workers/', 'refs/system/artifacts/'])).split('\n').filter(Boolean) : []
  return { protocol: PROTOCOL, platform: `${process.platform}-${process.arch}`, node: process.version, ...(await able(settled(config))), has: [...new Set(has)] }
}

/** Brings the commits that `asked` names into the repository kept here. A bundle that lacks one is refused. */
async function receiveCommits({ repository: name, worker: { base, kept: earlier } }: Asked, bundle: string | undefined): Promise<void> {
  if (!base) return
  const repository = repositoryPath(name)
  const named = [...new Set([base.commit, ...(earlier === undefined ? [] : [earlier])])]
  mkdirSync(join(ROOT, 'tmp'), { recursive: true, mode: 0o700 })
  const scratch = mkdtempSync(join(ROOT, 'tmp', 'bundle~'))
  try {
    await receive(repository, undefined, [], {})
    if (bundle !== undefined) {
      const file = join(scratch, 'bundle')
      writeFileSync(file, bundle, 'base64')
      const heads = (await git(repository, ['bundle', 'list-heads', file])).split('\n').map((line) => [line.slice(0, 40), line.slice(41)] as const)
      const refspecs = named.flatMap((commit) => heads.filter(([head]) => head === commit).slice(0, 1).map(([, ref]) => `+${ref}:${sentRef(commit)}`))
      if (refspecs.length > 0) await receive(repository, file, refspecs, {})
    }
    for (const commit of named) {
      if ((await resolve(repository, commit)) !== commit) throw new Error(`the commit ${commit} was not sent`)
      await git(repository, ['update-ref', sentRef(commit), commit])
    }
    if ((await resolve(repository, base.commit, 'tree')) !== base.tree) throw new Error(`the tree ${base.tree} is not that of the commit ${base.commit}`)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

const start = ({ request: _, attempt, token, bundle, ...given }: Start) => locked(attempt, async () => {
  if (kept.isStopped(attempt)) throw new Error(`Attempt ${attempt} was stopped`)
  const asked = { ...given, config: settled(given.config) }
  if (!there(kept.directory(attempt))) {
    const { unable } = await able(asked.config)
    if (unable !== undefined) throw new Error(`no Attempt can run here: ${unable}`)
    await receiveCommits(asked, bundle)
    kept.make(attempt, asked)
  }
  if (!isDeepStrictEqual(kept.askedIn(kept.directory(attempt)), asked)) throw new Error(`Attempt ${attempt} was started for another request`)
  await kept.begin(attempt, JSON.stringify(token))
  return { state: 'started' }
})

/** The commit an Attempt starts from, in the repository kept here. */
const baseOf = ({ repository, worker: { base } }: Asked) => ({ base: base && { repository: repositoryPath(repository), ...base } })

/** The runner of one Attempt. */
async function run(attempt: string): Promise<void> {
  let text = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk
  let token: string
  try {
    token = JSON.parse(text)
  } catch {
    // The call that started this runner ended before it gave the token. The next start leaves another runner.
    return
  }
  if (!kept.claim(attempt)) return
  const signal = kept.ending()
  // A stop leaves its mark before it looks for a runner: either it finds this one, or it is seen here.
  if (kept.isStopped(attempt)) return
  const asked = kept.askedIn(kept.directory(attempt))!
  const ctx = new Context()
  let result: WorkerResult
  try {
    mkdirSync(kept.temporary(attempt), { recursive: true, mode: 0o700 })
    await ctx.plugin(LocalSubprocess)
    result = await workerOf(asked.config, token, ctx.get('subprocess')!).run({ ...asked.worker, ...baseOf(asked), attempt, signal })
  } catch (error) {
    result = { status: 'failed', reason: `the Attempt could not be run: ${message(error)}` }
  }
  await finish(attempt, asked, result, token)
  await ctx.fiber.dispose()
}

/** The end of `text` within the bound, under a line that says what is missing. */
function bounded(text: string): string {
  const bytes = Buffer.from(text)
  if (bytes.length <= TEXT_BYTES) return text
  let from = bytes.length - TEXT_BYTES
  // Not in the middle of a character.
  while ((bytes[from]! & 0xc0) === 0x80) from++
  return `[... the first ${from} of ${bytes.length} bytes were cut on the machine of the Attempt ...]\n${bytes.toString('utf8', from)}`
}

/** Keeps a result for `fetch`: within the bounds of an answer, without the token, and with its change as a bundle. */
async function finish(attempt: string, asked: Asked, whole: WorkerResult, token?: string): Promise<void> {
  // A CLI or a command of the Worker can have printed it. A token is text that JSON does not escape.
  const { change, log, prompt, ...said } = token === undefined ? whole : (JSON.parse(JSON.stringify(whole).replaceAll(JSON.stringify(token).slice(1, -1), '[token]')) as WorkerResult)
  let result: Outcome['result'] = said
  /** What cannot be answered fails the Attempt. One that was cancelled stays that. */
  const fail = (reason: string) => {
    result = { ...result, status: result.status === 'cancelled' ? 'cancelled' : 'failed', reason: [result.reason, reason].filter(Boolean).join('; ') }
  }
  const size = Buffer.byteLength(JSON.stringify(result))
  if (size > TEXT_BYTES) {
    const { status, usage, quota, model, unavailable } = result
    result = { status, ...(usage && { usage }), ...(quota && { quota }), ...(model === undefined ? {} : { model }), ...(unavailable && { unavailable }) }
    fail(`the result has ${size} bytes besides its log, and the answer of another machine takes at most ${TEXT_BYTES}`)
  }
  if (log !== undefined) result.log = bounded(log)
  if (prompt !== undefined) result.prompt = bounded(prompt)
  if (change) {
    const { repository, ...named } = change
    try {
      if (change.commit !== asked.worker.base!.commit) {
        const file = join(kept.directory(attempt), 'change.bundle')
        await git(repository, ['bundle', 'create', '--quiet', file, changeRef(attempt), `^${asked.worker.base!.commit}`])
        const { size } = statSync(file)
        if (size > CHANGE_BYTES) {
          rmSync(file)
          throw new Error(`it needs ${size} bytes, and the answer of another machine takes at most ${CHANGE_BYTES}`)
        }
      }
      result.change = named
    } catch (error) {
      fail(`the change ${change.commit} cannot be sent: ${message(error)}`)
    }
  }
  kept.finish(attempt, JSON.stringify(result))
}

async function fetched(attempt: string) {
  const file = join(kept.directory(attempt), 'change.bundle')
  if (!kept.done(attempt)) throw new Error(`Attempt ${attempt} has no result: it is ${(await kept.status(attempt)).state}`)
  const result = kept.fetched(attempt) as Outcome['result']
  return { result, ...(result.change && there(file) ? { bundle: readFileSync(file, 'base64') } : {}) }
}

/** Ends the Attempt as a cancel of the Host does, and returns once no process has its mark. The runner writes its result first. */
async function end(attempt: string): Promise<void> {
  const alive = async () => (there(join(kept.directory(attempt), 'runner')) ? kept.runner(attempt) : undefined)
  const runner = await alive()
  if (runner !== undefined) {
    try {
      process.kill(runner, 'SIGTERM')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
    }
    for (const until = performance.now() + END_MS; (await alive()) !== undefined && performance.now() < until;) await delay(50)
  }
  if (!(await settleAttempt(attempt))) throw new Error(`processes of Attempt ${attempt} remain`)
}

/** What a runner that is gone left, settled as by a Host that starts again. */
async function settle(attempt: string, asked: Asked) {
  const { work, step, produces } = asked.worker
  const left = await workerOf(asked.config).settle!(attempt, { work, step, ...(produces && { produces }), ...baseOf(asked) })
  if (left === false) throw new Error(`processes of Attempt ${attempt} remain`)
  return left === true ? {} : left
}

async function stop(attempt: string) {
  kept.markStopped(attempt)
  return locked(attempt, async () => {
    await end(attempt)
    const asked = there(kept.directory(attempt)) ? kept.askedIn(kept.directory(attempt)) : undefined
    if (asked && !kept.done(attempt)) {
      const { change, reason } = await settle(attempt, asked)
      await finish(attempt, asked, { status: 'cancelled', reason: ['cancelled; its runner had ended without a result', reason].filter(Boolean).join('; '), ...(change && { change }) })
    }
    return { state: 'stopped' }
  })
}

async function remove(attempt: string) {
  kept.markStopped(attempt)
  return locked(attempt, async () => {
    await end(attempt)
    const dir = kept.directory(attempt)
    const asked = kept.askedIn(dir)
    if (asked) {
      await settle(attempt, asked)
      const place = join(resolved(asked.config.root!), attempt)
      if (there(place)) throw new Error(`files cannot be deleted there and stay in ${place}`)
      const repository = repositoryPath(asked.repository)
      if (asked.worker.base && existsSync(repository)) {
        const change = await resolve(repository, changeRef(attempt))
        for (const ref of [changeRef(attempt), ...(change === undefined ? [] : [`refs/system/artifacts/${change}`])]) await git(repository, ['update-ref', '-d', ref])
      }
    }
    rmSync(kept.temporary(attempt), { recursive: true, force: true })
    // What an earlier call that was cut short left too. The directory gives up its name whole, so no part of it reads as an Attempt that is gone.
    const clear = () => list(kept.attempts).filter((name) => name.startsWith(`${attempt}~`)).forEach((name) => rmSync(join(kept.attempts, name), { recursive: true, force: true }))
    clear()
    if (there(dir)) renameSync(dir, `${dir}~removed`)
    clear()
    return { state: 'removed' }
  })
}

await serve(run, async (question) => {
  const { request: asks, protocol } = (question ?? {}) as { request?: unknown; protocol?: unknown }
  // Before the rest: a Host of another protocol may send what this one does not know.
  if (asks === 'hello' && protocol !== PROTOCOL) throw new Error(`this program speaks protocol ${PROTOCOL}, not ${String(protocol).slice(0, 20)}`)
  const request = requestOf(requestSchema, question)
  mkdirSync(ROOT, { recursive: true, mode: 0o700 })
  switch (request.request) {
    case 'hello': return hello(request)
    case 'start': return start(request)
    case 'status': return kept.status(request.attempt)
    case 'stop': return stop(request.attempt)
    case 'fetch': return fetched(request.attempt)
    case 'remove': return remove(request.attempt)
  }
})
