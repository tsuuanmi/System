/**
 * Verification: judge a subject under pinned criteria, once, for the Work
 * controller and the merge queue's re-check (ADR-0003: a verdict binds to the
 * exact Artifact ID, criteria and verifier version). Also the one definition of
 * when a verdict is flaky.
 */
import { matchesGlob } from 'node:path'
import type { Artifacts } from '@system/artifacts/contract'
import { VERDICT_KIND, type Verdict } from './kinds.ts'
import type { WorkEvent } from './record.ts'
import type { VerifierPort, VerifyRequest, VerifyResult } from './registry.ts'

/**
 * A check declares `setup: true` (it makes what later checks use, such as node_modules and dist): it runs first and once, and is never reused.
 * Compatibility for a repository whose `.system/checks.yaml` declares no `setup:` yet (System declares it since wave 3): REMOVE once DNA's
 * checks.yaml declares `setup:` and `reads:` (DNA Item scripts-1):
 * a file where no check has a `setup` key reads the checks named `install` and `build` as setup, as every release before did.
 */
const LEGACY_SETUP_NAMES = ['install', 'build']
/** Whether `check` is a setup check: its `setup` once `withSetup` resolved it, else the legacy names (a list that was not resolved). */
export const isSetup = (check: { name: string; setup?: boolean | undefined }): boolean => check.setup ?? LEGACY_SETUP_NAMES.includes(check.name)
/** `checks` with `setup` resolved on every check: the declared value when any check of the file declares one, else the legacy names. */
export const withSetup = <C extends { name: string; setup?: boolean | undefined }>(checks: readonly C[]): (C & { setup: boolean })[] => {
  const declared = checks.some((check) => check.setup !== undefined)
  return checks.map((check) => ({ ...check, setup: declared ? check.setup === true : LEGACY_SETUP_NAMES.includes(check.name) }))
}

/** A verdict counts only for the exact subject and criteria asked about, with stored evidence; anything else is `error`. */
export function bindVerdict(
  result: VerifyResult,
  subject: string,
  criteria: string,
  exists: (id: string) => boolean,
): Pick<VerifyResult, 'verdict' | 'reason' | 'evidence' | 'failure' | 'flaky'> {
  const evidence = [...new Set(result.evidence ?? [])]
  const problems: string[] = []
  if (result.subject !== subject) problems.push(`it judged ${result.subject}, not the subject ${subject}`)
  if (result.criteria !== criteria) problems.push(`it used criteria ${result.criteria}, not the pinned ${criteria}`)
  const missing = evidence.filter((id) => !exists(id))
  if (missing.length) problems.push(`its evidence ${missing.join(', ')} is not stored`)
  if (result.verdict === 'pass' && !evidence.length) problems.push('a pass needs evidence')
  if (problems.length)
    return {
      verdict: 'error',
      reason: `verdict refused: ${problems.join('; ')} (verifier said ${result.verdict}: ${result.reason})`,
      evidence: evidence.filter(exists),
    }
  return {
    verdict: result.verdict,
    reason: result.reason,
    evidence,
    ...(result.failure ? { failure: result.failure } : {}),
    ...(result.flaky ? { flaky: result.flaky } : {}),
  }
}

/** What Verification reads and writes of the Artifact store. */
export interface VerificationStore {
  kindOf(id: string): string | undefined
  exists(id: string): boolean
  putVerdict(verdict: Verdict): Promise<string>
}

/** The verifier and version pinned for a check at admission. */
export interface VerifierPin {
  ref: string
  version: string
}

/** Why a verifier did not judge: its pin changed, it does not accept the subject's kind, or it threw. */
interface Refusal {
  kind: 'pin' | 'accepts' | 'threw'
  /** `hold` only for a pin mismatch under `onPinMismatch: 'hold'`; else `error`. */
  verdict: 'error' | 'hold'
  reason: string
}

