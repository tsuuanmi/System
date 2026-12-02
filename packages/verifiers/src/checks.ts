/**
 * `code.required-checks`: run a repository's required check commands on a
 * fresh worktree of the exact commit under judgment.
 *
 * Criteria are pinned at admission from `.system/checks.yaml` **at the task's
 * base commit**, so a Worker cannot weaken them by editing that file. Each
 * check runs `sh -c <run>` in the worktree with a minimal environment and its
 * own timeout; its exit, duration and output tails are one evidence Artifact.
 * The change is what differs from the task's base (and from the subject's parent); a check that failed in an earlier verdict of the same step in the Work runs again.
 * Verdict: `pass` when every check exits 0 and leaves no Xvfb or Chrome running (it is named and killed), `fail` when any does not (a
 * timeout is a failure), `inconclusive` when every failing check fails on the base commit too (run again by name, up to the
 * last failed check; not for a subject that is the base itself) and still does when the failing checks are run once more, on the change and then on the base
 * (sc-13: load, not the change, often fails a check; the re-run is one, never more, and the evidence holds all runs in order: change, base, change, base). If the change then passes, the
 * verdict follows it (`pass`); if the base now passes and the change still fails, the change's failure counts (`fail`); `error` when the checks could not be run at all.
 */
import { createHash } from 'node:crypto'
import { TextRetainer } from '@deepseek-ai/dsh-output-retention'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, normalize, sep } from 'node:path'
import type { Spawner } from '@system/runtime-cli/contract'
import type { Artifacts } from '@system/artifacts/contract'
import { addWorktree, git, removeWorktree } from '@system/git'
import { branchRef, checkSelected, repositoryConfig, verifierRerunReason, TASK_KIND, GIT_TREE_KIND, type VerifierPort } from '@system/work/contract'
import type { FailureFields, GitTreeContent, Task, VerifyResult } from '@system/work'
import { parse } from 'yaml'
import { SandboxRefused, confine, type SandboxGetter } from './confine.ts'
import { failureLine, nodeBin } from './reasons.ts'
import { z } from 'zod'

export const CHECKS_FILE = '.system/checks.yaml'
/** The criteria names, pinned in the `checks@1` Artifact, and what each verdict means; any other name refuses admission. */
const REPO_CHECKS = 'repo-checks-v1'
/** `repo-checks-v1` with one difference: a run where no check ran (every one filtered out by `paths`) is `inconclusive`, not `pass`. */
export const REPO_CHECKS_V2 = 'repo-checks-v2'
/** `repo-checks-v2` for a release checked against the running one (`system update`): the event of its run is `release`. */
export const REPO_CHECKS_RELEASE = 'repo-checks-release-v1'
/** The events a check can name with `on:` (GitHub Actions' `on:`): a Work's checks step, the merge queue's re-check, a release check by `system update`. */
const CHECK_EVENTS = ['pull_request', 'merge_group', 'release'] as const
type CheckEvent = (typeof CHECK_EVENTS)[number]
/**
 * The small mode (ro-15, Satisfied): the Task's base is not judged by the repository's checks but by exactly the tests the verify step's input
 * `tests` names (one `<test file> "<test name>"` per line), run with `node --test-name-pattern <file>` (the file itself, not `--test`, which counts the file as a test that passed) after the pinned setup checks (a check with `setup: true`).
 * A listed test that matches nothing is a failure, so a wrong name never passes.
 */
const SATISFIED_TESTS = 'satisfied-tests-v1'
/**
 * A check declares `setup: true` (it makes what later checks use, such as node_modules and dist): it runs first and once, and is never reused.
 * Compatibility for a repository whose `.system/checks.yaml` declares no `setup:` yet (System declares it since wave 3): REMOVE once DNA's
 * checks.yaml declares `setup:` and `reads:` (DNA Item scripts-1):
 * a file where no check has a `setup` key reads the checks named `install` and `build` as setup, as every release before did.
 */
const LEGACY_SETUP_NAMES = ['install', 'build']
type Check = Checks['checks'][number]
/** Whether `check` is a setup check: its `setup` once `withSetup` resolved it, else the legacy names (a list that was not resolved). */
const isSetup = (check: { name: string; setup?: boolean | undefined }): boolean => check.setup ?? LEGACY_SETUP_NAMES.includes(check.name)
/** `checks` with `setup` resolved on every check: the declared value when any check of the file declares one, else the legacy names. */
const withSetup = (checks: Checks): Checks => {
  const declared = checks.checks.some((check) => check.setup !== undefined)
  return { ...checks, checks: checks.checks.map((check) => ({ ...check, setup: declared ? check.setup === true : LEGACY_SETUP_NAMES.includes(check.name) })) }
}
/**
 * The bound of one named test of `satisfied-tests-v1` when the verifier's config names none: generous, since a test that hangs is
 * caught by this bound alone; a repository whose tests run longer sets `namedTestTimeoutSeconds` in the verifiers row.
 */
export const DEFAULT_NAMED_TEST_TIMEOUT_SECONDS = 1800
/** `timeout -k`: seconds after the interrupt a check still running is killed. */
const KILL_AFTER_SECONDS = 10
/** Seconds past a check's `timeoutSeconds` before the abort signal (the backstop for a `timeout` that itself hangs) ends it. */
const BACKSTOP_SECONDS = 20
/** The variable that gives each check its base (the commit its change is compared with). */
const BASE_VARIABLE = 'SYSTEM_CHECK_BASE'
const CRITERIA_NAMES = [REPO_CHECKS, REPO_CHECKS_V2, REPO_CHECKS_RELEASE, SATISFIED_TESTS] as const
/** The event a verify step's criteria name stands for when its request names none: `release` for the release criteria, otherwise `pull_request`. */
const eventOfCriteria = (name: string): CheckEvent => name === REPO_CHECKS_RELEASE ? 'release' : 'pull_request'
const TAIL = 16 * 1024

