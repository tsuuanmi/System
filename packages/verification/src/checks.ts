import { ATTEMPT_ENV, inNamespace, probeNamespace } from '@system/work/processes'
/**
 * The `checks` row: the Check runner. It checks one exact commit out into a scratch directory and runs the repository's
 * Check on it in a process namespace of its own, with the sandbox on under the whole containment of the platform, then removes
 * the checkout and the scratch directory, whatever happened. The process is run by DSH's subprocess service. How the
 * Check is held to its limit and how it is contained depend on the platform (`Platform`).
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { git } from '@system/git'
import type { Checker, CheckRequest, CheckResult } from '@system/work'
import { absolute } from '@system/work/ssh'
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, realpathSync } from 'node:fs'
import { userInfo } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { z } from 'zod'
import { machineSchema, withMachines } from './remote.ts'
import { containArgs, containRules, dataRoots, dataRootsMacos, probe, resolveBwrap, toolchainRoots } from './contain.ts'
import { CHECKOUT_MS, checkOut, discardScratch, gitEnv, makeScratch, settleScratch } from './scratch.ts'

export const name = 'checks'
export const inject = ['work', 'subprocess']

const RESERVED = ['HOME', 'PATH', 'CI', 'GIT_NO_REPLACE_OBJECTS', 'GIT_NO_LAZY_FETCH', ATTEMPT_ENV]
const paths = z.array(absolute).optional()

/** What the operator may set on the row. Every field is optional. */
const configSchema = z
  .object({
    /** Run the Check contained: under bubblewrap, on macOS under a `sandbox-exec` profile. Default false: off in the Development phase. The fields from `readable` to `bwrap` take effect only when it is on. */
    sandbox: z.boolean().optional(),
    /** Extra variables for the Check. It may not set what the runner sets itself (`RESERVED`). */
    env: z
      .record(z.string(), z.string())
      .superRefine((env, ctx) => {
        for (const name of RESERVED)
          if (name in env) ctx.addIssue({ code: 'custom', path: [name], message: `cannot be set: the runner sets ${RESERVED.join(', ')} itself` })
      })
      .optional(),
    /** Read-only paths, bound back after the hidden roots are emptied. A socket is opened by naming it. */
    readable: paths,
    /** Read-write paths, for example a package cache. */
    writable: paths,
    /** Default true. */
    network: z.boolean().optional(),
    /** More roots to replace by an empty directory, besides those `hiddenRoots` always hides. */
    hide: paths,
    /** The bubblewrap executable. Default `bwrap`. Refused on macOS. */
    bwrap: z.string().min(1).optional(),
    /** Other machines that take Checks. Refused on macOS. */
    machines: z
      .array(machineSchema)
      .refine((all) => new Set(all.map(({ name }) => name)).size === all.length, 'must have distinct names')
      .optional(),
  })
  .strict()
export type ChecksConfig = z.infer<typeof configSchema>

/** The config as the row takes it; a mistake is an Error that names the field. */
export function parseConfig(raw: unknown): ChecksConfig {
  const parsed = configSchema.safeParse(raw ?? {})
  if (!parsed.success) throw new Error(`checks: ${parsed.error.issues.map(({ path, message }) => `${path.join('.') || 'config'}: ${message}`).join('; ')}`)
  return parsed.data
}

