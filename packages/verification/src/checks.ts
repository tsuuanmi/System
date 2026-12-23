import { ATTEMPT_ENV, inNamespace, probeNamespace, settleAttempt } from '@system/work/processes'
/**
 * The `checks` row: the Check runner. It checks one exact commit out into a scratch directory and runs the repository's
 * Check on it in a process namespace of its own, with the sandbox on under bubblewrap's whole containment, then removes
 * the checkout and the scratch directory, whatever happened. The process is run by DSH's subprocess service.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { addWorktree, git, removeWorktree } from '@system/git'
import type { Checker, CheckRequest, CheckResult } from '@system/work'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { splitMachines, withMachines } from './remote.ts'
import { ContainmentError, containArgs, dataRoots, probe, resolveBwrap, toolchainRoots } from './contain.ts'

export const name = 'checks'
export const inject = ['work', 'subprocess']

/** What the operator may set on the row. Every field is optional. */
export interface ChecksConfig {
  /** Run the Check under bubblewrap. Default false: off in the Development phase (ADR-0009). The fields below it take effect only when it is on, except `env`. */
  sandbox?: boolean
  /** Extra variables for the Check. It may not set HOME, PATH or CI. */
  env?: Record<string, string>
  /** Read-only paths, bound back after the hidden roots are emptied. A socket is opened by naming it. */
  readable?: string[]
  /** Read-write paths, for example a package cache. */
  writable?: string[]
  /** Default true. */
  network?: boolean
  /** More roots to replace by an empty directory, besides those `hiddenRoots` always hides. */
  hide?: string[]
  /** The bubblewrap executable. Default `bwrap`. */
  bwrap?: string
}

const FIELDS = ['sandbox', 'env', 'readable', 'writable', 'network', 'hide', 'bwrap']
const RESERVED = ['HOME', 'PATH', 'CI', ATTEMPT_ENV]

function paths(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || !value.every((p) => typeof p === 'string' && isAbsolute(p))) throw new Error(`checks: ${field} must be a list of absolute paths`)
  return value as string[]
}

/** The config as the row takes it; a mistake is an Error that names the field. */
function parseConfig(raw: unknown): ChecksConfig {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('checks: config must be an object')
  const config: ChecksConfig = {}
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue
    if (!FIELDS.includes(key)) throw new Error(`checks: unknown field ${key} (known: ${FIELDS.join(', ')}, machines)`)
    if (key === 'env') {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('checks: env must be an object of strings')
      for (const [variable, text] of Object.entries(value)) {
        if (typeof text !== 'string') throw new Error(`checks: env.${variable} must be a string`)
        if (RESERVED.includes(variable)) throw new Error(`checks: env.${variable} cannot be set: the runner sets ${RESERVED.join(', ')} itself`)
      }
      config.env = { ...(value as Record<string, string>) }
    } else if (key === 'network' || key === 'sandbox') {
      if (typeof value !== 'boolean') throw new Error(`checks: ${key} must be a boolean`)
      config[key] = value
    } else if (key === 'bwrap') {
      if (typeof value !== 'string' || value === '') throw new Error('checks: bwrap must be a non-empty string')
      config.bwrap = value
    } else {
      config[key as 'readable' | 'writable' | 'hide'] = paths(value, key)
    }
  }
  return config
}

/** The clocks of a Check: backstops, not budgets. */
const CLOCKS = {
  /** `timeout -k`: after the interrupt, a command still running is killed. */
  killAfterMs: 10_000,
  /** Past the Check's own limit, the abort signal ends a `timeout` that itself hangs. */
  backstopMs: 20_000,
  /** The grace of the whole process group after an abort, before it is killed. */
  graceMs: 5_000,
  /**
   * How long the output may take to arrive after the command has exited. Longer than the grace: on an abort bubblewrap
   * ends first, and the command may use all of its grace before the checkout goes.
   */
  drainMs: 6_000,
}
const TAIL = 16 * 1024

export interface CheckRunnerDeps extends Partial<typeof CLOCKS> {
  subprocess: SubprocessRuntime
}

