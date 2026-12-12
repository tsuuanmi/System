/**
 * Running one check of `code.required-checks`: spawn `sh -c <run>` in a worktree with a minimal environment (through the Sandbox when one is
 * mounted), its output tails, the failure it gives and the Xvfb and Chrome processes it left running; and what the runs of one verify share
 * (the toolchain it records, the dependency order, the throwaway directory of an attempt).
 */
import { TextRetainer } from '@deepseek-ai/dsh-output-retention'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { Spawner } from '@system/attempt'
import { CLOCKS, isSetup } from '@system/work/contract'
import type { FailureFields } from '@system/work'
import { confine, type EnvBind, type SandboxGetter } from './confine.ts'
import { failureLine } from './reasons.ts'
import type { Check, CheckRun } from './checks.ts'
import type { RunFacts } from './check-plan.ts'

const TAIL = 16 * 1024

/** The first `node` on `path` that runs: where it is and its version (what a check's `node` is). */
export function nodeOn(path: string): { path: string; version: string } | undefined {
  for (const dir of path.split(':').filter(Boolean)) {
    const candidate = join(dir, 'node')
    if (candidate === process.execPath) return { path: candidate, version: process.version }
    try {
      return { path: candidate, version: execFileSync(candidate, ['--version'], { encoding: 'utf8' }).trim() }
    } catch {
      // Not here or not executable; try the next directory on PATH.
    }
  }
  return undefined
}

/** The pnpm a check's `pnpm` is on `path`, run as a check runs it (a throwaway HOME); undefined when it cannot be run. */
export function pnpmOn(path: string, home: string): string | undefined {
  const bin = path
    .split(':')
    .filter(Boolean)
    .map((dir) => join(dir, 'pnpm'))
    .find((candidate) => existsSync(candidate))
  if (!bin) return undefined
  try {
    return (
      execFileSync(bin, ['--version'], {
        encoding: 'utf8',
        timeout: CLOCKS.toolProbeBackstopMs,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { PATH: path, HOME: home, CI: '1', COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' },
      }).trim() || undefined
    )
  } catch {
    return undefined
  }
}

/** Item nodever-1: the first `checkEnv` variable named `*_HOME` or `*_DIR` whose path does not exist, as `NAME=path`. */
export function missingEnvPath(env: Record<string, string>): string | undefined {
  const name = Object.keys(env).find((k) => /(_HOME|_DIR)$/.test(k) && !existsSync(env[k]!))
  return name ? `${name}=${env[name]}` : undefined
}

/** Item sbxenv-2: the first `checkWritable` name whose `checkEnv` value is not an absolute path that exists, as `NAME=value`. */
export function missingWritablePath(env: Record<string, string>, writable: readonly string[]): string | undefined {
  const name = writable.find((k) => !isAbsolute(env[k] ?? '') || !existsSync(env[k]!))
  return name ? `${name}=${env[name]}` : undefined
}

/** A display server or browser: what a check's own tests leak, and what then holds a Worker's pipes and profile. */
const LEAKED = /^(Xvfb|chrome|chromium|chrome-headless-shell)$/

/**
 * The Xvfb and Chrome processes a check left running: those of this user whose environment carries the check's own
 * throwaway HOME (children keep it, and a leaked process is reparented, so its ancestry is no help). Each is killed.
 * With `check`, only those whose environment also names that check (`SYSTEM_CHECK_NAME`): checks that run at once share the HOME.
 * `stopped` holds the pids a sweep of the same verify already killed: a killed process can still be in /proc while it exits,
 * so a later sweep (the last one, with no check) does not name it again.
 */
export function stopLeftovers(
  home: string,
  check?: string,
  stopped: Set<number> = new Set(),
  kill: (pid: number) => void = (pid) => process.kill(pid, 'SIGKILL'),
): string[] {
  const found: string[] = []
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry) || stopped.has(Number(entry))) continue
    try {
      const name = readFileSync(`/proc/${entry}/comm`, 'utf8').trim()
      if (!LEAKED.test(name)) continue
      const environ = readFileSync(`/proc/${entry}/environ`, 'utf8').split('\0')
      if (!environ.includes(`HOME=${home}`) || (check !== undefined && !environ.includes(`SYSTEM_CHECK_NAME=${check}`))) continue
      kill(Number(entry))
      stopped.add(Number(entry))
      found.push(`${name} pid ${entry}`)
    } catch {
      // Gone already, another user's, or no /proc (not Linux): nothing to name.
    }
  }
  return found
}

