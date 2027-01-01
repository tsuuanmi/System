#!/usr/bin/env node
/**
 * The program on another machine that runs Attempts of the row `claude-code` for a Host, called for one request at a time
 * (`../src/machine-protocol.ts`). It never calls the Host and holds no queue. The run and the settlement are those of
 * `../src/claude-code.ts`. Everything it keeps is in `~/.system-workers`, as `@system/work/elsewhere` lays it out, and
 *
 *   id                   made once: `hello` gives a digest of it and of the machine's own ID, every other request names that, and one that names another is refused
 *   accounts/            the config directories of Accounts whose `configDir` is no absolute path
 *   locks/<Attempt ID>   held by the one call that starts, stops or removes the Attempt
 *
 * The worktree of an Attempt is under the `root` of its config, as on the Host.
 *
 * `worker-machine.ts run <Attempt ID>` is the runner; `start` leaves it behind in a session of its own, so it outlives the
 * connection. The token of the Account reaches it on its stdin and is written nowhere.
 */
import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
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
import { bundle, TooLarge } from '@system/work/ssh'
import { claudeCodeWorkers } from '../src/claude-code.ts'
import { filesStayAt, resolved, workerEnv } from '../src/index.ts'
import { ANOTHER_MACHINE, CHANGE_BYTES, PROTOCOL, requestSchema, TEXT_BYTES, type Outcome, type Request, type Start } from '../src/machine-protocol.ts'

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
/** How long the bundle of a change may take. */
const BUNDLE_MS = 10 * 60_000
/**
 * How long the change of a stopped Attempt may take here, where no Host that exits after 10 s waits for it. With the 5 s that a
 * Worker may use to end it leaves the Host, which waits 25 s, 8 s for its calls.
 */
const STOPPED_LIMIT_MS = 12_000
/** How long a call waits for another one of the same Attempt. */
const LOCK_S = 60

type Asked = Omit<Start, 'request' | 'id' | 'attempt' | 'token' | 'bundle'>
/** The mark is the Attempt ID itself, which `claudeCodeWorkers` gives the processes it starts. */
const kept = keptAttempts<Asked>({ root: ROOT, program: import.meta.filename, mark: (attempt) => attempt })

const ID = join(ROOT, 'id')
/**
 * Which machine this is, for a Host whose address for it can lead to another one, also one that shares this home and sees no
 * process of this one. A restart changes nothing of it. Like the claim of a runner, the file is there whole or not at all.
 */
function identity(): string {
  if (!there(ID)) {
    const own = `${ID}~${process.pid}`
    writeFileSync(own, randomUUID(), { mode: 0o600, flush: true })
    try {
      linkSync(own, ID)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    } finally {
      rmSync(own, { force: true })
    }
  }
  const machine = readFileSync('/etc/machine-id', 'utf8').trim()
  if (machine === '') throw new Error('/etc/machine-id is empty')
  return createHash('sha256')
    .update(`${readFileSync(ID, 'utf8')} ${machine}`)
    .digest('hex')
}
/** Whether a request with `id` is for this machine. What cannot be read proves nothing, so then it is not. */
function isOwn(id: unknown): boolean {
  try {
    return there(ID) && id === identity()
  } catch {
    return false
  }
}

/** The root of a config that names none. It is no matter of the `TMPDIR` of a call, and the CLI's sandbox takes no longer path. */
const DEFAULT_ROOT = '/tmp/system-attempts'
/** The config with the paths that this machine gives. */
function settled(config: Start['config']): Start['config'] {
  const [account] = config.accounts
  return {
    ...config,
    root: config.root ?? DEFAULT_ROOT,
    accounts: [{ ...account!, configDir: resolvePath(ROOT, 'accounts', account!.configDir ?? account!.ref) }],
  }
}