/**
 * How a Check runs: `timeout -s INT -k <kill> <limit> /bin/sh -c <run>` (`$1` kill, `$2` limit, `$3` run).
 * It makes the file `$4` just before: without that file the containment failed and the Check never started.
 * `timeout` returns when its own child dies, but a wrapper (`corepack pnpm`, `uv run`) dies at the interrupt while the
 * test runner it started goes on printing its summary. So the Check's stdout goes through a fifo to a `cat`, which sees
 * end of file only when every process holding it has exited: after `timeout` returns, the shell waits for that `cat`, at
 * most `<kill>` seconds, and then kills what is left (the Check's process group). A Check that did not time out has its
 * group killed first, so nothing is waited for. An abort reaches the shell as SIGTERM and is passed on as an interrupt.
 * The shell exits with `timeout`'s status. The fifo lies in a directory `mktemp` made in HOME and removed when the shell ends.
 */
const SUPERVISE = `t=$(mktemp -d "$HOME/.system-check.XXXXXX") || exit 125
trap 'rm -rf "$t"' EXIT
trap 'exit 143' HUP INT TERM
d="$t/out"
mkfifo "$d" && : >"$4" || exit 125
exec 3>&1
cat <"$d" >&3 &
f=$!
timeout -s INT -k "$1" "$2" /bin/sh -c "$3" >"$d" 3>&- &
p=$!
trap 'kill -s INT "$p" 2>/dev/null' HUP INT TERM
wait "$p"
rc=$?
while kill -0 "$p" 2>/dev/null; do
  wait "$p"
  rc=$?
done
trap 'exit 143' HUP INT TERM
rm -f "$d"
if [ "$rc" != 124 ]; then
  kill -s KILL -- "-$p" 2>/dev/null
fi
{
  timeout "$1" tail -f /dev/null
  kill -s KILL -- "-$p" 2>/dev/null
  kill -s KILL "$f" 2>/dev/null
} >/dev/null 2>&1 3>&- &
k=$!
wait "$f"
kill "$k" 2>/dev/null
kill -s KILL -- "-$p" 2>/dev/null
exit "$rc"
`

const real = (path: string): string => realpathSync(path)

/**
 * The roots to hide, by their real path: what the root holds besides the installed system, `/run` with the sockets of the
 * machine's services among it (whoever reaches the container daemon's can write anywhere); the operator's home, the Host
 * home and the operator's runtime directory, wherever they are; then the config's own. The config adds to these and cannot
 * take one away, only bind paths back.
 */
function hiddenRoots(config: ChecksConfig): string[] {
  const roots = [...dataRoots(), userInfo().homedir, process.env.DSH_HOME, process.env.XDG_RUNTIME_DIR, ...(config.hide ?? [])]
  return [...new Set(roots.filter((p): p is string => typeof p === 'string' && isAbsolute(p) && existsSync(p)).map(real))]
}

/** Make everything under `path` writable by its owner so it can be removed (a package store is read-only). Best effort. */
export function unlock(path: string, env: Record<string, string>): void {
  try {
    execFileSync('chmod', ['-R', 'u+rwX', path], { stdio: 'ignore', env })
  } catch {
    // Nothing to do; the removal reports what is left.
  }
}

