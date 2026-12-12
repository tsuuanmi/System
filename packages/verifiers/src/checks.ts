/**
 * `code.required-checks`: run a repository's required check commands on a
 * fresh worktree of the exact commit under judgment.
 *
 * Criteria are pinned at admission from `.system/checks.yaml` **at the task's
 * base commit** (the format is `@system/work`'s `checks-file.ts`), so a Worker cannot weaken them by editing that file. Each
 * check runs `sh -c <run>` in the worktree with a minimal environment and its
 * own timeout; its exit, duration and output tails are one evidence Artifact.
 * The change is what differs from the task's base (and from the subject's parent); a check that failed in an earlier verdict of the same step in the Work runs again.
 * Verdict: `pass` when every check exits 0 and leaves no Xvfb or Chrome running (it is named and killed), `fail` when any does not (a
 * timeout is a failure), `inconclusive` when every failing check fails on the base commit too (run again by name, up to the
 * last failed check; not for a subject that is the base itself) and still does when the failing checks are run once more, on the change and then on the base
 * (sc-13: load, not the change, often fails a check; the re-run is one, never more, and the evidence holds all runs in order: change, base, change, base). If the change then passes, the
 * verdict follows it (`pass`); if the base now passes and the change still fails, the change's failure counts (`fail`); `error` when the checks could not be run at all.
 *
 * The parts: `check-plan.ts` (which checks run; the base and re-run decision), `check-reuse.ts` (reuse keys and the index of earlier passes),
 * `check-run.ts` (one check run), `satisfied-tests.ts` (the small mode `satisfied-tests-v1`). This file is the verifier that joins them.
 */
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Spawner } from '@system/attempt'
import { describeIssues, type Artifacts } from '@system/artifacts/contract'
import { addWorktree, git, readAt, removeWorktree, resolve } from '@system/git'
import {
  CHECKS_FILE,
  CLOCKS,
  REPO_CHECKS,
  REPO_CHECKS_RELEASE,
  REPO_CHECKS_V2,
  checksFileSchema,
  isSetup,
  parseChecksFile,
  withSetup,
  TASK_KIND,
  GIT_TREE_KIND,
  type CheckEvent,
  type VerifierPort,
} from '@system/work/contract'
import type { FailureFields, GitTreeContent, Task, VerifyResult } from '@system/work'
import { z } from 'zod'
import { checkout } from './checkout.ts'
import { SandboxRefused, envBinds, type SandboxGetter } from './confine.ts'
import { decide, planChecks, wantedChecks, type RunFacts } from './check-plan.ts'
import {
  runCheck,
  anyWithHome,
  stopLeftovers,
  inDependencyOrder,
  missingEnvPath,
  missingWritablePath,
  nodeOn,
  pnpmOn,
  scratchOf,
  type CheckRunDeps,
} from './check-run.ts'
import { checkEnvironment } from './environment.ts'
import { reuseIndex } from './check-reuse.ts'
import { mergeWithBase, type Merged } from './merge-with-base.ts'
import { SATISFIED_TESTS, satisfiedTests } from './satisfied-tests.ts'
import { nodeBin } from './reasons.ts'

/** `checks` with `setup` resolved on every check (the rule is work's `withSetup`). */
const resolveSetup = (checks: Checks): Checks => ({ ...checks, checks: withSetup(checks.checks) })
/**
 * The bound of one named test of `satisfied-tests-v1` when the verifier's config names none: generous, since a test that hangs is
 * caught by this bound alone; a repository whose tests run longer sets `namedTestTimeoutSeconds` in the verifiers row.
 */
export const DEFAULT_NAMED_TEST_TIMEOUT_SECONDS = CLOCKS.namedTestBackstopMs / 1000
const CRITERIA_NAMES = [REPO_CHECKS, REPO_CHECKS_V2, REPO_CHECKS_RELEASE, SATISFIED_TESTS] as const
/** The event a verify step's criteria name stands for when its request names none: `release` for the release criteria, otherwise `pull_request`. */
const eventOfCriteria = (name: string): CheckEvent => (name === REPO_CHECKS_RELEASE ? 'release' : 'pull_request')