/** The throwaway directory (and HOME) of one verify attempt: its name carries the attempt ID, so a later Host can tell whether the run is gone. */
export const scratchOf = (attemptId: string): string => join(tmpdir(), `system-checks-${attemptId.replace(/[^A-Za-z0-9-]/g, '-')}`)

/** Whether any process of this user has `home` as its HOME: what a check, and whatever it started, still running looks like. */
export function anyWithHome(home: string): boolean {
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    try {
      if (readFileSync(`/proc/${entry}/environ`, 'utf8').split('\0').includes(`HOME=${home}`)) return true
    } catch {
      // Gone already or another user's.
    }
  }
  return false
}

/**
 * Item chk-par-2: run `list` at most `width` at a time (make's `-j`; GitHub Actions' `needs`): a check starts once every setup
 * check (`setup: true`) before it in the list has finished, passed or not, and of the ready ones the first in the list starts
 * first. Width 1 is one after another in list order. A throw starts nothing more. One settled result per check, in list order,
 * whatever order the checks finish in.
 */
export function inDependencyOrder<C extends { name: string; setup?: boolean | undefined }, T>(
  list: readonly C[],
  width: number,
  run: (check: C) => Promise<T>,
): Promise<PromiseSettledResult<T>>[] {
  const results = list.map(() => Promise.withResolvers<T>())
  const started = list.map(() => false)
  const finished = list.map(() => false)
  let running = 0
  let thrown: { error: unknown } | undefined
  const ready = (i: number): boolean => list.slice(0, i).every((check, j) => finished[j] || !isSetup(check))
  const pump = (): void => {
    for (let i = 0; i < list.length && (thrown || running < width); i++) {
      if (started[i]) continue
      if (thrown) {
        started[i] = true
        results[i]!.reject(thrown.error)
        continue
      }
      if (!ready(i)) continue
      started[i] = true
      running++
      void run(list[i]!)
        .then(
          (value) => results[i]!.resolve(value),
          (error: unknown) => {
            thrown ??= { error }
            results[i]!.reject(error)
          },
        )
        .finally(() => {
          finished[i] = true
          running--
          pump()
        })
    }
  }
  pump()
  return results.map(({ promise }) =>
    promise.then(
      (value): PromiseSettledResult<T> => ({ status: 'fulfilled', value }),
      (reason: unknown): PromiseSettledResult<T> => ({ status: 'rejected', reason }),
    ),
  )
}

/** The last TAIL bytes of a check's output, cut on a character boundary (never inside a surrogate pair). */
export const outputTail = (text: string) => {
  const retainer = new TextRetainer({ kind: 'tail', maxBytes: TAIL })
  retainer.push(text)
  return retainer.finish().text
}

/**
 * The signature of a run's output (i-38): the SHA-256 of its last 20 lines with the run's own directories removed (literal split and join)
 * and every ASCII digit dropped. It is only compared for equality with another run's, never read, so a difference it wrongly finds only
 * downgrades a verdict from `base-broken` to `load`.
 */
export function outputSignature(output: string, dirs: readonly string[]): string {
  let text = output.split('\n').slice(-20).join('\n')
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) if (dir) text = text.split(dir).join('')
  return createHash('sha256').update(text.replace(/[0-9]/g, '')).digest('hex')
}

/** What one check run needs from its verify: where it runs, what it sees, and how its reuse key is made. */
export interface CheckRunDeps {
  spawner: Spawner
  now: () => number
  sandbox?: SandboxGetter | undefined
  /** The verifiers row's `checkEnv` and its variable names. */
  givenEnv: Record<string, string>
  extra: string[]
  /** Item sbxenv-5: the binds `requiredChecks` resolved before the checkout, bound as given. */
  binds?: EnvBind[] | undefined
  /** `SYSTEM_CHECK_BASE`: the commit the change is compared with. */
  checkBase: string
  /** PATH of the check, with the repository's Node first; the verify attempt's throwaway directory. */
  path: string
  scratch: string
  node: { path: string; version: string } | undefined
  pnpmVersion: string | undefined
  /** The pids this verify's leftovers sweeps already killed. */
  stopped: Set<number>
  /** The reuse key of a check on a commit (the reuse index's `keyOf` at this verify's base). */
  keyOf: (check: Check, commit: string) => Promise<string>
}