/** The Worker of the row for `config`. Without a token and a subprocess service it can only `settle`. The repositories stay in view of its commands: git in the worktree reads them. */
function workerOf(config: Start['config'], token?: string, subprocess?: SubprocessRuntime): Worker {
  const own = ['attempts', 'tmp', 'accounts'].map((name) => join(ROOT, name))
  const denyRead = Array.isArray(config.denyRead) ? [...(config.denyRead as unknown[]), ...own] : (config.denyRead ?? own)
  const credentials = { resolve: async () => (token === undefined ? undefined : { value: token }) }
  // Quiet, so that an output which was cut ends where the CLI did: `withoutToken` looks there.
  const namespace: typeof inNamespace = (argv, ...options) => inNamespace(argv, ...options, { profile: 'signals', quiet: true })
  const deps = { subprocess: subprocess!, credentials, namespace, stoppedLimitMs: STOPPED_LIMIT_MS, asksVersion: false as const }
  return claudeCodeWorkers({ ...config, denyRead }, deps)[0]!
}

/** `text` without the start of the token at its end, where a cut can have left one. */
function withoutStart(text: string, token: string): string {
  for (let length = token.length - 1; length > 0; length--) if (text.endsWith(token.slice(0, length))) return text.slice(0, -length)
  return text
}

/** The service, whose collected output has `[token]` for the token: the row cuts pieces out of that output, and in a piece the token would not be found. */
function withoutToken(subprocess: SubprocessRuntime, token: string): SubprocessRuntime {
  const spawn: SubprocessRuntime['spawn'] = (spec) => {
    const handle = subprocess.spawn(spec)
    // Only the output of a command that a signal ended can end inside the token. The shell of the namespace gives 128 and the number for one.
    let cut = true
    handle.done.then(
      ({ exitCode }) => (cut = exitCode === null || exitCode > 128),
      () => {},
    )
    for (const reader of Object.values(handle.collected)) {
      const readFrom = reader.readFrom.bind(reader)
      reader.readFrom = (from: number) => {
        const read = readFrom(from)
        let text = read.text.replaceAll(token, '[token]')
        if (cut) text = withoutStart(text, token)
        // The service keeps the end of a long output, which can begin inside the token.
        for (let at = 1; read.lossy && at < token.length; at++) {
          if (!text.startsWith(token.slice(at))) continue
          text = text.slice(token.length - at)
          break
        }
        return { ...read, text }
      }
    }
    return handle
  }
  return { spawn } as SubprocessRuntime
}