export const CHECKS_KIND = { kind: 'checks', schemaVersion: 1 } as const
/** The top-level keys of a checks file and the keys of one check: the one place that lists them. The schemas below must have exactly these keys (`satisfies`), and criteria-pins.test.ts reads them from `main` (Escaped defect 7: a file uses only keys the last release knows). */
export const CHECKS_FILE_KEYS = ['checks', 'afterInstall', 'gates', 'parallel'] as const
export const CHECK_KEYS = ['name', 'run', 'timeoutSeconds', 'paths', 'on', 'red', 'setup', 'reads'] as const
const checkSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9-]*$/),
  run: z.string().min(1),
  /** A hung check's backstop, not a budget: no ceiling, default 600. */
  timeoutSeconds: z.number().int().positive().default(600),
  /** Globs (GitHub Actions' `paths`, with `!` exclusions: the last pattern matching a file decides): the check runs only when the change touches an included file or it failed earlier in the Work; without it, always. */
  paths: z.array(z.string().min(1)).min(1).optional(),
  /** The events the check runs on (GitHub Actions' `on:`); without it, on every event. */
  on: z.array(z.enum(CHECK_EVENTS)).min(1).optional(),
  /** Ignored: read for old files and old `checks@1` (a verdict reason notes it). */
  red: z.enum(['pass', 'fail']).optional(),
  /** The check makes what later checks use (node_modules, dist): it runs first and once, never reused, and a later check waits for it. A file with no `setup` key at all keeps the names `install` and `build` as setup (compatibility, see LEGACY_SETUP_NAMES). */
  setup: z.boolean().optional(),
  /** What the check's result depends on besides its files: `base` (the base and commit IDs: it compares them, `SYSTEM_CHECK_BASE`), `release` (the last release commit); both go into the reuse key. A file with no `reads` key at all keeps the text scan of `run` and the files it names (compatibility, see `scansReads`). */
  reads: z.array(z.enum(['base', 'release'])).min(1).optional(),
} satisfies Record<(typeof CHECK_KEYS)[number], z.ZodTypeAny>).strict()
export const checksFileSchema = z.object({
  checks: z.array(checkSchema).min(1).max(40),
  /** Item fl-5: checks `system update` runs on the installed release (`release.install-check`); same schema as `checks`. */
  afterInstall: z.array(checkSchema).min(1).max(20).optional(),
  /** Item gate-1: globs of paths whose change is held for the Operator's Approval after its checks pass (read from the base commit by the merge queue, packages/effects). */
  gates: z.array(z.string().min(1)).optional(),
  /** Item chk-par-2: how many checks run at once (make's `-j`); without it, 1: one after another in file order, as before. */
  parallel: z.number().int().min(1).max(16).optional(),
} satisfies Record<(typeof CHECKS_FILE_KEYS)[number], z.ZodTypeAny>).strict()
/** The checks of a `.system/checks.yaml` text (and its `afterInstall` list when it has one), or why the schema refuses it (`checks.yaml` as `bootstrap check` and admission both read it). */
export function parseChecksFile(text: string): { checks: Checks['checks']; afterInstall?: Checks['checks']; parallel?: number } | { problem: string } {
  const parsed = checksFileSchema.safeParse(parse(text))
  return parsed.success ? { checks: parsed.data.checks, ...(parsed.data.afterInstall ? { afterInstall: parsed.data.afterInstall } : {}), ...(parsed.data.parallel ? { parallel: parsed.data.parallel } : {}) } : { problem: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }
}
export const checksSchema = z.object({
  name: z.string(),
  source: z.object({ repository: z.string(), commit: z.string(), path: z.literal(CHECKS_FILE) }).strict(),
  checks: checksFileSchema.shape.checks,
  parallel: checksFileSchema.shape.parallel,
}).strict()
export type Checks = z.infer<typeof checksSchema>

export const CHECK_RUN_KIND = { kind: 'check-run', schemaVersion: 1 } as const
export const checkRunSchema = z.object({
  name: z.string(),
  run: z.string(),
  commit: z.string(),
  exitCode: z.number().int().nullable(),
  signal: z.string().nullable(),
  timedOut: z.boolean(),
  /** Xvfb and Chrome processes the check started and left running (stopped by the verifier), as `name pid N`. */
  leftovers: z.array(z.string()).optional(),
  /** The names (never the values) of the machine-level `checkEnv` variables the check was given. */
  checkEnv: z.array(z.string()).optional(),
  /** Item nodever-1: the Node and pnpm the check ran with, and the Node's path (absent in older records, and pnpm when it could not be run). */
  nodeVersion: z.string().optional(),
  nodePath: z.string().optional(),
  pnpmVersion: z.string().optional(),
  /** Item chk-reuse-1: the hash of this check's inputs (its definition, the files its `paths` select, the toolchain); a pass with a key can be reused by a later run with the same key. */
  key: z.string().optional(),
  durationMs: z.number().int().nonnegative(),
  stdoutTail: z.string(),
  stderrTail: z.string(),
}).strict()

/** The verifiers row's `checkEnv`: variables every check is given on top of its minimal environment (Item df-2). */
export const checkEnvSchema = z.record(z.string().regex(/^[A-Z_][A-Z0-9_]*$/), z.string())
  .refine((env) => !['HOME', 'PATH', 'CI'].some((k) => k in env), { message: 'HOME, PATH and CI cannot be set' })