export interface AskInput {
  verifier: VerifierPort
  /** The pin from admission; absent when the Work pinned none. */
  pin?: VerifierPin
  /** Deliberate (PLAN DP decision: a merge awaits an Approval): the controller refuses a changed pin with `error`, the merge check `hold`s. */
  onPinMismatch: 'error' | 'hold'
  request: VerifyRequest
  /** Wraps the `verify` call only (the merge check takes a check slot there); the controller's checks step took its slot before. */
  around?: <T>(run: () => Promise<T>) => Promise<T>
}

/** Check the pin and `accepts` against the subject's kind, then ask the verifier; a throw is a refusal with an `error` verdict. */
export async function askVerifier(
  store: Pick<VerificationStore, 'kindOf'>,
  { verifier, pin, onPinMismatch, request, around }: AskInput,
): Promise<{ refusal: Refusal } | { result: VerifyResult }> {
  if (pin && (pin.ref !== verifier.ref || pin.version !== verifier.version)) {
    return {
      refusal: {
        kind: 'pin',
        verdict: onPinMismatch,
        reason: `pinned ${pin.ref}@${pin.version} at admission; ${verifier.ref}@${verifier.version} is enabled now`,
      },
    }
  }
  const kind = store.kindOf(request.subject)
  if (!kind || !verifier.accepts.includes(kind))
    return {
      refusal: { kind: 'accepts', verdict: 'error', reason: `${verifier.ref} judges ${verifier.accepts.join(', ')}, not ${kind ?? 'a missing Artifact'}` },
    }
  try {
    return { result: await (around ? around(() => verifier.verify(request)) : verifier.verify(request)) }
  } catch (error) {
    return { refusal: { kind: 'threw', verdict: 'error', reason: `the verifier threw: ${(error as Error).message}` } }
  }
}

/** A refusal as the verdict the controller records for it. */
export const refusedResult = (refusal: Refusal, subject: string, criteria: string): VerifyResult => ({
  verdict: 'error',
  reason: refusal.reason,
  subject,
  criteria,
  evidence: [],
})

/** A check that failed, and the second run of it on the same change (`retry.rerunUnchanged`). */
interface FirstRun {
  verdictId: string
  evidence?: string[]
}

/** Bind a verdict to its subject, criteria and evidence, settle it against an earlier failed run, and store it. */
export async function settleVerdict(
  store: VerificationStore,
  input: { verifier: VerifierPin; capability: string; subject: string; criteria: string; result: VerifyResult; first?: FirstRun },
): Promise<{ verdictId: string; bound: Pick<VerifyResult, 'verdict' | 'reason' | 'evidence' | 'failure' | 'flaky'> }> {
  const { verifier, capability, subject, criteria, result, first } = input
  const bound = rerunVerdict(
    bindVerdict(result, subject, criteria, (id) => store.exists(id)),
    first,
  )
  const verdictId = await store.putVerdict({
    subject,
    criteria,
    capability,
    verifier: { ref: verifier.ref, version: verifier.version },
    verdict: bound.verdict,
    reason: bound.reason,
    evidence: bound.evidence ?? [],
    ...(bound.failure ? { failure: bound.failure } : {}),
    ...(bound.flaky ? { flaky: bound.flaky } : {}),
  })
  return { verdictId, bound }
}

// ---- Flaky: the one definition ----

/** The second run of a check on the same change: a pass is flaky (the `flaky` field says it; the reason's words are for people, nothing reads them), a second fail is held for the operator as inconclusive. */
export function rerunVerdict<B extends Pick<VerifyResult, 'verdict' | 'reason' | 'evidence' | 'failure' | 'flaky'>>(
  bound: B,
  first?: FirstRun,
): B | Pick<VerifyResult, 'verdict' | 'reason' | 'evidence' | 'failure' | 'flaky'> {
  if (first && bound.verdict === 'pass')
    return { ...bound, flaky: { firstRun: first.verdictId }, reason: `failed (${first.verdictId}) then passed on the same change (flaky); ${bound.reason}` }
  if (first && bound.verdict === 'fail')
    return {
      verdict: 'inconclusive',
      reason: `failed twice on the same change, held for an operator decision (verifier said fail: ${bound.reason}); first run ${first.verdictId}`,
      ...(bound.failure ? { failure: bound.failure } : {}),
      evidence: [...(first.evidence ?? []), ...(bound.evidence ?? [])],
    }
  return bound
}

