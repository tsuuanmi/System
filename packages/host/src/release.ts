/**
 * The install in the Host home and its one command, `host update`: a clone of the repository (`source/`), one detached
 * worktree per release (`releases/<commit>/`), the symlink `current` that a Host start runs, and the launcher
 * `bin/system`. An update switches `current` to a release only when that release boots, and switches back when the Host
 * does not come up on it. It changes code, and the links to its skills in the home directory: the store, the attachments and the
 * Accounts are never touched.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve as resolvePath } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ApiError } from '@system/api'
import { call, socketPath } from '@system/api/socket'
import { addWorktree, git, GitError, removeWorktree, resolve } from '@system/git'
import { ATTEMPT_ENV, settleAttempt } from '@system/work/processes'
import { parse } from 'yaml'
import { acquireLock, LockHeld } from './lock.ts'
import { serviceFor, type Known, type Service } from './service.ts'

/** The update failed and `current` names what it named before; the message says why. */
export class UpdateFailed extends Error {}

const TRIAL_FILES = [
  ['cordis.patch.yml', 0o644],
  ['.credentials.yaml', 0o600],
] as const
const TRIAL = 'system-trial-'
/** The names `mkdtemp` makes from `TRIAL`. */
const TRIAL_NAME = /^system-trial-[A-Za-z0-9]{6}$/
/** The signals that end an update. */
const ENDS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
const VERIFY_LIMIT_MS = 300_000
/** A remote may accept and stay silent. A clone brings the whole history, a fetch what is new. */
const LIMITS = { fetchMs: 300_000, cloneMs: 1_800_000 }
/** A Host of the home that leaves this many asks in a row unanswered is silent: the update fails instead of going on without it. */
const SILENT_ASKS = 3
/** What is read of the standard output of the trial's `host check`: a readiness report is far smaller. */
const REPORT_LIMIT = 100_000

/** Is `root` (a real path) a release of `home` (a real path)? Pure: it looks at the two paths only. */
export function inRelease(home: string, root: string): boolean {
  const inside = relative(join(home, 'releases'), root)
  return inside !== '' && !inside.startsWith('..') && !isAbsolute(inside)
}

/** The launcher path a unit names: `current` of the home for code that runs from one of its releases, else the file itself. */
export function unitLauncher(home: string, root: string, own: string): string {
  return inRelease(home, root) ? join(home, 'current', 'packages', 'host', 'bin', 'host.ts') : own
}

export const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

/** The text of `bin/system`: it runs the bin of the release `current` names.
 * Contract between releases: updaters of earlier and later releases call this export with (home, node).
 */
export function launcherText(home: string, node: string): string {
  return `#!/bin/sh
# Written by \`system update\`. Runs the release that \`current\` names in this Host home.
export SYSTEM_HOME=${quote(home)}
# What install.sh puts before the programs of the system, as in the unit it writes.
[ ! -d "$SYSTEM_HOME/tools/bin" ] || PATH="$SYSTEM_HOME/tools/bin:$PATH"
PATH=${quote(dirname(node))}:"$PATH"; export PATH
node=${quote(node)}
current="$SYSTEM_HOME/current"
case "\${1-}" in
  mcp) shift; exec "$node" "$current/packages/mcp/bin/mcp.ts" "$@" ;;
  update|unit|backup) exec "$node" "$current/packages/host/bin/host.ts" "$@" ;;
  *) exec "$node" "$current/packages/cli/bin/system.ts" "$@" ;;
esac
`
}

interface Status {
  ready: boolean
  /** Absent from a Host that predates it. */
  root?: string
  /** Absent from a Host that predates it. */
  pid?: number
  works: { running: number }
}

/** What the Host of `home` says: undefined when none listens, `silent` when one listens and does not answer in time. */
async function ask(home: string, timeoutMs: number): Promise<Status | undefined | 'silent'> {
  try {
    return await call(socketPath(home), 'host.status', {}, { timeoutMs })
  } catch (error) {
    if (error instanceof ApiError && error.code === 'not_connected') return undefined
    if (error instanceof ApiError && error.code === 'not_answering') return 'silent'
    throw error
  }
}