export const CHECKS_KIND = { kind: 'checks', schemaVersion: 1 } as const
export const checksSchema = z
  .object({
    name: z.string(),
    source: z.object({ repository: z.string(), commit: z.string(), path: z.literal(CHECKS_FILE) }).strict(),
    checks: checksFileSchema.shape.checks,
    parallel: checksFileSchema.shape.parallel,
  })
  .strict()
export type Checks = z.infer<typeof checksSchema>
export type Check = Checks['checks'][number]

export const CHECK_RUN_KIND = { kind: 'check-run', schemaVersion: 1 } as const
export const checkRunSchema = z
  .object({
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
    /** Item sbxenv-3: read, never written, by this release (the release before reads `check-run@1` strictly, so a record that carries it breaks its reuse after a revert); the release after this one writes it. */
    checkWritable: z.array(z.string()).optional(),
    /** Item nodever-1: the Node and pnpm the check ran with, and the Node's path (absent in older records, and pnpm when it could not be run). */
    nodeVersion: z.string().optional(),
    nodePath: z.string().optional(),
    pnpmVersion: z.string().optional(),
    /** Item chk-reuse-1: the hash of this check's inputs (its definition, the files its `paths` select, the toolchain); a pass with a key can be reused by a later run with the same key. */
    key: z.string().optional(),
    durationMs: z.number().int().nonnegative(),
    stdoutTail: z.string(),
    stderrTail: z.string(),
  })
  .strict()
export type CheckRun = z.infer<typeof checkRunSchema>

/** The verifiers row's `checkEnv`: variables every check is given on top of its minimal environment (Item df-2). */
export const checkEnvSchema = z
  .record(z.string().regex(/^[A-Z_][A-Z0-9_]*$/), z.string())
  .refine((env) => !['HOME', 'PATH', 'CI'].some((k) => k in env), { message: 'HOME, PATH and CI cannot be set' })

/** Item sbxenv-1: the verifiers row's `checkWritable`: names of `checkEnv` whose path a check may write (the others are read-only in the Sandbox). */
export const checkWritableSchema = z.array(z.string())

export interface RequiredChecksDeps {
  artifacts: Artifacts
  spawner: Spawner
  now?: (() => number) | undefined
  /** Variables every check is given (`checkEnvSchema`). */
  checkEnv?: Record<string, string> | undefined
  /** Names of `checkEnv` writable in the Sandbox (`checkWritableSchema`). */
  checkWritable?: string[] | undefined
  /** How many runs go at once on the machine; the Host's check slots enforce it. */
  maxConcurrentChecks?: number | undefined
  sandbox?: SandboxGetter | undefined
  /** The bound of one test of `satisfied-tests-v1` (seconds). */
  namedTestTimeoutSeconds?: number | undefined
}