/** The first `node` on `path` that runs: where it is and its version (what a check's `node` is). */
function nodeOn(path: string): { path: string; version: string } | undefined {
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
function pnpmOn(path: string, home: string): string | undefined {
  const bin = path.split(':').filter(Boolean).map((dir) => join(dir, 'pnpm')).find((candidate) => existsSync(candidate))
  if (!bin) return undefined
  try {
    return execFileSync(bin, ['--version'], { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: path, HOME: home, CI: '1', COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' } }).trim() || undefined
  } catch {
    return undefined
  }
}

/** Item nodever-1: the first `checkEnv` variable named `*_HOME` or `*_DIR` whose path does not exist, as `NAME=path`. */
function missingEnvPath(env: Record<string, string>): string | undefined {
  const name = Object.keys(env).find((k) => /(_HOME|_DIR)$/.test(k) && !existsSync(env[k]!))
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
export function stopLeftovers(home: string, check?: string, stopped: Set<number> = new Set(), kill: (pid: number) => void = (pid) => process.kill(pid, 'SIGKILL')): string[] {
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

/** Whether a check runs for `event` on a change touching `touched` (the rule is `checkSelected` of `@system/work`, shared with the merge queue). */
export const selected = checkSelected

/** Whether `paths` include `file`: the same rule as `selected` reads. */
const pathIncluded = (paths: readonly string[], file: string): boolean => checkSelected({ paths }, [file])

/** Item chk-reuse-1: the files whose change invalidates every check's pass when the checks install dependencies: package manifests and the lockfile. */
const isManifest = (file: string): boolean => /(^|\/)package\.json$/.test(file) || file === 'pnpm-lock.yaml' || file === 'pnpm-workspace.yaml'

/** The throwaway directory (and HOME) of one verify attempt: its name carries the attempt ID, so a later Host can tell whether the run is gone. */
const scratchOf = (attemptId: string): string => join(tmpdir(), `system-checks-${attemptId.replace(/[^A-Za-z0-9-]/g, '-')}`)

/** Whether any process of this user has `home` as its HOME: what a check, and whatever it started, still running looks like. */
function anyWithHome(home: string): boolean {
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

const quote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`

/**
 * Item chk-par-2: run `list` at most `width` at a time (make's `-j`; GitHub Actions' `needs`): a check starts once every setup
 * check (`setup: true`) before it in the list has finished, passed or not, and of the ready ones the first in the list starts
 * first. Width 1 is one after another in list order. A throw starts nothing more. One settled result per check, in list order,
 * whatever order the checks finish in.
 */
export function inDependencyOrder<C extends { name: string; setup?: boolean | undefined }, T>(list: readonly C[], width: number, run: (check: C) => Promise<T>): Promise<PromiseSettledResult<T>>[] {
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
      void run(list[i]!).then((value) => results[i]!.resolve(value), (error: unknown) => {
        thrown ??= { error }
        results[i]!.reject(error)
      }).finally(() => {
        finished[i] = true
        running--
        pump()
      })
    }
  }
  pump()
  return results.map(({ promise }) => promise.then((value): PromiseSettledResult<T> => ({ status: 'fulfilled', value }), (reason: unknown): PromiseSettledResult<T> => ({ status: 'rejected', reason })))
}

/** The tests a `satisfied-tests-v1` run names: `<test file> "<test name>"` per line, files relative to the repository and inside it. */
function parseTests(text: string): { file: string; name: string }[] {
  const tests = text.split('\n').map((line) => line.trimEnd()).filter(Boolean).map((line) => {
    const match = /^(\S+) "(.+)"$/.exec(line)
    if (!match) throw new Error(`not a test line (<test file> "<test name>"): ${line}`)
    const file = normalize(match[1]!)
    if (isAbsolute(file) || file.split(sep).includes('..')) throw new Error(`the test file ${match[1]} is not inside the repository`)
    return { file, name: match[2]! }
  })
  if (!tests.length) throw new Error('no test named')
  if (tests.length > 50) throw new Error(`${tests.length} tests named; at most 50`)
  return tests
}

/** The last TAIL bytes of a check's output, cut on a character boundary (never inside a surrogate pair). */
export const outputTail = (text: string) => {
  const retainer = new TextRetainer({ kind: 'tail', maxBytes: TAIL })
  retainer.push(text)
  return retainer.finish().text
}

function contentOf<T>(artifacts: Artifacts, id: string, kind: string): T {
  const read = artifacts.get(id)
  if (read.state !== 'stored' || read.envelope.kind !== kind) throw new Error(`${id} is not a stored ${kind} Artifact`)
  return read.envelope.content as T
}

export function requiredChecks(artifacts: Artifacts, spawner: Spawner, now: () => number = Date.now, checkEnv: Record<string, string> = {}, maxConcurrentChecks?: number, sandbox?: SandboxGetter, namedTestTimeoutSeconds: number = DEFAULT_NAMED_TEST_TIMEOUT_SECONDS): VerifierPort {
  const given = checkEnvSchema.safeParse(checkEnv)
  if (!given.success) throw new Error(`checkEnv is invalid: ${given.error.issues.map((i) => `${i.path.join('.')}${i.path.length ? ': ' : ''}${i.message}`).join('; ')}`)
  const givenEnv: Record<string, string> = given.data
  const extra = Object.keys(givenEnv)
  const producer = { type: 'verifier' as const, ref: 'code.required-checks' }
  const diffNames = async (repository: string, from: string, to: string): Promise<string[]> =>
    from === to ? [] : (await git(repository, ['diff', '--name-only', '--no-renames', from, to])).split('\n').filter(Boolean)

  /**
   * Item chk-reuse-1: the key of a check on a commit is the hash of its definition, the toolchain (the Node on PATH, the pnpm of `packageManager`) and the tree of the
   * files its `paths` select (every file without `paths`), plus the package manifests and the lockfile when the checks install dependencies. `find` returns the
   * earlier passing run with that key and a `pass` verdict that holds it as evidence (the controller stores verdicts, so a run no verdict names is not reused).
   * Item inst-1: never the commit ID or the event (`on` selects whether a check runs, not what it computes), so a release reuses the integration Work's passes;
   * except for a check that declares `reads: [base]`, whose result depends on the history between `SYSTEM_CHECK_BASE` and the commit: its key also holds both commit IDs;
   * and a check that declares `reads: [release]` (the upgrade rehearsal's last release): its key also holds that commit.
   */
  const reuser = (repository: string, checks: Checks, extraNames: string[], path: string) => {
    const lists = new Map<string, Promise<{ file: string; entry: string }[]>>()
    const listOf = (commit: string) => {
      if (!lists.has(commit)) {
        lists.set(commit, git(repository, ['ls-tree', '-r', '-z', commit]).then((out) => out.split('\0').filter(Boolean).map((line) => ({ file: line.slice(line.indexOf('\t') + 1), entry: line }))))
      }
      return lists.get(commit)!
    }
    const node = nodeOn(path)?.version ?? ''
    const toolchains = new Map<string, Promise<string>>()
    const toolchainOf = (commit: string): Promise<string> => {
      if (!toolchains.has(commit)) {
        // No readable package.json: no pnpm version to record.
        toolchains.set(commit, git(repository, ['show', `${commit}:package.json`]).then((text) => String((JSON.parse(text) as { packageManager?: string }).packageManager ?? '')).catch(() => '').then((pnpm) => `${node} ${pnpm}`))
      }
      return toolchains.get(commit)!
    }
    /**
     * Compatibility, REMOVE once DNA's checks.yaml declares `reads:` (DNA Item scripts-1; System declares it since wave 3): a file where no
     * check has a `reads` key finds what a check reads by scanning its `run`, and the files its `run` names, for the text.
     */
    const scansReads = !checks.checks.some((check) => check.reads !== undefined)
    /** Whether a check reads `text`: its `run` names it, or names a file of the commit whose text does (`sh scripts/secrets-check.sh`, `node scripts/unit-affected.ts`). */
    const reads = async (check: Checks['checks'][number], commit: string, text: string): Promise<boolean> => {
      if (check.run.includes(text)) return true
      const files = new Map((await listOf(commit)).map(({ file, entry }) => [file, entry]))
      for (const word of new Set(check.run.split(/[\s;&|()<>"'`=]+/))) {
        const entry = files.get(word.replace(/^\.\//, ''))
        if (!entry?.includes(' blob ')) continue
        if ((await git(repository, ['cat-file', 'blob', entry.split(' ')[2]!.split('\t')[0]!])).includes(text)) return true
      }
      return false
    }
    /** The last release a check that reads it (the upgrade rehearsal) starts from: the remote's release branch, else the local one, as this repository has it now (`.system/repository.yaml`; `origin/main` and `main` by default). */
    const lastRelease = async (): Promise<string> => {
      const { releaseBranch, remote } = await repositoryConfig(repository)
      const ref = await branchRef(repository, releaseBranch, remote)
      return ref ? git(repository, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]).then((out) => out.trim(), () => '') : ''
    }
    const installs = checks.checks.some(isSetup)
    const keyOf = async (check: Checks['checks'][number], commit: string, base: string): Promise<string> => {
      const files = (await listOf(commit)).filter(({ file }) => (check.paths ? pathIncluded(check.paths, file) : true) || (installs && isManifest(file))).map(({ entry }) => entry).sort()
      const { name, run, timeoutSeconds, paths } = check
      const { releaseBranch, remote } = await repositoryConfig(repository)
      const readsBase = scansReads ? await reads(check, commit, BASE_VARIABLE) : check.reads?.includes('base') === true
      const readsRelease = scansReads ? await reads(check, commit, `${remote}/${releaseBranch}`) : check.reads?.includes('release') === true
      const history = readsBase ? { base, commit } : {}
      // A check that reads the last release depends on that commit too: its pass is not reused once the release moved.
      const release = readsRelease ? { release: await lastRelease() } : {}
      return createHash('sha256').update(JSON.stringify({ definition: { name, run, timeoutSeconds, paths }, env: extraNames, toolchain: await toolchainOf(commit), files, ...history, ...release })).digest('hex')
    }
    let passes: Map<string, string> | undefined
    const find = async (check: Checks['checks'][number], commit: string, base: string): Promise<{ run: string; verdict: string } | undefined> => {
      const key = await keyOf(check, commit, base)
      if (!passes) {
        // Evidence ID to the pass verdict that holds it (a verdict that ran it, over one that itself reused it).
        passes = new Map()
        for (const id of artifacts.idsByKind('verdict')) {
          const read = artifacts.get(id)
          if (read.state !== 'stored') continue
          const verdict = read.envelope.content as { verdict: string; reason: string; evidence: string[]; verifier: { ref: string } }
          if (verdict.verdict !== 'pass' || verdict.verifier.ref !== 'code.required-checks') continue
          for (const evidence of verdict.evidence) if (!passes.has(evidence) || !verdict.reason.includes('(reused ')) passes.set(evidence, id)
        }
      }
      for (const id of artifacts.idsByKind(CHECK_RUN_KIND.kind)) {
        const verdict = passes.get(id)
        if (!verdict) continue
        const read = artifacts.get(id)
        if (read.state !== 'stored') continue
        const run = read.envelope.content as z.infer<typeof checkRunSchema>
        if (run.key === key && run.name === check.name && run.exitCode === 0 && !run.timedOut && !run.leftovers?.length) return { run: id, verdict }
      }
      return undefined
    }
    return { keyOf, find }
  }

  return {
    ref: 'code.required-checks',
    version: '1',
    capabilities: ['code.required-checks'],
    ...(maxConcurrentChecks === undefined ? {} : { maxConcurrentChecks }),
    // A check of a Host that died is gone when no process has its throwaway HOME any more.
    async gone(attemptId) { return !anyWithHome(scratchOf(attemptId)) },
    // A task on its own (code-checks.yaml alone) has its base commit checked as it is.
    accepts: ['git-tree', 'task'],
    async criteria({ name, input }) {
      // A typo must not silently mean "every check passes".
      if (!(CRITERIA_NAMES as readonly string[]).includes(name)) throw new Error(`unknown criteria ${name} for code.required-checks; known: ${CRITERIA_NAMES.join(', ')}`)
      if (!input) throw new Error('the Work has no input task naming a repository')
      // The checks come from a base the Worker did not write, never from the change itself.
      const read = artifacts.get(input)
      if (read.state !== 'stored') throw new Error(`${input} is not a stored Artifact`)
      let baseId: string
      let base: GitTreeContent
      if (read.envelope.kind === GIT_TREE_KIND.kind) {
        // land-1: a change that already exists has no Task; its checks come from its parent commit, the base it was made on.
        const change = read.envelope.content as GitTreeContent
        if (!change.parent) throw new Error('the change has no parent commit to pin the checks from (system task new --repo)')
        const tree = (await git(change.repository, ['rev-parse', `${change.parent}^{tree}`])).trim()
        base = { repository: change.repository, commit: change.parent, tree, parent: change.parent }
        baseId = (await artifacts.put({ ...GIT_TREE_KIND, content: base, subject: { type: 'git-commit', ref: change.parent }, classification: 'local-private', producer })).id
      } else {
        if (read.envelope.kind !== TASK_KIND.kind) throw new Error('the checks are pinned from a task with a base commit (system task new --repo), not from the change itself')
        const task = read.envelope.content as Task
        if (!task.base) throw new Error('the input task has no base commit (system task new --repo)')
        baseId = task.base
        base = contentOf<GitTreeContent>(artifacts, task.base, 'git-tree')
      }
      let text: string
      try {
        text = await git(base.repository, ['show', `${base.commit}:${CHECKS_FILE}`])
      } catch {
        throw new Error(`no ${CHECKS_FILE} at commit ${base.commit} of ${base.repository}`)
      }
      const parsed = parseChecksFile(text)
      if ('problem' in parsed) throw new Error(`${CHECKS_FILE} at ${base.commit} is invalid: ${parsed.problem}`)
      const content: Checks = { name, source: { repository: base.repository, commit: base.commit, path: CHECKS_FILE }, checks: parsed.checks, ...(parsed.parallel ? { parallel: parsed.parallel } : {}) }
      return (await artifacts.put({ ...CHECKS_KIND, content, inputs: [baseId], classification: 'operator-shared', producer })).id
    },
    async verify(request): Promise<VerifyResult> {
      try {
        return await verifyChecks(request)
      } catch (error) {
        // The Sandbox is part of the run: a check refused it never ran, so the verdict is an error of the layer, not of the change.
        if (!(error instanceof SandboxRefused)) throw error
        return { verdict: 'error', cause: 'load', reason: error.message, subject: request.subject, criteria: request.criteria, evidence: [] }
      }
    },
  }

  async function verifyChecks(request: Parameters<VerifierPort['verify']>[0]): Promise<VerifyResult> {
      /** The fields of each check's latest failure, set where the check ran (`runChecks`): the verdict names the first failed check's. */
      const fieldsByCheck = new Map<string, FailureFields>()
      const verdict = (v: VerifyResult['verdict'], reason: string, evidence: string[], cause?: VerifyResult['cause'], failedCheck?: string): VerifyResult => ({ ...(cause === 'load' ? { cause, failure: { kind: 'load' as const, ...(failedCheck ? { check: failedCheck } : {}) } } : failedCheck && (v === 'fail' || v === 'inconclusive') ? { failure: fieldsByCheck.get(failedCheck) ?? { kind: 'check' as const, check: failedCheck } } : {}), verdict: v, reason: ignoredRed && (v === 'pass' || v === 'fail') ? `${reason}; note: red: in ${CHECKS_FILE} is ignored` : reason, subject: request.subject, criteria: request.criteria, evidence })
      const subject = artifacts.get(request.subject)
      const treeId = subject.state === 'stored' && subject.envelope.kind === TASK_KIND.kind ? (subject.envelope.content as Task).base ?? '' : request.subject
      const tree = contentOf<GitTreeContent>(artifacts, treeId, 'git-tree')
      const checks = withSetup(contentOf<Checks>(artifacts, request.criteria, CHECKS_KIND.kind))
      const ignoredRed = checks.checks.some((check) => check.red)
      // Item nodever-1: a configured *_HOME or *_DIR that is not there fails now, not later inside a check.
      const missing = missingEnvPath(givenEnv)
      if (missing) return verdict('error', `checkEnv names a path that does not exist: ${missing} (fix the verifiers row's checkEnv)`, [])
      const scratch = scratchOf(request.attemptId)
      rmSync(scratch, { recursive: true, force: true })
      mkdirSync(scratch)
      const worktree = join(scratch, 'work')
      try {
        await addWorktree(tree.repository, worktree, tree.commit)
      } catch (error) {
        rmSync(scratch, { recursive: true, force: true })
        return verdict('error', `could not check out ${tree.commit}: ${(error as Error).message}`, [])
      }
      const evidence: string[] = []
      const failed: string[] = []
      /** The checks that failed on the change, in file order: the verdict's failure fields are the first one's. */
      const failedNames: string[] = []
      const ran: string[] = []
      const skipped: string[] = []
      /** Leftovers no check could be named for (a process of a check run alongside others that dropped `SYSTEM_CHECK_NAME`): they fail the verdict. */
      const strays: string[] = []
      const stopped = new Set<number>()
      let flaky = ''
      /** reopen-1: per failed check, whether the base fails it too or the change broke it; set when the base was run. */
      let baseNote = ''
      try {
        // The repository's Node first on PATH, whatever the Host's PATH has (PROP-0007 decision 3).
        let bin: string | undefined
        try {
          bin = nodeBin(worktree)
        } catch (error) {
          return verdict('error', (error as Error).message, [])
        }
        const path = [bin, process.env.PATH].filter(Boolean).join(':')
        const node = nodeOn(path)
        const pnpmVersion = pnpmOn(path, scratch)
        const reuse = reuser(tree.repository, checks, extra, path)
        // What the change touches against the base its checks were pinned from (PROP-0007 decision 5); a commit checked as it is runs them all.
        // A tree that names its parent is a change from that commit (a captured change; a release against the running one); otherwise from the commit the checks were pinned from.
        // It is also a change from the Task's base, so a reopened step's second attempt is selected by everything changed since the base, not only since the previous attempt.
        const from = tree.parent ?? checks.source.commit
        const asItIs = tree.commit === from && tree.commit === checks.source.commit
        const touched = asItIs ? [] : [...new Set([...await diffNames(tree.repository, from, tree.commit), ...await diffNames(tree.repository, checks.source.commit, tree.commit)])]
        // What a check sees as its base (SYSTEM_CHECK_BASE): the commit the checks were pinned from, unless that is the commit under check (a release,
        // pinned from itself), when it is the parent the tree names (the running release); else unit-affected and the impact check saw no change (2026-11-30).
        const checkBase = tree.commit === checks.source.commit && tree.parent ? tree.parent : checks.source.commit
        // A check that failed in an earlier verdict of this verify step in the Work runs again, whatever the diff selects.
        const failedBefore = new Set<string>()
        for (const id of request.earlier ?? []) {
          const read = artifacts.get(id)
          if (read.state !== 'stored' || read.envelope.kind !== CHECK_RUN_KIND.kind) continue
          const run = read.envelope.content as z.infer<typeof checkRunSchema>
          if (run.exitCode !== 0 || run.timedOut || run.leftovers?.length) failedBefore.add(run.name)
        }
        /** How many checks run at once (Item chk-par-2): the pinned `parallel`, else one after another. */
        const width = checks.parallel ?? 1
        /** One check on one commit's worktree: the change and the base run it the same way, so "fails" means the same on both. */
        const execCheck = async (check: Check, cwd: string, commit: string, home: string, alongside: boolean): Promise<{ run: z.infer<typeof checkRunSchema>; failed?: string; fields?: FailureFields }> => {
          const started = now()
          const key = isSetup(check) ? undefined : await reuse.keyOf(check, commit, checkBase)
          // `timeout` interrupts the whole group first, so a test runner says what it was running; the abort is the backstop.
          const backstop = AbortSignal.timeout((check.timeoutSeconds + BACKSTOP_SECONDS) * 1000)
          const env = { ...Object.fromEntries(Object.keys(process.env).map((k) => [k, undefined])), ...givenEnv, SYSTEM_CHECK_BASE: checkBase, SYSTEM_CHECK_NAME: check.name, LANG: process.env.LANG, PATH: path, HOME: home, CI: '1' }
          const argv = ['timeout', '-s', 'INT', '-k', String(KILL_AFTER_SECONDS), String(check.timeoutSeconds), '/bin/sh', '-c', check.run]
          const spawned = spawner.spawn({ argv: sandbox ? await confine(sandbox, argv, { scratch, cwd, env }) : argv, cwd, signal: backstop, graceMs: 5000, env })
          const outcome = await spawned.done
          const leftovers = stopLeftovers(home, alongside ? check.name : undefined, stopped)
          const output = `${spawned.stdout()}\n${spawned.stderr()}`
          const run = {
            name: check.name, run: check.run, commit, exitCode: outcome.exitCode, signal: outcome.signal,
            timedOut: backstop.aborted || outcome.exitCode === 124, durationMs: Math.max(0, Math.round(now() - started)),
            ...(key ? { key } : {}), stdoutTail: outputTail(spawned.stdout()), stderrTail: outputTail(spawned.stderr()), ...(leftovers.length ? { leftovers } : {}), ...(extra.length ? { checkEnv: extra } : {}),
            ...(node ? { nodeVersion: node.version, nodePath: node.path } : {}), ...(pnpmVersion ? { pnpmVersion } : {}),
          }
          let failure: string | undefined
          let fields: FailureFields | undefined
          if (run.timedOut) {
            failure = `${check.name} (timed out after ${check.timeoutSeconds} s)`
            fields = { kind: 'check', check: check.name, cause: 'timeout' }
          } else if (run.exitCode !== 0) {
            const line = failureLine(check.name, run.exitCode, run.signal, { stderr: spawned.stderr(), stdout: spawned.stdout() }, Object.values(givenEnv).filter((v): v is string => typeof v === 'string'))
            failure = line.reason
            fields = { kind: 'check', check: check.name }
          } else if (leftovers.length) {
            failure = `${check.name} (left running: ${leftovers.join(', ')})`
            fields = { kind: 'check', check: check.name, cause: 'leftovers' }
          }
          return { run, ...(failure ? { failed: failure, fields } : {}) }
        }
        /**
         * The checks of `list` on one commit's worktree, `width` at a time once the setup checks before each have finished (`inDependencyOrder`);
         * each `check-run@1` is stored, and returned, in list order, whatever order they finished in (one after another, each as soon as it ends).
         * A check that throws (a refused Sandbox) is rethrown once every check still running has ended, so none outlives its worktree.
         */
        const runChecks = async (list: Checks['checks'], cwd: string, commit: string, home = scratch, at = width): Promise<{ id: string; failed?: string; ms: number }[]> => {
          const alongside = at > 1 && list.length > 1
          const outcomes = inDependencyOrder(list, at, (check) => execCheck(check, cwd, commit, home, alongside))
          const results: { id: string; failed?: string; ms: number }[] = []
          for (const pending of outcomes) {
            const outcome = await pending
            if (outcome.status === 'rejected') {
              await Promise.all(outcomes)
              throw outcome.reason
            }
            const { run, failed, fields } = outcome.value
            // Only the change's runs name its failure; the base's re-run says whether the base fails it too.
            if (commit === tree.commit) { if (fields) fieldsByCheck.set(run.name, fields); else fieldsByCheck.delete(run.name) }
            const id = (await artifacts.put({ ...CHECK_RUN_KIND, content: run, inputs: [request.subject, request.criteria], classification: 'local-private', producer })).id
            results.push({ id, ...(failed ? { failed } : {}), ms: run.durationMs })
          }
          if (alongside) strays.push(...stopLeftovers(home, undefined, stopped))
          return results
        }
        const runCheck = async (check: Checks['checks'][number], cwd: string, commit: string): Promise<{ id: string; failed?: string; ms: number }> => (await runChecks([check], cwd, commit, scratch, 1))[0]!
        if (checks.name === SATISFIED_TESTS) {
          let listed: ReturnType<typeof parseTests>
          try {
            const named = request.inputs?.tests
            if (!named) throw new Error('no input `tests` naming them')
            listed = parseTests(Buffer.from(await artifacts.readBytes(named)).toString('utf8'))
            for (const { file } of listed) if (!statSync(join(worktree, file), { throwIfNoEntry: false })?.isFile()) throw new Error(`no test file ${file} at ${tree.commit}`)
          } catch (error) {
            return verdict('error', `cannot run the named tests: ${(error as Error).message}`, [])
          }
          // The pinned setup checks, then exactly the named tests; a test counts only when it ran (`# pass` of at least one) and nothing failed.
          const plan = [
            ...checks.checks.filter(isSetup),
            ...listed.map(({ file, name }, n) => {
              const pattern = `/(^| )${name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}$/`
              return { name: `${file} "${name}"`, timeoutSeconds: namedTestTimeoutSeconds, run: `out="$HOME/test-${n}.out"; node --test-reporter=tap --test-name-pattern=${quote(pattern)} ${quote(file)} > "$out" 2>&1; s=$?; cat "$out"; [ "$s" -eq 0 ] && grep -Eq '^# pass [1-9]' "$out" && ! grep -Eq '^# fail [1-9]' "$out"` }
            }),
          ]
          const failedChecks: string[] = []
          for (const check of plan) {
            const result = await runCheck(check, worktree, tree.commit)
            evidence.push(result.id)
            ran.push(check.name)
            if (result.failed) { failed.push(result.failed); failedChecks.push(check.name) }
            if (result.failed && isSetup(check)) break
          }
          return failed.length
            ? verdict('fail', `the named tests did not all pass on ${tree.commit}: ${failed.join('; ')}`, evidence, undefined, failedChecks[0])
            : verdict('pass', `the ${listed.length} named test(s) passed on ${tree.commit}: ${listed.map(({ file, name }) => `${file} "${name}"`).join(', ')}`, evidence)
        }
        // The event comes from the request (the merge queue names `merge_group`), else from the criteria (`repo-checks-release-v1`), else `pull_request`.
        const event = request.event ?? eventOfCriteria(checks.name)
        const picked = (check: Checks['checks'][number]): boolean => asItIs ? !check.on || check.on.includes(event) : selected(check, touched, event)
        // The setup checks (install, build) still run when a later check chosen needs them, whatever `on` and `paths` say of them.
        const needsSetup = checks.checks.some((check) => !isSetup(check) && (picked(check) || failedBefore.has(check.name)))
        const wanted = checks.checks.filter((check) => picked(check) || failedBefore.has(check.name) || (needsSetup && isSetup(check)))
        // Item chk-reuse-1: a check whose inputs are byte-identical to an earlier pass is not run again, on every event (Item inst-1); the setup checks are never reused (they make node_modules and dist for the later checks), and run only when a later check still runs.
        const reused = new Map<string, { run: string; verdict: string }>()
        for (const check of wanted) {
          if (isSetup(check)) continue
          const found = await reuse.find(check, tree.commit, checkBase)
          if (found) reused.set(check.name, found)
        }
        const stillNeedsSetup = wanted.some((check) => !isSetup(check) && !reused.has(check.name))
        const chosen = wanted.filter((check) => !reused.has(check.name) && (!isSetup(check) || stillNeedsSetup))
        for (const check of checks.checks) if (!wanted.includes(check) || (isSetup(check) && !chosen.includes(check))) skipped.push(check.name)
        const results = new Map((await runChecks(chosen, worktree, tree.commit)).map((result, i) => [chosen[i]!, result]))
        for (const check of wanted) {
          const earlierPass = reused.get(check.name)
          if (earlierPass) {
            evidence.push(earlierPass.run)
            ran.push(`${check.name} pass (reused ${earlierPass.verdict})`)
            continue
          }
          const result = results.get(check)
          if (!result) continue
          evidence.push(result.id)
          ran.push(`${check.name} ${(result.ms / 1000).toFixed(1)} s${!picked(check) ? ' (failed earlier)' : ''}`)
          if (result.failed) {
            failed.push(result.failed)
            failedNames.push(check.name)
          }
        }
        // A check the change fails is run again on the base (PROP-0007 / df-25): when the base fails it too, the change is not to blame.
        // The base runs with a HOME of its own, empty, so state the change's checks left in theirs (vf-1) cannot make the base fail.
        // The base is the commit the checks were pinned from, not `from`: a further attempt on a failed change has that change as its parent, and it fails the check too.
        const base = checks.source.commit
        /** Which of `names` fail on the base, running the chosen checks up to the last of them (the ones before are its prerequisites, such as install and build, and evidence too); undefined when the base cannot be checked out. */
        const failingOnBase = async (names: string[]): Promise<Set<string> | undefined> => {
          const baseTree = join(scratch, 'base')
          const baseHome = join(scratch, 'base-home')
          rmSync(baseHome, { recursive: true, force: true })
          mkdirSync(baseHome)
          try {
            await addWorktree(tree.repository, baseTree, base)
          } catch {
            return undefined
          }
          try {
            const last = Math.max(...names.map((name) => chosen.findIndex((c) => c.name === name)))
            const baseFailed = new Set<string>()
            const prefix = chosen.slice(0, last + 1)
            for (const [i, result] of (await runChecks(prefix, baseTree, base, baseHome)).entries()) {
              evidence.push(result.id)
              if (result.failed) baseFailed.add(prefix[i]!.name)
            }
            return baseFailed
          } finally {
            await removeWorktree(tree.repository, baseTree)
          }
        }
        /** The one re-run (sc-13): the named checks again on the change, in file order; each one's failure, undefined when it passes. */
        const rerunOnChange = async (names: string[]): Promise<Map<string, string | undefined>> => {
          const again = new Map<string, string | undefined>()
          const named = chosen.filter((c) => names.includes(c.name))
          for (const [i, result] of (await runChecks(named, worktree, tree.commit)).entries()) {
            evidence.push(result.id)
            again.set(named[i]!.name, result.failed)
          }
          return again
        }
        if (failedNames.length && !asItIs && base !== tree.commit) {
          const baseFailed = await failingOnBase(failedNames)
          if (baseFailed && !failedNames.every((name) => baseFailed.has(name))) {
            baseNote = ` (${failedNames.map((name) => baseFailed.has(name) ? `${name}: the base fails it too` : `${name}: the change broke it, the base passes`).join('; ')})`
          }
          if (baseFailed && failedNames.every((name) => baseFailed.has(name))) {
            // Inconclusive: run the failing checks once more, on the change and then on the base, before the verdict holds the Work (sc-13).
            const firstFailed = failed.join('; ')
            const again = await rerunOnChange(failedNames)
            const still = failedNames.filter((name) => again.get(name))
            failed.splice(0, failed.length, ...still.map((name) => again.get(name)!))
            if (!still.length) {
              flaky = verifierRerunReason(failedNames, firstFailed)
            } else {
              const baseAgain = await failingOnBase(still)
              if (!baseAgain || still.every((name) => baseAgain.has(name))) {
                return verdict('inconclusive', `${still.map((name) => `${name}: the base fails it too (base ${base})`).join('; ')}, also on a re-run once; failed on the change: ${firstFailed}; and again: ${failed.join('; ')}`, evidence, 'load', still[0])
              }
              return verdict('fail', `failed: ${failed.join('; ')} (the base passed on re-run once; the first run failed on both: ${firstFailed})`, evidence, undefined, still[0])
            }
          }
        }
      } finally {
        await removeWorktree(tree.repository, worktree)
        rmSync(scratch, { recursive: true, force: true })
      }
      if (checks.name === REPO_CHECKS_V2 && !ran.length) {
        return { ...verdict('inconclusive', `no check ran: every check in ${CHECKS_FILE} is limited by paths the change does not touch`, evidence), skipped }
      }
      if (strays.length) failed.push(`left running by checks run at once, no check named: ${strays.join(', ')}`)
      const which = `run: ${ran.join(', ')}${skipped.length ? `; skipped: ${skipped.join(', ')}` : ''}`
      return {
        ...(failed.length
          ? verdict('fail', `failed: ${failed.join('; ')}${baseNote}${skipped.length ? ` (skipped: ${skipped.join(', ')})` : ''}`, evidence, undefined, failedNames[0])
          : verdict('pass', `${flaky}all ${ran.length} check(s) run passed on ${tree.commit}; ${which}`, evidence)),
        skipped,
      }
  }
}
