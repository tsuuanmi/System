/**
 * The install in the Host home and its one command, `host update`: a clone of the repository (`source/`), one detached
 * worktree per release (`releases/<commit>/`), the symlink `current` that a Host start runs, and the launcher
 * `bin/system`. An update switches `current` to a release only when that release boots, and switches back when the Host
 * does not come up on it. It changes code only: the store, the attachments and the Accounts are never touched.
 */
import { spawn } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ApiError } from '@system/api'
import { call, socketPath } from '@system/api/socket'
import { addWorktree, git, removeWorktree, resolve } from '@system/git'
import { acquireLock } from './lock.ts'

/** The update failed and `current` names what it named before; the message says why. */
export class UpdateFailed extends Error {}

const TRIAL_FILES = [['cordis.patch.yml', 0o644], ['.credentials.yaml', 0o600]] as const
const VERIFY_LIMIT_MS = 60_000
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

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

/** The text of `bin/system`: it runs the bin of the release `current` names.
 * Contract between releases: updaters of earlier and later releases call this export with (home, node).
 */
export function launcherText(home: string, node: string): string {
  return `#!/bin/sh
# Written by \`system update\`. Runs the release that \`current\` names in this Host home.
export SYSTEM_HOME=${quote(home)}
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

/** What the Host of `home` says, or undefined when none listens. A Host that does not answer is asked again; one that stays silent fails the update. */
async function askHost(home: string, timeoutMs: number): Promise<Status | undefined> {
  for (let silent = 0; silent < SILENT_ASKS; silent++) {
    const status = await ask(home, timeoutMs)
    if (status !== 'silent') return status
  }
  throw new UpdateFailed(`a Host of ${home} listens and does not answer (${SILENT_ASKS} asks in a row); nothing was changed. Run the update again once it answers or is stopped`)
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
const say = (text: string) => process.stderr.write(`host update: ${text}\n`)

/** Run a command; its standard output goes to our standard error and the end of its standard error is returned. */
function exec(command: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; show: boolean }): Promise<{ code: number | null; stderr: string }> {
  return new Promise((done) => {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, stdio: ['ignore', options.show ? 2 : 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr?.on('data', (chunk: Buffer) => {
      if (options.show) process.stderr.write(chunk)
      stderr = (stderr + chunk.toString()).slice(-2000)
    })
    child.on('error', (error) => done({ code: null, stderr: error.message }))
    child.on('close', (code) => done({ code, stderr }))
  })
}

/** Run a command and return the start of its standard output (at most about REPORT_LIMIT characters). */
function capture(command: string, args: string[], env?: NodeJS.ProcessEnv): Promise<{ code: number | null; stdout: string; stderr: string; missing: boolean }> {
  return new Promise((done) => {
    const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < REPORT_LIMIT) stdout += chunk.toString()
    })
    child.stderr.on('data', (chunk: Buffer) => (stderr = (stderr + chunk.toString()).slice(-2000)))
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

async function trial(home: string, release: string): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'system-trial-'))
  try {
    for (const [name, mode] of TRIAL_FILES) {
      if (!existsSync(join(home, name))) continue
      copyFileSync(join(home, name), join(dir, name))
      chmodSync(join(dir, name), mode)
    }
    const { DSH_HOME: _inherited, ...inherited } = process.env
    const run = await capture(process.execPath, [join(release, 'packages', 'host', 'bin', 'host.ts'), 'check'], { ...inherited, SYSTEM_HOME: dir })
    if (run.code !== 0) {
      const rows = unmounted(run.stdout)
      throw new UpdateFailed(`the release does not boot (exit ${run.code}): ${run.stderr.trim()}${rows.length > 0 ? `${run.stderr.trim() ? '; ' : ''}rows not mounted: ${rows.join(', ')}` : ''}`)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** What systemd says the main process of the unit `system-host` is: a pid, nothing (0), or unknown with what `systemctl` said. */
type Main = { pid: number } | { unknown: string }

async function unitMain(): Promise<Main> {
  const run = await capture('systemctl', ['--user', 'show', 'system-host', '--property', 'MainPID', '--value'])
  if (run.missing) return { pid: 0 }
  const text = run.stdout.trim()
  if (run.code === 0 && /^\d+$/.test(text) && Number.isSafeInteger(Number(text))) return { pid: Number(text) }
  return { unknown: run.stderr.trim() || (run.code === 0 ? `it printed ${JSON.stringify(text.slice(-200))}` : `it exited ${run.code}`) }
}

const cannotAsk = (said: string) => new UpdateFailed(`systemd's user manager could not be asked which process the unit system-host runs (systemctl said: ${said}); nothing was changed. Run the update from a login session of the user, or with XDG_RUNTIME_DIR set`)

/** Does the unit run the Host that answered `status`? Fails the update when systemd cannot be asked. */
async function runsHost(status: Status): Promise<boolean> {
  const main = await unitMain()
  if ('unknown' in main) throw cannotAsk(main.unknown)
  return main.pid > 0 && status.pid === main.pid
}

/** Wait until the Host of the unit is ready on `root`; false as soon as the unit runs nothing or runs another root, or after the limit. An unknown answer asks again. */
async function ready(home: string, root: string): Promise<boolean> {
  for (let waited = 0; waited < VERIFY_LIMIT_MS; waited += 500) {
    const main = await unitMain()
    if ('pid' in main) {
      if (main.pid === 0) return false
      const status = await ask(home, 2000)
      if (status && status !== 'silent' && status.ready && status.pid === main.pid) return status.root === root
    }
    await sleep(500)
  }
  return false
}

async function restart(home: string, root: string): Promise<boolean> {
  const run = await exec('systemctl', ['--user', 'restart', 'system-host'], { show: true })
  return run.code === 0 && (await ready(home, root))
}

export interface UpdateInput {
  /** The Host home, with symlinks resolved. */
  home: string
  /** The directory the running code is in, with symlinks resolved. */
  root: string
  /** The rev to install; `origin/main` when absent. */
  to?: string
}

export interface UpdateReport {
  release: string
  previous: string | null
  restarted: boolean
}

/** Install the target release and switch the Host home to it. Rejects with LockHeld when another update runs, UpdateFailed when this one fails. */
export async function update({ home, root, to }: UpdateInput): Promise<UpdateReport> {
  const lock = await acquireLock(home, 'Host update')
  try {
    return await run(home, root, to)
  } finally {
    await lock.release()
  }
}

async function run(home: string, root: string, to: string | undefined): Promise<UpdateReport> {
  const source = join(home, 'source')
  const ssh: Record<string, string> = process.env.SSH_AUTH_SOCK ? { SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK } : {}
  if (!existsSync(source)) {
    const origin = await git(root, ['remote', 'get-url', 'origin']).then((out) => out.trim(), () => undefined)
    if (!origin) throw new UpdateFailed(`the running code in ${root} is in no repository with an origin, so there is nothing to clone ${source} from`)
    say(`cloning the origin of the repository in ${root}`)
    await git(home, ['clone', '--quiet', origin, source], ssh)
  }
  await git(source, ['fetch', '--quiet', '--prune', 'origin'], ssh)

  const rev = to ?? 'origin/main'
  const commit = rev.startsWith('-') ? undefined : await resolve(source, rev)
  if (!commit) throw new UpdateFailed(`${rev} names no commit in ${source}`)

  const release = join(home, 'releases', commit)
  const link = join(home, 'current')
  const named = readlinkOrNull(link)
  if (existsSync(release) && !(await holds(source, release, commit))) {
    if (named !== null && basename(named) === commit) {
      throw new UpdateFailed(`the release ${commit} in ${release} is not what the commit holds, and current names it, so a Host may run from it; nothing was changed. Stop the Host, or update to another commit, and run the update again`)
    }
    say(`replacing ${release}, which is not what ${commit} holds`)
    await removeWorktree(source, release)
    rmSync(release, { recursive: true, force: true })
  }
  if (!existsSync(release)) {
    // A registration left for the path, whose directory is gone, would make the add refuse.
    await removeWorktree(source, release)
    mkdirSync(join(home, 'releases'), { recursive: true })
    await addWorktree(source, release, commit)
  }
  say(`installing ${commit}`)
  const install = await exec('corepack', ['pnpm', 'install', '--frozen-lockfile', '--prod'], { cwd: release, show: true })
  if (install.code !== 0) throw new UpdateFailed(`the install in ${release} failed (exit ${install.code}): ${install.stderr.trim()}`)
  await trial(home, release)

  const realRelease = realpathSync(release)
  let status = await askHost(home, 3000)
  // The release the Host runs is the one known to work; with no Host in a release, it is what `current` named.
  const ran = status?.root !== undefined && inRelease(home, status.root) ? basename(status.root) : undefined
  const before = named === null ? null : basename(named)
  // `previous` is never the target: when the Host runs the target, it is what `current` named if that is another release.
  const previous = ran !== undefined && ran !== commit ? ran : before !== commit ? before : null
  let restarted = false
  const notUnit = (host: Status) => say(`the Host of this home (${host.pid === undefined ? 'pid unknown' : `pid ${host.pid}`}) is not the unit system-host, so the update restarts nothing; it is restarted by whoever started it`)
  if (status && status.root !== undefined && !inRelease(home, status.root)) {
    say(`the Host of this home runs from the checkout ${status.root}; it moves to the install when the unit that \`system unit\` prints is installed and restarted`)
  } else if (status && !(status.ready && status.root === realRelease)) {
    if (!(await runsHost(status))) {
      notUnit(status)
      status = undefined
    }
    let announced = false
    while (status && status.works.running > 0) {
      if (!announced) say(`waiting for ${status.works.running} running Work(s) to finish before the Host restarts`)
      announced = true
      await sleep(1000)
      status = await askHost(home, 3000)
    }
    if (status && !(await runsHost(status))) {
      notUnit(status)
      status = undefined
    }
    if (status) {
      point(home, commit)
      if (!(await restart(home, realRelease))) {
        if (previous) point(home, previous)
        else rmSync(link, { force: true })
        const back = previous ? await restart(home, realpathSync(join(home, 'releases', previous))) : false
        throw new UpdateFailed(`the Host did not come up on ${commit}; the update is back on ${previous ?? 'nothing'}, and current names ${previous ?? 'nothing'} and the Host ${back ? 'answers' : 'does not answer'} on it`)
      }
      restarted = true
    }
  }
  if (!restarted) point(home, commit)
  try {
    await writeLauncher(home, process.execPath, release)
  } catch (error) {
    throw new UpdateFailed(`current names ${commit}, but the launcher bin/system could not be written: ${(error as Error).message}. Fix that and run the update again`)
  }

  const keep = new Set([commit, previous])
  for (const name of readdirSync(join(home, 'releases'))) if (!keep.has(name)) await removeWorktree(source, join(home, 'releases', name))
  return { release: commit, previous, restarted }
}

function readlinkOrNull(path: string): string | null {
  try {
    return readlinkSync(path)
  } catch {
    return null
  }
}