export function requiredChecks({
  artifacts,
  spawner,
  now = Date.now,
  checkEnv = {},
  checkWritable = [],
  maxConcurrentChecks,
  sandbox,
  namedTestTimeoutSeconds = DEFAULT_NAMED_TEST_TIMEOUT_SECONDS,
}: RequiredChecksDeps): VerifierPort {
  const given = checkEnvSchema.safeParse(checkEnv)
  if (!given.success) throw new Error(`checkEnv is invalid: ${describeIssues(given.error)}`)
  const givenEnv: Record<string, string> = given.data
  const extra = Object.keys(givenEnv)
  const notEnv = checkWritableSchema.parse(checkWritable).filter((n) => !extra.includes(n))
  if (notEnv.length) throw new Error(`checkWritable names a variable that is not in checkEnv: ${notEnv.join(', ')}`)
  const producer = { type: 'verifier' as const, ref: 'code.required-checks' }
  const diffNames = async (repository: string, from: string, to: string): Promise<string[]> =>
    from === to ? [] : (await git(repository, ['diff', '--name-only', '--no-renames', from, to])).split('\n').filter(Boolean)

  return {
    ref: 'code.required-checks',
    version: '1',
    capabilities: ['code.required-checks'],
    ...(maxConcurrentChecks === undefined ? {} : { maxConcurrentChecks }),
    // A check of a Host that died is gone when no process has its throwaway HOME any more.
    async gone(attemptId) {
      return !anyWithHome(scratchOf(attemptId))
    },
    // A task on its own (code-checks.yaml alone) has its base commit checked as it is.
    accepts: ['git-tree', 'task'],
    environment: () => checkEnvironment({ checkEnv: givenEnv, checkWritable, sandboxed: sandbox?.() !== undefined }),
    async criteria({ name, input }) {
      // A typo must not silently mean "every check passes".
      if (!(CRITERIA_NAMES as readonly string[]).includes(name))
        throw new Error(`unknown criteria ${name} for code.required-checks; known: ${CRITERIA_NAMES.join(', ')}`)
      if (!input) throw new Error('the Work has no input task naming a repository')
      return pinChecks(artifacts, input, { name, pick: 'checks' })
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
    /** Each check's runs in this verify, in the order they ran, as facts (i-38): in memory only, for `decide`. */
    const factsByCheck = new Map<string, RunFacts[]>()
    const verdict = (
      v: VerifyResult['verdict'],
      reason: string,
      evidence: string[],
      cause?: VerifyResult['cause'] | 'base-broken',
      failedCheck?: string,
    ): VerifyResult => ({
      ...(cause === 'base-broken' && failedCheck
        ? { failure: { kind: 'check' as const, check: failedCheck, cause } }
        : cause === 'load'
          ? { cause, failure: { kind: 'load' as const, ...(failedCheck ? { check: failedCheck } : {}) } }
          : failedCheck && (v === 'fail' || v === 'inconclusive')
            ? { failure: fieldsByCheck.get(failedCheck) ?? { kind: 'check' as const, check: failedCheck } }
            : {}),
      verdict: v,
      reason,
      subject: request.subject,
      criteria: request.criteria,
      evidence,
    })
    const treeId = artifacts.content<Task>(request.subject, TASK_KIND.kind)
      ? (artifacts.requireContent<Task>(request.subject, TASK_KIND.kind).base ?? '')
      : request.subject
    const subjectTree = artifacts.requireContent<GitTreeContent>(treeId, GIT_TREE_KIND.kind)
    const checks = resolveSetup(artifacts.requireContent<Checks>(request.criteria, CHECKS_KIND.kind))
    // ADR-0027 decision 1: a `merge` step checks the change merged with the base's current tip; the tree below is then the merge commit (parent: the tip).
    const toMerge = request.merge === true && checks.name !== SATISFIED_TESTS && treeId === request.subject
    const merged: Merged = toMerge ? await mergeWithBase(artifacts, subjectTree, request.base) : { kind: 'alone' }
    if (merged.kind === 'conflict') {
      const reason = `the change conflicts with ${merged.branch} at ${merged.tip.slice(0, 12)}: ${merged.files.join(', ')}`
      return { ...verdict('fail', reason, []), failure: { kind: 'conflict' }, base: merged.base }
    }
    const tree = merged.kind === 'merged' ? merged.tree : subjectTree
    // Item nodever-1: a configured *_HOME or *_DIR that is not there fails now, not later inside a check.
    const missing = missingEnvPath(givenEnv)
    if (missing) return verdict('error', `checkEnv names a path that does not exist: ${missing} (fix the verifiers row's checkEnv)`, [])
    const unwritable = sandbox ? missingWritablePath(givenEnv, checkWritable) : undefined
    if (unwritable)
      return verdict('error', `checkWritable names a path that is not an absolute path that exists: ${unwritable} (fix the verifiers row's checkEnv)`, [])
    const bound = sandbox ? envBinds(givenEnv, checkWritable) : undefined
    if (bound && 'refused' in bound)
      return verdict(
        'error',
        `checkEnv names a path the Sandbox cannot bind (hidden, or inside a writable path): ${bound.refused} (fix the verifiers row's checkEnv)`,
        [],
      )
    const scratch = scratchOf(request.attemptId)
    const out = await checkout(tree.repository, tree.commit, scratch)
    if ('error' in out) return verdict('error', out.error, [])
    const worktree = out.worktree
    const evidence: string[] = merged.kind === 'merged' ? [merged.id] : []
    const failed: string[] = []
    /** The checks that failed on the change, in file order: the verdict's failure fields are the first one's. */
    const failedNames: string[] = []
    const ran: string[] = []
    const skipped: string[] = []
    /** Leftovers no check could be named for (a process of a check run alongside others that dropped `SYSTEM_CHECK_NAME`): they fail the verdict. */
    const strays: string[] = []
    const stopped = new Set<number>()
    let flaky: { checks: string[]; note: string } | undefined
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
      // What a check sees as its base (SYSTEM_CHECK_BASE): the commit the checks were pinned from, unless that is the commit under check (a release,
      // pinned from itself), when it is the parent the tree names (the running release); else unit-affected and the impact check saw no change (2026-11-30).
      const checkBase = merged.kind === 'merged' ? merged.tip : tree.commit === checks.source.commit && tree.parent ? tree.parent : checks.source.commit
      const reuse = reuseIndex(artifacts, tree.repository, { checks, extraNames: extra, nodeVersion: node?.version ?? '', writable: checkWritable })
      const runDeps: CheckRunDeps = {
        spawner,
        now,
        sandbox,
        givenEnv: bound ? bound.env : givenEnv,
        extra,
        binds: bound?.binds,
        checkBase,
        path,
        scratch,
        node,
        pnpmVersion: pnpmOn(path, scratch),
        stopped,
        keyOf: (check, commit) => reuse.keyOf(check, commit, checkBase),
      }
      /** How many checks run at once (Item chk-par-2): the pinned `parallel`, else one after another. */
      const width = checks.parallel ?? 1
      /**
       * The checks of `list` on one commit's worktree, `width` at a time once the setup checks before each have finished (`inDependencyOrder`);
       * each `check-run@1` is stored, and returned, in list order, whatever order they finished in (one after another, each as soon as it ends).
       * A check that throws (a refused Sandbox) is rethrown once every check still running has ended, so none outlives its worktree.
       */
      const runChecks = async (
        list: Checks['checks'],
        cwd: string,
        commit: string,
        home = scratch,
        at = width,
      ): Promise<{ id: string; failed?: string; ms: number }[]> => {
        const alongside = at > 1 && list.length > 1
        const outcomes = inDependencyOrder(list, at, (check) => runCheck(runDeps, check, cwd, commit, home, alongside))
        const results: { id: string; failed?: string; ms: number }[] = []
        for (const pending of outcomes) {
          const outcome = await pending
          if (outcome.status === 'rejected') {
            await Promise.all(outcomes)
            throw outcome.reason
          }
          const { run, facts, failed, fields } = outcome.value
          factsByCheck.set(run.name, [...(factsByCheck.get(run.name) ?? []), facts])
          // Only the change's runs name its failure; the base's re-run says whether the base fails it too.
          if (commit === tree.commit) {
            if (fields) fieldsByCheck.set(run.name, fields)
            else fieldsByCheck.delete(run.name)
          }
          const id = (
            await artifacts.put({ ...CHECK_RUN_KIND, content: run, inputs: [request.subject, request.criteria], classification: 'local-private', producer })
          ).id
          results.push({ id, ...(failed ? { failed } : {}), ms: run.durationMs })
        }
        if (alongside) strays.push(...stopLeftovers(home, undefined, stopped))
        return results
      }
      if (checks.name === SATISFIED_TESTS) {
        return await satisfiedTests({
          artifacts,
          tests: request.inputs?.tests,
          checks,
          worktree,
          commit: tree.commit,
          timeoutSeconds: namedTestTimeoutSeconds,
          verdict,
          runOne: async (check) => (await runChecks([check], worktree, tree.commit, scratch, 1))[0]!,
        })
      }
      // What the change touches against the base its checks were pinned from (PROP-0007 decision 5); a commit checked as it is runs them all.
      // A tree that names its parent is a change from that commit (a captured change; a release against the running one); otherwise from the commit the checks were pinned from.
      // It is also a change from the Task's base, so a reopened step's second attempt is selected by everything changed since the base, not only since the previous attempt.
      const from = tree.parent ?? checks.source.commit
      const asItIs = tree.commit === from && tree.commit === checks.source.commit
      const touched = asItIs
        ? []
        : [
            ...new Set([
              ...(await diffNames(tree.repository, from, tree.commit)),
              ...(merged.kind === 'merged' ? [] : await diffNames(tree.repository, checks.source.commit, tree.commit)),
            ]),
          ]
      // Item chkparse-1: a change to the checks file must leave one the Host can read, or no later Work is admitted from it. The criteria stay the base's.
      if (touched.includes(CHECKS_FILE)) {
        const text = await readAt(tree.repository, tree.commit, CHECKS_FILE)
        let problem: string | undefined
        if (text === undefined) problem = 'the file is deleted'
        else {
          try {
            const parsed = parseChecksFile(text)
            if ('problem' in parsed) problem = parsed.problem
          } catch (error) {
            problem = (error as Error).message
          }
        }
        if (problem !== undefined) return verdict('fail', `${CHECKS_FILE} at ${tree.commit.slice(0, 12)} cannot be read: ${problem}; no check ran`, [])
      }
      // A check that failed in an earlier verdict of this verify step in the Work runs again, whatever the diff selects.
      const failedBefore = new Set<string>()
      for (const id of request.earlier ?? []) {
        const run = artifacts.content<CheckRun>(id, CHECK_RUN_KIND.kind)
        if (!run) continue
        if (run.exitCode !== 0 || run.timedOut || run.leftovers?.length) failedBefore.add(run.name)
      }
      // The event comes from the request (the merge queue names `merge_group`), else from the criteria (`repo-checks-release-v1`), else `pull_request`.
      const event = request.event ?? eventOfCriteria(checks.name)
      // A change to be merged (merged with the tip, or already containing it) is checked on the `merge_group` tier as well as the step's own (ADR-0027 decision 1, i-11; `lint`, `format` and `smoke` stay selected by the step's event).
      const selection = { checks: checks.checks, event, ...(toMerge ? { alsoOn: 'merge_group' as const } : {}), touched, asItIs, failedBefore }
      // Item chk-reuse-1: a check whose inputs are byte-identical to an earlier pass is not run again, on every event (Item inst-1).
      const reused = new Map<string, { run: string; verdict: string }>()
      for (const check of wantedChecks(selection)) {
        if (isSetup(check)) continue
        const found = await reuse.find(await reuse.keyOf(check, tree.commit, checkBase), check.name)
        if (found) reused.set(check.name, found)
      }
      const plan = planChecks({ ...selection, reusedNames: new Map([...reused].map(([name, { verdict }]) => [name, verdict])) })
      skipped.push(...plan.skipped)
      const results = new Map((await runChecks(plan.chosen, worktree, tree.commit)).map((result, i) => [plan.chosen[i]!, result]))
      for (const check of plan.wanted) {
        const earlierPass = reused.get(check.name)
        if (earlierPass) {
          evidence.push(earlierPass.run)
          ran.push(plan.ranLabels.get(check.name)!(0))
          continue
        }
        const result = results.get(check)
        if (!result) continue
        evidence.push(result.id)
        ran.push(plan.ranLabels.get(check.name)!(result.ms))
        if (result.failed) {
          failed.push(result.failed)
          failedNames.push(check.name)
        }
      }
      // The base is the tip the merge was built on when checking a merge (basetip-1), else the commit the checks were pinned from,
      // not `from`: a further attempt on a failed change has that change as its parent, and it fails the check too.
      const base = merged.kind === 'merged' ? merged.tip : checks.source.commit
      /**
       * Which of `names` fail on the base, running the chosen checks up to the last of them (the ones before are its prerequisites, such as install and build, and evidence too); undefined when the base cannot be checked out.
       * The base runs with a HOME of its own, empty, so state the change's checks left in theirs (vf-1) cannot make the base fail.
       */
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
          const last = Math.max(...names.map((name) => plan.chosen.findIndex((c) => c.name === name)))
          const baseFailed = new Set<string>()
          const prefix = plan.chosen.slice(0, last + 1)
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
        const named = plan.chosen.filter((c) => names.includes(c.name))
        for (const [i, result] of (await runChecks(named, worktree, tree.commit)).entries()) {
          evidence.push(result.id)
          again.set(named[i]!.name, result.failed)
        }
        return again
      }
      if (failedNames.length && !asItIs && base !== tree.commit) {
        const decision = await decide({
          failedOnChange: failedNames.map((name, i) => ({ name, failure: failed[i]! })),
          base,
          runBase: failingOnBase,
          rerunChange: rerunOnChange,
          factsOf: (name) => factsByCheck.get(name) ?? [],
        })
        if (decision.kind === 'settled') return verdict(decision.verdict, decision.reason, evidence, decision.cause, decision.check)
        failed.splice(0, failed.length, ...decision.failed)
        baseNote = decision.baseNote
        flaky = decision.flaky
      }
    } finally {
      await out.done()
    }
    if (checks.name === REPO_CHECKS_V2 && !ran.length) {
      return { ...verdict('inconclusive', `no check ran: every check in ${CHECKS_FILE} is limited by paths the change does not touch`, evidence), skipped }
    }
    if (strays.length) failed.push(`left running by checks run at once, no check named: ${strays.join(', ')}`)
    const mergeNote = merged.kind === 'merged' ? `the merge of ${subjectTree.commit} with ${merged.branch} at ${merged.tip}: ` : ''
    const which = `run: ${ran.join(', ')}${skipped.length ? `; skipped: ${skipped.join(', ')}` : ''}`
    return {
      ...(failed.length
        ? {
            ...verdict(
              'fail',
              `failed: ${failed.join('; ')}${baseNote}${skipped.length ? ` (skipped: ${skipped.join(', ')})` : ''}`,
              evidence,
              undefined,
              failedNames[0],
            ),
            // reopentip-1: a failing merge reopens the Worker step on the tip it was checked on.
            ...(merged.kind === 'merged' ? { base: merged.base } : {}),
          }
        : {
            ...verdict('pass', `${flaky?.note ?? ''}${mergeNote}all ${ran.length} check(s) run passed on ${tree.commit}; ${which}`, evidence),
            ...(flaky ? { flaky: { checks: flaky.checks } } : {}),
          }),
      skipped,
    }
  }
}