/** What `ask` says; a Host that does not answer is asked again. */
async function askAgain(home: string, timeoutMs: number): Promise<Status | undefined | 'silent'> {
  for (let silent = 0; silent < SILENT_ASKS; silent++) {
    const status = await ask(home, timeoutMs)
    if (status !== 'silent') return status
  }
  return 'silent'
}

/** What the Host of `home` says before the switch, or undefined when none listens. One that stays silent fails the update. */
async function askHost(home: string, timeoutMs: number): Promise<Status | undefined> {
  const status = await askAgain(home, timeoutMs)
  if (status !== 'silent') return status
  throw new UpdateFailed(
    `a Host of ${home} listens and does not answer (${SILENT_ASKS} asks in a row); nothing was changed. Run the update again once it answers or is stopped`,
  )
}

/** What a Host that answered before says once it answers again: its service starts one that failed after a pause. One that stays away, as when a person stopped it, fails the update. */
async function askReturning(home: string, wait: Sleep): Promise<Status> {
  const seconds = VERIFY_LIMIT_MS / 1000
  for (let waited = 0; waited < seconds; waited++) {
    const status = await askHost(home, 3000)
    if (status) return status
    if (waited === 0) say(`the Host stopped answering; waiting at most ${seconds} s for it to answer again`)
    await wait(1000)
  }
  throw new UpdateFailed(
    `the Host of ${home} answered before, and no Host has answered for ${seconds} s; nothing was changed. Start it and run the update again; if it is to stay stopped, run the update again as it is: with no Host listening it only switches`,
  )
}

type Sleep = (ms: number) => Promise<unknown>
const sleep: Sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const say = (text: string) => process.stderr.write(`host update: ${text}\n`)

/**
 * Run a command and return the start of its standard output (at most about REPORT_LIMIT characters) and the end of its
 * standard error. With `show` both go to our standard error, and no standard output is returned. `started` is given its process.
 */
function capture(
  command: string,
  args: string[],
  { show = false, ...options }: { cwd?: string; env?: NodeJS.ProcessEnv; show?: boolean } = {},
  started?: (child: ChildProcess) => void,
): Promise<{ code: number | null; stdout: string; stderr: string; missing: boolean }> {
  return new Promise((done) => {
    const child = spawn(command, args, { ...options, stdio: ['ignore', show ? 2 : 'pipe', 'pipe'] })
    started?.(child)
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < REPORT_LIMIT) stdout += chunk.toString()
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      if (show) process.stderr.write(chunk)
      stderr = (stderr + chunk.toString()).slice(-2000)
    })
    child.on('error', (error: NodeJS.ErrnoException) => done({ code: null, stdout: '', stderr: error.message, missing: error.code === 'ENOENT' }))
    child.on('close', (code) => done({ code, stdout, stderr, missing: false }))
  })
}

function point(home: string, commit: string): void {
  const temporary = join(home, `.current-${process.pid}`)
  rmSync(temporary, { force: true })
  symlinkSync(join('releases', commit), temporary)
  renameSync(temporary, join(home, 'current'))
}

/**
 * Keep the links in the home directory that bring the common skills and instructions of `release`, which `current` names, to
 * the clients of this machine. Only for the Host home `~/.system`. A link that is missing is made, one that leads into
 * `current` and opens nothing is removed, and anything else stays. What cannot be done is said, and never fails the update.
 */