/** One check on one commit's worktree: the change and the base run it the same way, so "fails" means the same on both. */
export async function runCheck(
  deps: CheckRunDeps,
  check: Check,
  cwd: string,
  commit: string,
  home: string,
  alongside: boolean,
): Promise<{ run: CheckRun; facts: RunFacts; failed?: string; fields?: FailureFields }> {
  const { spawner, now, sandbox, givenEnv, extra, binds, checkBase, path, scratch, node, pnpmVersion, stopped } = deps
  const started = now()
  const key = isSetup(check) ? undefined : await deps.keyOf(check, commit)
  // `timeout` interrupts the whole group first, so a test runner says what it was running; the abort is the backstop.
  const backstop = AbortSignal.timeout(check.timeoutSeconds * 1000 + CLOCKS.checkBackstopMs)
  const env = {
    ...Object.fromEntries(Object.keys(process.env).map((k) => [k, undefined])),
    ...givenEnv,
    SYSTEM_CHECK_BASE: checkBase,
    SYSTEM_CHECK_NAME: check.name,
    LANG: process.env.LANG,
    PATH: path,
    HOME: home,
    CI: '1',
  }
  const argv = ['timeout', '-s', 'INT', '-k', String(CLOCKS.checkKillAfterMs / 1000), String(check.timeoutSeconds), '/bin/sh', '-c', check.run]
  const spawned = spawner.spawn({
    argv: sandbox ? await confine(sandbox, argv, { scratch, cwd, env, binds }) : argv,
    cwd,
    signal: backstop,
    graceMs: CLOCKS.checkGraceMs,
    env,
  })
  const outcome = await spawned.done
  const leftovers = stopLeftovers(home, alongside ? check.name : undefined, stopped)
  const run = {
    name: check.name,
    run: check.run,
    commit,
    exitCode: outcome.exitCode,
    signal: outcome.signal,
    timedOut: backstop.aborted || outcome.exitCode === 124,
    durationMs: Math.max(0, Math.round(now() - started)),
    ...(key ? { key } : {}),
    stdoutTail: outputTail(spawned.stdout()),
    stderrTail: outputTail(spawned.stderr()),
    ...(leftovers.length ? { leftovers } : {}),
    ...(extra.length ? { checkEnv: extra } : {}),
    // Item sbxenv-3 (N-1): `checkWritable` is not written yet: the release before has a strict `check-run@1` schema. The release after this one writes it
    // (the sorted names, absent when none); the reuse key already holds them.
    ...(node ? { nodeVersion: node.version, nodePath: node.path } : {}),
    ...(pnpmVersion ? { pnpmVersion } : {}),
  }
  let failure: string | undefined
  let fields: FailureFields | undefined
  if (run.timedOut) {
    failure = `${check.name} (timed out after ${check.timeoutSeconds} s)`
    fields = { kind: 'check', check: check.name, cause: 'timeout' }
  } else if (run.exitCode !== 0) {
    const line = failureLine(
      check.name,
      run.exitCode,
      run.signal,
      { stderr: spawned.stderr(), stdout: spawned.stdout() },
      Object.values(givenEnv).filter((v): v is string => typeof v === 'string'),
    )
    failure = line.reason
    fields = { kind: 'check', check: check.name }
  } else if (leftovers.length) {
    failure = `${check.name} (left running: ${leftovers.join(', ')})`
    fields = { kind: 'check', check: check.name, cause: 'leftovers' }
  }
  // Kept in memory only (check-run@1 is unchanged): the stdout then the stderr, each without its trailing newline, so the last 20 lines are of both.
  const output = [spawned.stdout(), spawned.stderr()].map((text) => text.replace(/\n+$/, '')).join('\n')
  const facts = {
    exitCode: run.exitCode,
    signal: run.signal ?? null,
    timedOut: run.timedOut,
    signature: outputSignature(output, [cwd, home, scratch]),
  }
  return { run, facts, ...(failure ? { failed: failure, fields } : {}) }
}