/** The clocks of a Check: backstops, not budgets. */
const CLOCKS = {
  checkoutMs: CHECKOUT_MS,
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
/** What the output of a Check says when files of the commit were not there. */
const lacks = (count: number) =>
  `System: the commit was checked without the ${count} file${count === 1 ? '' : 's'} that the workspace leaves out (git sparse-checkout) and whose content its clone lacks`
/** The longest a timer of Node lasts. A stored Work may have a limit beyond it, which the settings refuse. */
const TIMER_MS = 2 ** 31 - 1

export interface CheckRunnerDeps extends Partial<typeof CLOCKS> {
  subprocess: SubprocessRuntime
  /** Default `process.platform`. */
  platform?: NodeJS.Platform
  /** What runs a contained Check in its launchd job on macOS. Default `inNamespace`. */
  namespace?: typeof inNamespace
  /** The login behind each Worker, asked at each contained Check on macOS. One that is an absolute path is a directory, and hidden. */
  logins?(): string[]
}

/**
 * What `timeout` starts: a shell that becomes `/bin/sh -c <run>` (`$1` run) once `timeout` waits for it. A signal that reaches
 * `timeout` after its fork and before it has noted its child ends `timeout` at once, and the Check may send one to its
 * own group as its first act. `timeout` first sleeps (state `S`) when it waits, and then it has noted the child. Where
 * its state cannot be read, `grep` fails and the command starts at once. No variable is set, because one the Check's environment has would
 * change. No single quote may stand in it.
 */
const START = `while grep -qvF ") S " "/proc/$PPID/stat"; do sleep 0.01; done 2>/dev/null
exec /bin/sh -c "$1"`

/**
 * How a Check runs: `timeout -s INT -k <kill> <limit> /bin/sh -c <run>`, by way of `START` (`$1` kill, `$2` limit, `$3` run).
 * Where the PATH has a `gnutimeout`, that is GNU's and holds the Check (`$5`): `timeout` is then the one of uutils, which with these
 * arguments kills at once and answers 137.
 * It writes a line into the file `$4` just before: while that is empty the Check never started, because bubblewrap or this
 * script failed.
 * `timeout` returns when its own child dies, but a wrapper (`corepack pnpm`, `uv run`) dies at the interrupt while the
 * test runner it started goes on printing its summary. So the Check's stdout goes through a fifo to a `cat`, which sees
 * end of file only when every process holding it has exited: after `timeout` returns, the shell waits for that `cat`, at
 * most `<kill>` seconds, and then kills what is left (the Check's process group). A Check that did not time out has its
 * group killed first, so nothing is waited for. An abort reaches the shell as SIGTERM and is passed on as an interrupt.
 * The shell exits with `timeout`'s status. The fifo lies beside `$4`, in the scratch directory of the Check, which the Host
 * removes: a shell killed with its namespace leaves nothing elsewhere.
 */
const SUPERVISE = `trap 'exit 143' HUP INT TERM
d="$4.out"
mkfifo "$d" && echo >"$4" || exit 125
command -v gnutimeout >/dev/null && set -- "$@" gnutimeout || set -- "$@" timeout
exec 3>&1
cat <"$d" >&3 &
f=$!
"$5" -s INT -k "$1" "$2" /bin/sh -c '${START}' system-check "$3" >"$d" 3>&- &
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

/**
 * The limit on macOS, which has no `timeout`: `$1` kill and `$5` the kill after an abort in seconds, `$2` limit, `$3` run.
 * It leads a process group of its own, and the Check is in it. At the limit the group gets an interrupt, and if the
 * command is still there after `<kill>` seconds it is killed with the whole group: the status is 124 either way
 * once the limit has passed. Otherwise it is the Check's own, 128 and the number for a signal. The file `$aborted`
 * interrupts the group too, and its kill comes sooner: the subprocess service kills the script's shell after its own
 * grace, and that does not reach this group. The command is signalled by its process ID besides, because it may have left
 * the group; only the loop signals it, so never after it was reaped.
 *
 * The abort is that file and not a signal: a signal says nothing of who sent it, and the Check may signal its own group.
 * So this process ignores HUP, INT and TERM, and the command starts with their defaults. A signal to a process that is
 * just starting can also be lost, and a file stays until it is seen. No single quote may stand in it.
 */
const LIMIT = `use Time::HiRes qw(alarm);
use POSIX ":sys_wait_h";
my ($kill, $limit, $run, $abort, $aborted) = @ARGV;
my $shell = getpgrp;
my ($late, $told, $seen, $due);
$SIG{HUP} = $SIG{INT} = $SIG{TERM} = "IGNORE";
$SIG{ALRM} = sub { $due = 1 };
setpgrp(0, 0);
alarm $limit;
defined(my $pid = fork) or exit 125;
if (!$pid) {
  $SIG{HUP} = $SIG{INT} = $SIG{QUIT} = $SIG{TERM} = "DEFAULT";
  exec "/bin/sh", "-c", $run;
  exit 126;
}
my $send = sub { kill $_[0], $pid; kill "-$_[0]", $$ };
my $interrupt = sub { $told = 1; $send->("INT"); alarm $_[0]; $due = 0 };
until (waitpid($pid, WNOHANG) == $pid) {
  # First, so that the command has its own signals back before an interrupt.
  select(undef, undef, undef, 0.05);
  if (!$seen && -e $aborted) {
    $seen = 1;
    $interrupt->($abort);
  } elsif ($due && !$told) {
    $late = 1;
    $interrupt->($kill);
  } elsif ($due) {
    # This process leaves the group it kills, and reports what it then reaps.
    setpgrp(0, $shell);
    $send->("KILL");
  }
}
exit($late ? 124 : $? & 127 ? 128 + ($? & 127) : $? >> 8);
`

/**
 * `SUPERVISE` with what macOS has: `LIMIT` (`$6`) in place of `timeout`, and a watcher that is one process, so that
 * ending it leaves no sleep behind. It is ended with KILL: a TERM that arrives before the forked shell has become the
 * watcher is taken by the trap it inherited, and lost. An abort is a TERM to this shell and to all of its group, so it
 * ends the `cat` too: the output is not waited for any longer, and the last kill of the Check's group follows.
 */
const SUPERVISE_MACOS = `trap 'exit 143' HUP INT TERM
d="$4.out"
mkfifo "$d" && echo >"$4" || exit 125
exec 3>&1
trap ': >"$4.abort"' HUP INT TERM
cat <"$d" >&3 &
f=$!
/usr/bin/perl -e "$6" -- "$1" "$2" "$3" "$5" "$4.abort" >"$d" 3>&- &
p=$!
wait "$p" 2>/dev/null
rc=$?
while kill -0 "$p" 2>/dev/null; do
  wait "$p" 2>/dev/null
  rc=$?
done
rm -f "$d"
if [ "$rc" != 124 ]; then
  kill -s KILL -- "-$p" 2>/dev/null
fi
/usr/bin/perl -e 'select(undef, undef, undef, $ARGV[0]); kill "-KILL", $ARGV[1]; kill "KILL", $ARGV[2]' -- "$1" "$p" "$f" >/dev/null 2>&1 3>&- &
k=$!
wait "$f" 2>/dev/null
kill -s KILL "$k" 2>/dev/null
wait "$k" 2>/dev/null
kill -s KILL -- "-$p" 2>/dev/null
exit "$rc"
`

/**
 * The roots to hide, by their real path: the data of the machine (`roots`), on Linux `/run` with the sockets of the
 * machine's services among it (whoever reaches the container daemon's can write anywhere); the operator's home, the Host
 * home and the operator's runtime directory, wherever they are; then the config's own. The config adds to these and cannot
 * take one away, only bind paths back. With `asWritten` nothing is resolved, and one that is not there
 * is kept; else it is left out.
 */
function hiddenRoots(config: ChecksConfig, roots: string[], asWritten = false): string[] {
  const all = [...roots, userInfo().homedir, process.env.DSH_HOME, process.env.XDG_RUNTIME_DIR, ...(config.hide ?? [])]
  return [
    ...new Set(
      all.filter((p): p is string => typeof p === 'string' && isAbsolute(p) && (asWritten || existsSync(p))).map((p) => (asWritten ? p : realpathSync(p))),
    ),
  ]
}

/** What the Check itself needs in view besides what the config opens. */
interface Needs {
  readable: string[]
  writable: string[]
  cwd: string
}
type Around = Pick<CheckRunnerDeps, 'namespace' | 'logins'>

/** What a platform decides about a Check: the command that holds it to its limit, and its containment. */
interface Platform {
  /** The argv that runs `run` under the limit, and writes into the file `begun` just before. */
  supervise(check: { run: string; limitSeconds: number; killAfterMs: number; graceMs: number; begun: string }): string[]
  /**
   * The command of the containment, up to the command it runs. Nothing runs in it unless the same arguments have just
   * worked on a command that does nothing; else it rejects.
   */
  contain(config: ChecksConfig, needs: Needs, env: Record<string, string>, around: Around): Promise<string[]>
  /** Whether a contained Check needs a `TMPDIR`: there is no private `/tmp`. */
  ownTemporary?: boolean
}

/** Linux, and whatever is not macOS. */
export const LINUX: Platform = {
  supervise: ({ run, limitSeconds, killAfterMs, begun }) => [
    '/bin/sh',
    '-c',
    SUPERVISE,
    'system-check',
    String(killAfterMs / 1000),
    String(limitSeconds),
    run,
    begun,
  ],
  async contain(config, needs, env) {
    const bwrap = resolveBwrap(config.bwrap ?? 'bwrap')
    const hidden = hiddenRoots(config, dataRoots())
    // Often a symlink into /run; without it no name resolves.
    const resolver = existsSync('/etc/resolv.conf') ? [realpathSync('/etc/resolv.conf')] : []
    const args = containArgs({
      hidden,
      readable: [...toolchainRoots(process.env.PATH, [...hidden, '/tmp']), ...needs.readable, ...resolver, ...(config.readable ?? [])],
      writable: [...needs.writable, ...(config.writable ?? [])],
      network: config.network ?? true,
      cwd: needs.cwd,
    })
    const contained = [bwrap, ...args]
    await probe(bwrap, [...contained, '/bin/true'], env)
    return contained
  },
}

const MACOS: Platform = {
  // After an abort the kill comes within the grace of the subprocess service.
  supervise: ({ run, limitSeconds, killAfterMs, graceMs, begun }) => [
    '/bin/sh',
    '-c',
    SUPERVISE_MACOS,
    'system-check',
    String(killAfterMs / 1000),
    String(limitSeconds),
    run,
    begun,
    String(Math.min(killAfterMs, graceMs * 0.8) / 1000),
    LIMIT,
  ],
  async contain(config, needs, env, { namespace = inNamespace, logins = () => [] }) {
    // A login can lie outside the homes, and in a directory that is opened.
    const hidden = hiddenRoots(config, [...dataRootsMacos(), ...logins()], true)
    const rules = containRules({
      hidden,
      readable: [...toolchainRoots(process.env.PATH, hidden), ...needs.readable, ...(config.readable ?? [])],
      writable: [...needs.writable, ...(config.writable ?? [])],
      network: config.network ?? true,
      cwd: needs.cwd,
    })
    // macOS has no /bin/true; the shell of the job has its own.
    await probe('sandbox-exec in a launchd job', namespace(['true'], { profile: { rules } }), { PATH: process.env.PATH, ...env }, needs.cwd)
    return namespace([], { profile: { rules } })
  },
  ownTemporary: true,
}

/** The Check runner of one row, on this machine. What the platform refuses of the config fails here, when the row is mounted. */
export function checkRunner(config: ChecksConfig, deps: CheckRunnerDeps): Checker {
  const clocks = { ...CLOCKS, ...deps }
  const platform = (deps.platform ?? process.platform) === 'darwin' ? MACOS : LINUX
  if (platform === MACOS && config.machines !== undefined)
    throw new Error('checks: machines means nothing on macOS, because other machines run Checks for a Host on Linux only: leave it out')
  if (platform === MACOS && config.bwrap !== undefined)
    throw new Error('checks: bwrap means nothing on macOS, where sandbox-exec contains a Check: leave it out')

  async function run(request: CheckRequest): Promise<CheckResult> {
    const { subject, check, signal } = request
    const attemptEnv = gitEnv(request.attempt)
    signal.throwIfAborted()
    const scratch = makeScratch('check', request.attempt)
    const worktree = join(scratch, 'work')
    const home = join(scratch, 'home')
    const begun = join(scratch, 'begun')
    const temporary = config.sandbox && platform.ownTemporary ? join(scratch, 'tmp') : undefined
    let mark: number | undefined
    try {
      mkdirSync(home)
      if (temporary !== undefined) mkdirSync(temporary)
      // Held open: what was written into it is still known when the command deleted its scratch directory.
      mark = openSync(begun, 'wx')
      const lacking = await checkOut(subject.repository, worktree, subject.commit, request.attempt, signal, clocks.checkoutMs, true)
      const commit = (await git(worktree, ['rev-parse', 'HEAD'], attemptEnv)).trim()
      if (commit !== subject.commit) throw new Error(`checked out ${commit}, not ${subject.commit}`)
      const common = resolve(worktree, (await git(worktree, ['rev-parse', '--git-common-dir'], attemptEnv)).trim())

      const path = process.env.PATH
      // With the sandbox off the Check runs as the operator would run it: the same disk, home and network. Its
      // processes are its own either way: a kill by name in another Attempt must not decide its Verdict.
      let contained = inNamespace([])
      if (config.sandbox) {
        contained = await platform.contain(config, { readable: [common], writable: [scratch], cwd: worktree }, attemptEnv, deps)
      } else {
        // Without it bubblewrap itself would fail as the Check's command, and that would be a Verdict.
        await probeNamespace(attemptEnv)
      }
      signal.throwIfAborted()

      const backstop = AbortSignal.timeout(Math.min(check.timeoutSeconds * 1000 + clocks.backstopMs, TIMER_MS))
      const env: Record<string, string | undefined> = {
        ...Object.fromEntries(Object.keys(process.env).map((key) => [key, undefined])),
        PATH: path,
        HOME: config.sandbox ? home : process.env.HOME,
        LANG: process.env.LANG,
        CI: '1',
        SYSTEM_CHECK_NAME: check.name,
        ...(temporary === undefined ? {} : { TMPDIR: temporary }),
        ...config.env,
        ...attemptEnv,
      }
      const started = performance.now()
      const handle = deps.subprocess.spawn({
        argv: [
          ...contained,
          ...platform.supervise({ run: check.run, limitSeconds: check.timeoutSeconds, killAfterMs: clocks.killAfterMs, graceMs: clocks.graceMs, begun }),
        ],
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
      // What the policy binds may have changed since the trial, and the script may have failed to make its fifo.
      if (fstatSync(mark).size === 0) {
        const around = platform === MACOS ? 'the launchd job' : 'bubblewrap'
        const why = `${around}, or the script that starts the command in it, failed after a trial run that worked (${stderr.trim() || `exit status ${outcome.exitCode}, signal ${outcome.signal ?? 'none'}`}); the Check was not run`
        throw new Error(config.sandbox ? `containment is not available: ${why}` : why)
      }
      return {
        name: check.name,
        run: check.run,
        commit,
        exitCode: outcome.exitCode,
        signal: outcome.signal ?? null,
        timedOut: backstop.aborted || outcome.exitCode === 124,
        durationMs: Math.max(0, Math.round(performance.now() - started)),
        stdout: handle.collected.stdout?.readFrom(0).text ?? '',
        // Last, where a cut of a long output takes nothing.
        stderr: lacking === 0 ? stderr : `${stderr}${stderr === '' || stderr.endsWith('\n') ? '' : '\n'}${lacks(lacking)}\n`,
      }
    } finally {
      if (mark !== undefined) closeSync(mark)
      await discardScratch('check', request.attempt, subject.repository)
    }
  }

  return { run, settle: (attempt, repository) => settleScratch('check', attempt, repository) }
}

/** `deps` is for the tests: a platform other than this one, and its jobs. */
export function apply(ctx: Context, raw: unknown, deps: Pick<CheckRunnerDeps, 'platform' | 'namespace'> = {}): void {
  const config = parseConfig(raw)
  const local = checkRunner(config, { ...deps, subprocess: ctx.subprocess, logins: () => ctx.work.facts().accounts.map(({ login }) => login) })
  const port = config.machines?.length ? withMachines(local, config) : local
  ctx.effect(() => ctx.work.registerCheck(port))
}