/** The failed run of a step that its latest run re-runs on the same change (an `observed` event after it names it in `unchangedAfter`). */
export function firstRunOf(events: readonly WorkEvent[], stepId: string): FirstRun | undefined {
  const last = events.findLast((e) => e.type === 'verified' && e.stepId === stepId)
  if (last?.type !== 'verified' || last.verdict !== 'fail' || !last.verdictId) return undefined
  const { seq, verdictId } = last
  return events.some((e) => e.type === 'observed' && e.seq > seq && e.unchangedAfter === verdictId) ? { verdictId, evidence: last.evidence } : undefined
}

const VERIFIER_RERUN_MARK = 'then passed on the change (flaky)'

/** The verifier's own re-run (sc-13): the human note in the reason of a pass that failed first on the change and passed on a re-run; the fact is the result's `flaky` field. */
export const verifierRerunReason = (names: string[], firstFailed: string): string =>
  `re-run once: ${names.join(', ')} failed, ${VERIFIER_RERUN_MARK}; first run: ${firstFailed}; `

/** Store a `verdict@1` Artifact bound to its subject, criteria and evidence; returns its ID. */
export async function putVerdict(artifacts: Artifacts, verdict: Verdict): Promise<string> {
  return (
    await artifacts.put({
      ...VERDICT_KIND,
      content: verdict,
      inputs: [verdict.subject, verdict.criteria, ...verdict.evidence],
      subject: { type: 'artifact', ref: verdict.subject },
      classification: 'operator-shared',
      producer: { type: 'verifier', ref: verdict.verifier.ref },
    })
  ).id
}

/** Whether `paths` (read in order, `!` excludes, the last pattern matching `file` decides, as GitHub Actions) include `file`. */
const pathIncluded = (paths: readonly string[], file: string): boolean =>
  paths.reduce((in_, glob) => (glob.startsWith('!') ? (matchesGlob(file, glob.slice(1)) ? false : in_) : matchesGlob(file, glob) ? true : in_), false)

/** The events a check can run on (`on:` of a check). */
export type CheckEvent = 'pull_request' | 'merge_group' | 'release'

/**
 * Whether a check runs for `event` on a change touching `touched` (paths relative to the repository): always without `on` and `paths`.
 * `on` names the events the check runs on; both must select it. The verifier selects its checks by this, and the merge queue weighs a re-check by it.
 */
export const checkSelected = (
  check: { paths?: readonly string[]; on?: readonly CheckEvent[] },
  touched: readonly string[],
  event: CheckEvent = 'pull_request',
): boolean => {
  if (check.on && !check.on.includes(event)) return false
  const paths = check.paths
  if (!paths) return true
  return touched.some((file) => pathIncluded(paths, file))
}

/**
 * ckt-6: the names of the `merge_group` checks that select a file the Work changed when no check selects both that and a file the target
 * changed since the Work's base (the re-check would judge nothing the two share); `undefined` when one does, so the re-check runs.
 * ckt-11: a check before the first setup check (`setup: true`) (docs, statusmd, secrets: it needs neither) is left out of the overlap, so a merge
 * that is disjoint runs no check at all, those included; one without `paths` would otherwise make every merge overlap.
 */
export function disjointChecks(
  checks: readonly { name: string; setup?: boolean; paths?: readonly string[]; on?: readonly CheckEvent[] }[],
  work: readonly string[],
  target: readonly string[],
): string[] | undefined {
  const needsInstall = withSetup(checks).findIndex((check) => check.setup)
  const overlapping = needsInstall < 0 ? checks : checks.slice(needsInstall)
  if (overlapping.some((check) => checkSelected(check, work, 'merge_group') && checkSelected(check, target, 'merge_group'))) return undefined
  return checks.filter((check) => checkSelected(check, work, 'merge_group')).map((check) => check.name)
}