/**
 * Pin the criteria of a check list: `.system/checks.yaml` at the base of `input` (a Task, or a change's tree: a change that already exists has no Task and is checked
 * against its parent commit), never from the change itself, parsed and stored as `checks@1`. `pick` names the list: `checks`, or `afterInstall` (refused when the file has none).
 */
export async function pinChecks(artifacts: Artifacts, input: string, { name, pick }: { name: string; pick: 'checks' | 'afterInstall' }): Promise<string> {
  const producer = { type: 'verifier' as const, ref: pick === 'checks' ? 'code.required-checks' : 'release.install-check' }
  const read = artifacts.get(input)
  if (read.state !== 'stored') throw new Error(`${input} is not a stored Artifact`)
  let baseId: string
  let base: GitTreeContent
  if (read.envelope.kind === GIT_TREE_KIND.kind) {
    const change = artifacts.requireContent<GitTreeContent>(input, GIT_TREE_KIND.kind)
    if (!change.parent) throw new Error('the change has no parent commit to pin the checks from (system task new --repo)')
    const tree = await resolve(change.repository, change.parent, 'tree')
    if (!tree) throw new Error(`the parent commit ${change.parent} of ${input} is not in ${change.repository}`)
    base = { repository: change.repository, commit: change.parent, tree, parent: change.parent }
    baseId = (
      await artifacts.put({ ...GIT_TREE_KIND, content: base, subject: { type: 'git-commit', ref: change.parent }, classification: 'local-private', producer })
    ).id
  } else {
    if (read.envelope.kind !== TASK_KIND.kind)
      throw new Error('the checks are pinned from a task with a base commit (system task new --repo), not from the change itself')
    const task = artifacts.requireContent<Task>(input, TASK_KIND.kind)
    if (!task.base) throw new Error('the input task has no base commit (system task new --repo)')
    baseId = task.base
    base = artifacts.requireContent<GitTreeContent>(task.base, GIT_TREE_KIND.kind)
  }
  const text = await readAt(base.repository, base.commit, CHECKS_FILE)
  if (text === undefined) throw new Error(`no ${CHECKS_FILE} at commit ${base.commit} of ${base.repository}`)
  const parsed = parseChecksFile(text)
  if ('problem' in parsed) throw new Error(`${CHECKS_FILE} at ${base.commit} is invalid: ${parsed.problem}`)
  if (pick === 'afterInstall' && !parsed.afterInstall) throw new Error(`no afterInstall checks in ${CHECKS_FILE} at ${base.commit}`)
  const source = { repository: base.repository, commit: base.commit, path: CHECKS_FILE as typeof CHECKS_FILE }
  const content: Checks =
    pick === 'checks'
      ? { name, source, checks: parsed.checks, ...(parsed.parallel ? { parallel: parsed.parallel } : {}) }
      : { name, source, checks: parsed.afterInstall! }
  return (await artifacts.put({ ...CHECKS_KIND, content, inputs: [baseId], classification: 'operator-shared', producer })).id
}