/** What a short command of this machine prints. */
const said = (file: string, args: string[]) =>
  new Promise<string>((done, fail) => {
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
async function locked<T>(attempt: string, act: () => Promise<T>, how = ['-w', String(LOCK_S)]): Promise<T> {
  mkdirSync(LOCKS, { recursive: true, mode: 0o700 })
  const holder = spawn('flock', [...how, join(LOCKS, attempt), 'sh', '-c', 'echo held; exec cat'], {
    env: { PATH: process.env.PATH },
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const ended = once(holder, 'close')
  // Its error is told by the race.
  ended.catch(() => {})
  await Promise.race([
    once(holder.stdout, 'data'),
    ended.then(() => {
      throw new Error(`another call for Attempt ${attempt} is still under way`)
    }),
  ])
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
    if (!existsSync(kept.directory(name)) && !kept.isStopped(name) && Date.now() - statSync(join(LOCKS, name)).mtimeMs > ABANDONED_MS)
      rmSync(join(LOCKS, name), { force: true })
  }
  const path = repositoryPath(repository)
  const has = existsSync(path)
    ? (await git(path, ['for-each-ref', '--sort=-creatordate', '--count=64', '--format=%(objectname)', 'refs/workers/', 'refs/system/artifacts/']))
        .split('\n')
        .filter(Boolean)
    : []
  return {
    protocol: PROTOCOL,
    id: identity(),
    platform: `${process.platform}-${process.arch}`,
    node: process.version,
    ...(await able(settled(config))),
    has: [...new Set(has)],
  }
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
      const refspecs = named.flatMap((commit) =>
        heads
          .filter(([head]) => head === commit)
          .slice(0, 1)
          .map(([, ref]) => `+${ref}:${sentRef(commit)}`),
      )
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

const start = ({ request: _, id: __, attempt, token, bundle, ...given }: Start) =>
  locked(attempt, async () => {
    if (kept.isStopped(attempt)) throw new Error(`Attempt ${attempt} was stopped`)
    const asked = { ...given, config: settled(given.config) }
    if (!there(kept.directory(attempt))) {
      // Refused before anything is kept of this one: `stop` and `remove` settle what is kept, and would take the directory for its own.
      const place = placeOf(attempt, asked)
      if (there(place)) throw new Error(`${place} is there already: an earlier Attempt with this ID left it`)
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

/** The directory of an Attempt with its worktree, as `runAttempt` names it. */
const placeOf = (attempt: string, { config }: Asked) => join(resolved(config.root!), attempt)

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
    result = await workerOf(asked.config, token, withoutToken(ctx.get('subprocess')!, token)).run({ ...asked.worker, ...baseOf(asked), attempt, signal })
  } catch (error) {
    result = { status: 'failed', reason: `the Attempt could not be run: ${message(error)}` }
  }
  finish(attempt, result, token)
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

/** What cannot be answered fails the Attempt. One that was cancelled stays that. */
const failed = (result: Outcome['result'], reason: string): Outcome['result'] => ({
  ...result,
  status: result.status === 'cancelled' ? 'cancelled' : 'failed',
  reason: [result.reason, reason].filter(Boolean).join('; '),
})

/** What a result too large for an answer keeps of where its files stay, in characters: more than the longest path and the start of why. */
const STAY_CHARS = 5_000

/** Keeps a result for `fetch`: within the bounds of an answer and without the token. */
function finish(attempt: string, whole: WorkerResult, token?: string): void {
  // It can also be in the name of a file, or in the output as JSON has it.
  // The protocol has no `blocked`: the Host takes a block that is said here for a sign-out.
  const {
    change,
    log,
    prompt,
    blocked: _,
    ...said
  } = token === undefined ? whole : (JSON.parse(JSON.stringify(whole).replaceAll(JSON.stringify(token).slice(1, -1), '[token]')) as WorkerResult)
  let result: Outcome['result'] = said
  // A name or a reason that was cut says so there.
  if (token !== undefined && result.reason !== undefined)
    result.reason = result.reason
      .split('…')
      .map((part, at, parts) => (at < parts.length - 1 ? withoutStart(part, token) : part))
      .join('…')
  const size = Buffer.byteLength(JSON.stringify(result))
  if (size > TEXT_BYTES) {
    const { status, reason = '', usage, quota, model, unavailable, timedOut } = result
    // The Host has the files removed unless the reason says that they stay.
    const from = filesStayAt(reason, attempt)
    result = failed(
      {
        status,
        ...(from >= 0 && { reason: reason.slice(from, from + STAY_CHARS) }),
        ...(usage && { usage }),
        ...(quota && { quota }),
        ...(model === undefined ? {} : { model }),
        ...(unavailable && { unavailable }),
        ...(timedOut && { timedOut }),
      },
      `the result has ${size} bytes besides its log, and the answer of another machine takes at most ${TEXT_BYTES}`,
    )
  }
  if (log !== undefined) result.log = bounded(log)
  if (prompt !== undefined) result.prompt = bounded(prompt)
  if (change) {
    const { repository: _, ...named } = change
    result.change = named
  }
  kept.finish(attempt, JSON.stringify(result))
}

/** The result, with its change as a bundle that each call makes anew from the commit, which may have no ref: one that could not be made is made by the next. */
async function fetched(attempt: string): Promise<Outcome> {
  if (!kept.done(attempt)) throw new Error(`Attempt ${attempt} has no result: it is ${(await kept.status(attempt)).state}`)
  const result = kept.fetched(attempt) as Outcome['result']
  const { change, ...rest } = result
  const {
    repository,
    worker: { base },
  } = kept.askedIn(kept.directory(attempt))!
  if (!change || change.commit === base!.commit) return { result }
  try {
    const made = await bundle(repositoryPath(repository), change.commit, [base!.commit], changeRef(attempt), {
      attempt,
      limitMs: BUNDLE_MS,
      limit: CHANGE_BYTES,
      within: kept.directory(attempt),
    })
    return { result, bundle: made!.toString('base64') }
  } catch (error) {
    if (error instanceof TooLarge)
      return {
        result: failed(
          rest,
          `the change ${change.commit} cannot be sent: it needs ${error.bytes} bytes, and the answer of another machine takes at most ${CHANGE_BYTES}`,
        ),
      }
    throw new Error(`the change ${change.commit} cannot be sent now: ${message(error)}`)
  }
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
    for (const until = performance.now() + END_MS; (await alive()) !== undefined && performance.now() < until; ) await delay(50)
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

/** An Attempt gets its directory late in its start, so `unknown` is said only while no call holds its lock. */
async function status(attempt: string) {
  const seen = await kept.status(attempt)
  return seen.state === 'unknown' && there(join(LOCKS, attempt)) ? locked(attempt, () => kept.status(attempt), ['--shared', '--nonblock']) : seen
}

const stop = (attempt: string) =>
  kept.stopping(attempt, 'ended', () =>
    locked(attempt, async () => {
      await end(attempt)
      const asked = there(kept.directory(attempt)) ? kept.askedIn(kept.directory(attempt)) : undefined
      if (asked && !kept.done(attempt)) {
        const { change, reason } = await settle(attempt, asked)
        finish(attempt, {
          status: 'cancelled',
          reason: ['cancelled; its runner had ended without a result', reason].filter(Boolean).join('; '),
          ...(change && { change }),
        })
      }
      return { state: 'stopped' }
    }),
  )

const remove = (attempt: string) =>
  kept.stopping(attempt, 'ended and removed', () =>
    locked(attempt, async () => {
      await end(attempt)
      const dir = kept.directory(attempt)
      const asked = kept.askedIn(dir)
      if (asked) {
        await settle(attempt, asked)
        const place = placeOf(attempt, asked)
        if (there(place)) throw new Error(`files cannot be deleted there and stay in ${place}`)
        const repository = repositoryPath(asked.repository)
        if (asked.worker.base && existsSync(repository)) {
          // The ref may never have been written; the result names the change then.
          const change =
            (await resolve(repository, changeRef(attempt))) ?? (kept.done(attempt) ? (kept.fetched(attempt) as Outcome['result']).change?.commit : undefined)
          // The ref that names the change goes last: a removal that was cut short finds the other by it.
          for (const ref of [...(change === undefined ? [] : [`refs/system/artifacts/${change}`]), changeRef(attempt)])
            await git(repository, ['update-ref', '-d', ref])
        }
      }
      rmSync(kept.temporary(attempt), { recursive: true, force: true })
      // What an earlier call that was cut short left too. The directory gives up its name whole, so no part of it reads as an Attempt that is gone.
      const clear = () =>
        list(kept.attempts)
          .filter((name) => name.startsWith(`${attempt}~`))
          .forEach((name) => rmSync(join(kept.attempts, name), { recursive: true, force: true }))
      clear()
      if (there(dir)) renameSync(dir, `${dir}~removed`)
      clear()
      return { state: 'removed' }
    }),
  )

await serve(run, async (question) => {
  const { request: asks, protocol, id } = (question ?? {}) as { request?: unknown; protocol?: unknown; id?: unknown }
  // Before the rest: a Host of another protocol may send what this one does not know.
  if (asks === 'hello' && protocol !== PROTOCOL) throw new Error(`this program speaks protocol ${PROTOCOL}, not ${String(protocol).slice(0, 20)}`)
  if (asks !== 'hello' && !isOwn(id)) throw new Error(ANOTHER_MACHINE)
  const request = requestOf(requestSchema, question)
  mkdirSync(ROOT, { recursive: true, mode: 0o700 })
  switch (request.request) {
    case 'hello':
      return hello(request)
    case 'start':
      return start(request)
    case 'status':
      return status(request.attempt)
    case 'stop':
      return stop(request.attempt)
    case 'fetch':
      return fetched(request.attempt)
    case 'remove':
      return remove(request.attempt)
  }
})