/** The Check runner of one row. Its config is validated here, so a mistake fails when the row is mounted. */
export function checkRunner(rawConfig: unknown, deps: CheckRunnerDeps): Checker {
  const config = parseConfig(rawConfig)
  const clocks = { ...CLOCKS, ...deps }
  const bwrap = config.bwrap ?? 'bwrap'

  async function run(request: CheckRequest): Promise<CheckResult> {
    const { subject, check, signal } = request
    const attemptEnv = { [ATTEMPT_ENV]: request.attempt }
    signal.throwIfAborted()
    const scratch = mkdtempSync(join(tmpdir(), 'system-check-'))
    chmodSync(scratch, 0o700)
    const worktree = join(scratch, 'work')
    const home = join(scratch, 'home')
    const begun = join(scratch, 'begun')
    try {
      mkdirSync(home)
      await addWorktree(subject.repository, worktree, subject.commit, attemptEnv)
      const commit = (await git(worktree, ['rev-parse', 'HEAD'], attemptEnv)).trim()
      if (commit !== subject.commit) throw new Error(`checked out ${commit}, not ${subject.commit}`)
      const common = resolve(worktree, (await git(worktree, ['rev-parse', '--git-common-dir'], attemptEnv)).trim())

      const path = process.env.PATH
      // With the sandbox off the Check runs as the operator would run it: the same disk, home and network. Its
      // processes are its own either way: a kill by name in another Attempt must not decide its Verdict.
      let contained = inNamespace([])
      if (config.sandbox) {
        const hidden = hiddenRoots(config)
        // Often a symlink into /run; without it no name resolves.
        const resolver = existsSync('/etc/resolv.conf') ? [real('/etc/resolv.conf')] : []
        const args = containArgs({
          hidden,
          readable: [...toolchainRoots(path, [...hidden, '/tmp']), common, ...resolver, ...(config.readable ?? [])],
          writable: [scratch, ...(config.writable ?? [])],
          network: config.network ?? true,
          cwd: worktree,
        })
        // Nothing runs unless the same arguments have just worked on /bin/true.
        await probe(bwrap, args, attemptEnv)
        signal.throwIfAborted()
        contained = [resolveBwrap(bwrap), ...args]
      } else {
        // Without it bubblewrap itself would fail as the Check's command, and that would be a Verdict.
        await probeNamespace(attemptEnv)
        signal.throwIfAborted()
      }

      const backstop = AbortSignal.timeout(check.timeoutSeconds * 1000 + clocks.backstopMs)
      const env: Record<string, string | undefined> = {
        ...Object.fromEntries(Object.keys(process.env).map((key) => [key, undefined])),
        PATH: path,
        HOME: config.sandbox ? home : process.env.HOME,
        LANG: process.env.LANG,
        CI: '1',
        SYSTEM_CHECK_NAME: check.name,
        ...config.env,
        [ATTEMPT_ENV]: request.attempt,
      }
      const started = performance.now()
      const handle = deps.subprocess.spawn({
        argv: [...contained, '/bin/sh', '-c', SUPERVISE, 'system-check', String(clocks.killAfterMs / 1000), String(check.timeoutSeconds), check.run, begun],
        cwd: worktree,
        env,
        signal: AbortSignal.any([backstop, signal]),
        graceMs: clocks.graceMs,
        stdio: { stdin: 'ignore', stdout: { maxBytes: TAIL }, stderr: { maxBytes: TAIL } },
      })
      const outcome = await handle.done
      // The command's range gets a bounded time to empty; what is still there after that is terminated, never waited for.
      if (!(await handle.waitForExit(AbortSignal.timeout(clocks.drainMs)).catch(() => false))) handle.terminate()
      signal.throwIfAborted()
      const stderr = handle.collected.stderr?.readFrom(0).text ?? ''
      // What the policy binds may have changed since the trial.
      if (config.sandbox && !existsSync(begun)) throw new ContainmentError(`containment is not available: ${bwrap} failed after a trial run that worked (${stderr.trim()}); the Check was not run`)
      return {
        name: check.name,
        run: check.run,
        commit,
        exitCode: outcome.exitCode,
        signal: outcome.signal ?? null,
        timedOut: backstop.aborted || outcome.exitCode === 124,
        durationMs: Math.max(0, Math.round(performance.now() - started)),
        stdout: handle.collected.stdout?.readFrom(0).text ?? '',
        stderr,
      }
    } finally {
      unlock(scratch, attemptEnv)
      await removeWorktree(subject.repository, worktree, attemptEnv)
      rmSync(scratch, { recursive: true, force: true })
    }
  }

  return { run, settle: settleAttempt }
}

export function apply(ctx: Context, config: unknown): void {
  const { machines, own, env } = splitMachines(config)
  const local = checkRunner(own, { subprocess: ctx.subprocess })
  const port = machines.length ? withMachines(local, machines, env) : local
  ctx.effect(() => ctx.work.registerCheck(port))
}