function linkSkills(home: string, release: string): void {
  const failed = (what: string, error: unknown) => say(`could not ${what}: ${(error as Error).message.split('\n')[0]}`)
  const user = homedir()
  const current = join(user, '.system', 'current')
  /** Where in `current` the link `path` leads; undefined when it leads elsewhere or is no link. */
  const leads = (path: string): string | undefined => {
    const text = readlinkOrNull(path)
    if (text === null) return undefined
    const target = resolvePath(realpathSync(dirname(path)), text)
    return [current, join(home, 'current')].map((from) => relative(from, target)).find((inside) => inside !== '' && !inside.startsWith('..'))
  }
  try {
    if (!existsSync(dirname(current)) || realpathSync(dirname(current)) !== home) return
    const own = join('packages', 'mcp', 'skills')
    const workflow = join(release, 'packages', 'work', 'workflows', 'development.yml')
    // An earlier release can lack either.
    const steps = existsSync(workflow) ? (parse(readFileSync(workflow, 'utf8')) as { steps: { skills?: string[] }[] }).steps : []
    const skills = [
      ...(existsSync(join(release, own))
        ? readdirSync(join(release, own), { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => join(own, entry.name))
        : []),
      ...steps.flatMap((step) => step.skills ?? []).map((name) => join('.agents', 'skills', name)),
    ]
    const clients = ['.agents', '.claude', join('.gemini', 'config')].filter((client) => client === '.agents' || existsSync(join(user, client)))
    for (const [dir, sources] of [
      [join(user, '.agents'), [join('.agents', 'shared', 'AGENTS.md')]],
      ...clients.map((client) => [join(user, client, 'skills'), skills]),
    ] as [string, string[]][]) {
      try {
        for (const name of existsSync(dir) ? readdirSync(dir) : []) {
          const path = join(dir, name)
          if (leads(path) !== undefined && !statSync(path, { throwIfNoEntry: false })) rmSync(path)
        }
        for (const source of sources.filter((source) => existsSync(join(release, source)))) {
          const path = join(dir, basename(source))
          if (!lstatSync(path, { throwIfNoEntry: false })) {
            mkdirSync(dir, { recursive: true })
            symlinkSync(join(current, source), path)
          } else if (leads(path) !== source) say(`${path} is not the link to ${join(current, source)}; it is left as it is`)
        }
      } catch (error) {
        failed(`keep the links in ${dir}`, error)
      }
    }
  } catch (error) {
    failed(`keep the links to the skills of ${release}`, error)
  }
}

async function writeLauncher(home: string, node: string, release: string): Promise<void> {
  let text: string
  try {
    const installed = await import(pathToFileURL(join(release, 'packages', 'host', 'src', 'release.ts')).href)
    text = installed.launcherText(home, node)
    if (typeof text !== 'string' || !text.startsWith('#!')) throw new Error('invalid launcher text')
  } catch {
    say(`could not read the launcher's text from ${release}; using the updater's own text`)
    text = launcherText(home, node)
  }
  mkdirSync(join(home, 'bin'), { recursive: true })
  const temporary = join(home, 'bin', `.system-${process.pid}`)
  writeFileSync(temporary, text, { mode: 0o755 })
  chmodSync(temporary, 0o755)
  renameSync(temporary, join(home, 'bin', 'system'))
}

/** The `id` of every row a readiness report on `stdout` calls `not mounted`; nothing when `stdout` holds no report. Only ids are taken: the trial runs on a copy of the operator's settings. */
function unmounted(stdout: string): string[] {
  try {
    const rows = (JSON.parse(stdout) as { rows?: unknown }).rows
    if (!Array.isArray(rows)) return []
    return rows
      .filter((row): row is { id: string; state: string } => typeof row?.id === 'string' && row.state === 'not mounted')
      .slice(0, 20)
      .map((row) => row.id.slice(0, 100))
  } catch {
    return []
  }
}

/** Is `release` a worktree of `source` at `commit` whose tracked files are unchanged? Installed dependencies are not tracked and do not count. */
async function holds(source: string, release: string, commit: string): Promise<boolean> {
  try {
    if ((await git(release, ['rev-parse', 'HEAD'])).trim() !== commit) return false
    const common = (await git(release, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim()
    if (realpathSync(common) !== realpathSync(join(source, '.git'))) return false
    return (await git(release, ['status', '--porcelain', '--untracked-files=no'])).trim() === ''
  } catch {
    return false
  }
}

/** The lock `name` of the directory of a trial; undefined when another process holds it or the directory is gone. */
async function hold(dir: string, name: 'Host' | 'Host update') {
  try {
    return await acquireLock(dir, name)
  } catch (error) {
    if (error instanceof LockHeld || !existsSync(dir)) return undefined
    throw error
  }
}

/**
 * Remove the trials that killed updates of this user left: those of this home in it, those of an older release, whichever
 * home they are of, in the temporary directory. One in use there is locked by the update that made it, or only by the Host
 * that boots in it. In the home that Host alone locks it: no other update of the home runs beside this one.
 */
async function removeOldTrials(home: string): Promise<void> {
  for (const dir of [home, tmpdir()].flatMap((parent) =>
    readdirSync(parent)
      .filter((name) => TRIAL_NAME.test(name))
      .map((name) => join(parent, name)),
  )) {
    const locks = []
    try {
      const stat = lstatSync(dir)
      if (!stat.isDirectory() || stat.uid !== process.getuid?.()) continue
      for (const name of ['Host update', 'Host'] as const) {
        const lock = await hold(dir, name)
        // The boot of a trial in use takes `Host` itself: it is not asked for once `Host update` was refused.
        if (!lock) break
        locks.push(lock)
      }
      if (locks.length === 2) rmSync(dir, { recursive: true, force: true })
    } catch (error) {
      say(`could not remove ${dir}, which an earlier update left: ${(error as Error).message}`)
    } finally {
      for (const lock of locks) await lock.release()
    }
  }
}

/** One whole turn of the event loop, after which a signal that came during a synchronous call has been told. */
const turn = () => new Promise((done) => setImmediate(() => setImmediate(done)))

/** Boot `release` once on a copy of the settings, which stays inside the home. A signal that ends the update ends the boot and removes the copy first. */
async function trial(home: string, release: string): Promise<void> {
  let ended: NodeJS.Signals | undefined
  let child: ChildProcess | undefined
  const end = (signal: NodeJS.Signals) => {
    ended = signal
    // The boot could make its home again after the removal. What it started may hold its output open: that is not waited for.
    child?.kill('SIGKILL')
    child?.stdout?.destroy()
    child?.stderr?.destroy()
  }
  for (const signal of ENDS) process.on(signal, end)
  const dir = mkdtempSync(join(home, TRIAL))
  try {
    await turn()
    if (ended) return
    for (const [name, mode] of TRIAL_FILES) {
      if (!existsSync(join(home, name))) continue
      copyFileSync(join(home, name), join(dir, name))
      chmodSync(join(dir, name), mode)
    }
    const { DSH_HOME: _inherited, ...inherited } = process.env
    const run = await capture(
      process.execPath,
      [join(release, 'packages', 'host', 'bin', 'host.ts'), 'check'],
      { env: { ...inherited, SYSTEM_HOME: dir } },
      (started) => (child = started),
    )
    if (run.code !== 0) {
      const rows = unmounted(run.stdout)
      throw new UpdateFailed(
        `the release does not boot (exit ${run.code}): ${run.stderr.trim()}${rows.length > 0 ? `${run.stderr.trim() ? '; ' : ''}rows not mounted: ${rows.join(', ')}` : ''}`,
      )
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
    await turn()
    for (const signal of ENDS) process.off(signal, end)
    if (ended) {
      process.kill(process.pid, ended)
      await new Promise(() => {})
    }
  }
}

/** Does the service run the Host that answered `status`? Fails the update when it cannot be asked. */
async function runsHost(service: Service, status: Status): Promise<boolean> {
  const main = await service.main()
  if ('unknown' in main) throw new UpdateFailed(service.cannotAsk(main.unknown))
  return main.pid > 0 && status.pid === main.pid
}

/** Wait until the Host of the service is ready on `root`; false as soon as the service runs nothing or runs another root, or after the limit, which counts the sleeps and the time `now` says the asks took. An unknown answer asks again, and is the result when it is the last one, except an answer that names no process after one of this wait named one: its form is known to be read right, so the service runs nothing at that moment. */
export async function ready(service: Service, home: string, root: string, wait: Sleep, now = () => performance.now()): Promise<Known> {
  let came: Known = false
  let named = false
  for (let waited = 0; waited < VERIFY_LIMIT_MS; waited += 500) {
    const asked = now()
    const main = await service.main()
    came = 'unknown' in main && !(main.unnamed && named) ? main : false
    if ('pid' in main) {
      named = true
      if (main.pid === 0) return false
      // The Host was just restarted: whatever is wrong with its answer, it is not ready yet.
      const status = await ask(home, 2000).catch(() => undefined)
      if (status && status !== 'silent' && status.ready && status.pid === main.pid) return status.root === root
    }
    waited += now() - asked
    await wait(500)
  }
  return came
}

async function restart(service: Service, home: string, root: string, wait: Sleep): Promise<Known> {
  const restarted = await service.restart()
  return restarted === true ? ready(service, home, root, wait) : restarted
}

/** What an update knows when the Host was not seen up on `commit`. */
interface NotUp {
  service: Service
  commit: string
  /** The directory of the release `current` names again, `commit` itself when it named that before; undefined when it named none. */
  to: string | undefined
  /** Did the Host come up on `commit`, and then on `to`; `back` is undefined without one. */
  came: Known
  back: Known | undefined
  /** What the Host said at the end; undefined when it was not asked or gave no answer. */
  status: Status | undefined
}

/** The one message of a failed switch: only what is known of the two restarts, and the release that answers. */
export function notUp({ service, commit, to, came, back, status }: NotUp): string {
  const on = to === undefined ? 'nothing' : basename(to)
  const unanswered = [back, came].find((known) => typeof known === 'object')
  const lost = unanswered && service.lost?.(unanswered.unknown)
  const root = status?.root ?? 'a release it does not name'
  const answers =
    back === true ? 'answers on it' : status ? `answers${status.ready ? '' : ', not ready,'} on ${root === to ? 'it' : root}` : 'does not answer on it'
  const now = `current names ${on} and the Host ${answers}`
  if (!lost && on === commit) return `the Host did not come up on ${commit}; ${now}`
  return lost
    ? `the Host could not be confirmed on ${commit}; ${now}; ${lost}`
    : `the Host did not come up on ${commit}; the update is back on ${on}, and ${now}`
}

export interface UpdateInput {
  /** The Host home, with symlinks resolved. */
  home: string
  /** The directory the running code is in, with symlinks resolved. */
  root: string
  /** The rev to install; `origin/main` when absent. */
  to?: string
  /** Whose service keeps the Host: this machine's platform when absent. */
  platform?: NodeJS.Platform
  /** The clock of the waits for the Host; real time when absent. */
  sleep?: Sleep
  /** How long the fetch and the clone may take; `LIMITS` when absent. */
  limits?: typeof LIMITS
}

export interface UpdateReport {
  release: string
  previous: string | null
  restarted: boolean
}

/** Install the target release and switch the Host home to it. Rejects with LockHeld when another update runs, UpdateFailed when this one fails. */
export async function update({ home, root, to, platform = process.platform, sleep: wait = sleep, limits }: UpdateInput): Promise<UpdateReport> {
  const service = serviceFor(platform, {
    capture,
    run: (command, args) => capture(command, args, { show: true }),
    signal: (pid, name) => void process.kill(pid, name),
    sleep: wait,
  })
  const lock = await acquireLock(home, 'Host update')
  try {
    await removeOldTrials(home)
    return await run(service, wait, home, root, to, limits ?? LIMITS)
  } finally {
    await lock.release()
  }
}

/** The words of a git call that failed; any other error is thrown on. */
function gitSaid(error: unknown): string {
  if (error instanceof GitError) return error.message
  throw error
}

/**
 * Ask the remote with git. When that fails, what git started for it is ended too: git killed at its limit leaves the
 * program that holds the connection. It is found as that of an Attempt is, by a mark in its environment.
 */
async function askRemote(dir: string, args: string[], timeoutMs: number): Promise<void> {
  const mark = `host-update-${randomUUID()}`
  const ssh: Record<string, string> = process.env.SSH_AUTH_SOCK ? { SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK } : {}
  try {
    await git(dir, args, { ...ssh, [ATTEMPT_ENV]: mark }, { timeoutMs })
  } catch (error) {
    if (!(await settleAttempt(mark))) say('could not confirm that everything git started has ended')
    throw error
  }
}

async function run(service: Service, wait: Sleep, home: string, root: string, to: string | undefined, limits: typeof LIMITS): Promise<UpdateReport> {
  const source = join(home, 'source')
  if (!existsSync(source)) {
    const origin = await git(root, ['remote', 'get-url', 'origin']).then(
      (out) => out.trim(),
      () => undefined,
    )
    if (!origin) throw new UpdateFailed(`the running code in ${root} is in no repository with an origin, so there is nothing to clone ${source} from`)
    say(`cloning the origin of the repository in ${root}, for at most ${limits.cloneMs / 1000} s`)
    try {
      await askRemote(home, ['clone', '--quiet', origin, source], limits.cloneMs)
    } catch (error) {
      const said = gitSaid(error)
      // Without an exit status git was killed, and left what it had made; the next update would take that for the clone.
      if (typeof (error as GitError).exitCode !== 'number') rmSync(source, { recursive: true, force: true, maxRetries: 5 })
      throw new UpdateFailed(`${said}; nothing was changed`)
    }
  }
  say(`fetching from the origin of ${source}, for at most ${limits.fetchMs / 1000} s`)
  const unfetched = await askRemote(source, ['fetch', '--quiet', '--prune', 'origin'], limits.fetchMs).then(() => undefined, gitSaid)
  if (unfetched !== undefined) {
    // Only a full commit is the same without the origin: a branch may have moved there. The way back needs no more.
    if (to === undefined || (await resolve(source, to).catch(() => undefined)) !== to) throw new UpdateFailed(`${unfetched}; no release was switched to`)
    say(`${unfetched}; going on without it: ${source} holds ${to}`)
  }

  const rev = to ?? 'origin/main'
  // The branches of the clone itself stay where they were when it was made: only those of the origin follow it.
  const commit = rev.startsWith('-') ? undefined : ((await resolve(source, `refs/remotes/origin/${rev}`)) ?? (await resolve(source, rev)))
  if (!commit) throw new UpdateFailed(`${rev} names no commit in ${source}`)

  const release = join(home, 'releases', commit)
  const link = join(home, 'current')
  const named = readlinkOrNull(link)
  if (existsSync(release) && !(await holds(source, release, commit))) {
    if (named !== null && basename(named) === commit) {
      throw new UpdateFailed(
        `the release ${commit} in ${release} is not what the commit holds, and current names it, so a Host may run from it; nothing was changed. Stop the Host, or update to another commit, and run the update again`,
      )
    }
    say(`replacing ${release}, which is not what ${commit} holds`)
    await removeWorktree(source, release)
    rmSync(release, { recursive: true, force: true })
  }
  if (!existsSync(release)) {
    // A registration left for the path, whose directory is gone, would make the add refuse.
    await removeWorktree(source, release)
    mkdirSync(join(home, 'releases'), { recursive: true })
    try {
      await addWorktree(source, release, commit)
    } catch (error) {
      // `source/` may hold the commit and not all its files.
      throw new UpdateFailed(`${gitSaid(error)}; no release was switched to`)
    }
  }
  say(`installing ${commit}`)
  const install = await capture('corepack', ['pnpm', 'install', '--frozen-lockfile', '--prod'], { cwd: release, show: true })
  if (install.code !== 0) throw new UpdateFailed(`the install in ${release} failed (exit ${install.code}): ${install.stderr.trim()}`)
  await trial(home, release)

  const realRelease = realpathSync(release)
  let status = await askHost(home, 3000)
  // The release the Host runs is the one to go back to; with no Host in a release, it is what `current` named.
  const ran = status?.root !== undefined && inRelease(home, status.root) ? basename(status.root) : undefined
  const before = named === null ? null : basename(named)
  // `previous` is never the target: when the Host runs the target, it is what `current` named if that is another release.
  const previous = ran !== undefined && ran !== commit ? ran : before !== commit ? before : null
  // Only a Host that is ready shows that a release works, `previous` or the target.
  const served = ran !== undefined && status?.ready === true
  let restarted = false
  const notUnit = (host: Status) =>
    say(
      `the Host of this home (${host.pid === undefined ? 'pid unknown' : `pid ${host.pid}`}) is not ${service.name}, so the update restarts nothing; it is restarted by whoever started it`,
    )
  if (status && status.root !== undefined && !inRelease(home, status.root)) {
    say(`the Host of this home runs from the checkout ${status.root}; it moves to the install when ${service.installed}`)
  } else if (status && !(status.ready && status.root === realRelease)) {
    if (!(await runsHost(service, status))) {
      notUnit(status)
      status = undefined
    }
    let announced = false
    while (status && status.works.running > 0) {
      if (!announced) say(`waiting for ${status.works.running} running Work(s) to finish before the Host restarts`)
      announced = true
      await wait(1000)
      status = await askReturning(home, wait)
    }
    if (status && !(await runsHost(service, status))) {
      notUnit(status)
      status = undefined
    }
    if (status) {
      point(home, commit)
      const came = await restart(service, home, realRelease, wait)
      if (came !== true) {
        if (previous) point(home, previous)
        else if (before === null) rmSync(link, { force: true })
        // With no other release to go back to, `current` still names this one, whose restart was just tried.
        const to = previous ? realpathSync(join(home, 'releases', previous)) : before === null ? undefined : realRelease
        const back = previous && to !== undefined ? await restart(service, home, to, wait) : undefined
        // A service that can lose its answers is not the one to say what serves now, nor is a failed restart: the Host is.
        const said = (service.lost || to === realRelease) && back !== true ? await askAgain(home, 3000).catch(() => undefined) : undefined
        throw new UpdateFailed(notUp({ service, commit, to, came, back, status: said === 'silent' ? undefined : said }))
      }
      restarted = true
    }
  }
  if (!restarted) point(home, commit)
  try {
    await writeLauncher(home, process.execPath, release)
  } catch (error) {
    throw new UpdateFailed(
      `current names ${commit}, but the launcher bin/system could not be written: ${(error as Error).message}. Fix that and run the update again`,
    )
  }

  linkSkills(home, release)

  const keep = new Set([commit, previous])
  // Without a release that served and a known release before, one of the others may be the way back: all stay.
  if (served && previous !== null)
    for (const name of readdirSync(join(home, 'releases'))) if (!keep.has(name)) await removeWorktree(source, join(home, 'releases', name))
  // A Host that was restarted has just been seen up. An error is no answer.
  const last = restarted ? undefined : await askAgain(home, 3000).catch(() => undefined)
  if (!restarted && (last === undefined || last === 'silent'))
    say(`no Host answers in ${home}: none runs, or it is still starting or does not come up on the release it runs`)
  return { release: commit, previous, restarted }
}

function readlinkOrNull(path: string): string | null {
  try {
    return readlinkSync(path)
  } catch {
    return null
  }
}
