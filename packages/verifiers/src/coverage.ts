/**
 * Read-only proof coverage projection; never a VerifierPort and never a gate.
 * An existing `pass` proves only the check it actually performed. A quotation
 * found at a URL is NOT an oracle that a scientific claim follows from it.
 * Required evidence is checked through the authoritative Artifact store.
 */
import type { Artifacts } from '@system/artifacts/contract'

export type CoverageOracle = 'check-execution' | 'quote-existence' | 'claim-support' | 'reproduction' | 'human-confirmation'
export type CoverageState = 'evidenced' | 'unproved' | 'refuted' | 'stale' | 'no-oracle'
export type CoverageOutcome = 'pass' | 'fail' | 'inconclusive' | 'error'

export interface CoverageObligation {
  id: string
  subject: string
  criteria: string
  requiredOracle: CoverageOracle
  /** Explicit lack of a defined check. Omission means unknown, not `no-oracle`. */
  oracleAvailable?: boolean
}
export interface CoverageObservation {
  obligationId: string
  subject: string
  criteria: string
  oracle: CoverageOracle
  outcome: CoverageOutcome
  /** The actual verifier or independently responsible reviewer, not a Worker self-rating. */
  assessor: string
  evidence: readonly string[]
}
export interface CoverageItem {
  id: string
  state: CoverageState
  reason: string
  evidence: string[]
}
export interface CoverageReport {
  /** A projection about obligations, not an accepted Work/Verdict. */
  kind: 'proof-coverage@1'
  items: CoverageItem[]
  counts: Record<CoverageState, number>
  complete: boolean
}
export interface EvidenceVerifier {
  verify(id: string): Promise<{ problem: string } | { bytes: number; blob: boolean }>
}

const ID = /^sha256:[0-9a-f]{64}$/
const STATES: readonly CoverageState[] = ['evidenced', 'unproved', 'refuted', 'stale', 'no-oracle']
const ORACLES: readonly CoverageOracle[] = ['check-execution', 'quote-existence', 'claim-support', 'reproduction', 'human-confirmation']
const OUTCOMES: readonly CoverageOutcome[] = ['pass', 'fail', 'inconclusive', 'error']

function validId(name: string, id: string): void {
  if (!ID.test(id)) throw new TypeError(`${name} must be a full Artifact ID`)
}
function validate(obligations: readonly CoverageObligation[], observations: readonly CoverageObservation[]): void {
  const ids = new Set<string>()
  for (const o of obligations) {
    if (!o.id.trim() || ids.has(o.id)) throw new TypeError('coverage obligation IDs must be nonempty and unique')
    ids.add(o.id)
    validId('subject', o.subject)
    validId('criteria', o.criteria)
    if (!ORACLES.includes(o.requiredOracle)) throw new TypeError(`unknown coverage oracle ${o.requiredOracle}`)
  }
  for (const o of observations) {
    if (!ids.has(o.obligationId)) throw new TypeError(`observation names unknown obligation ${o.obligationId}`)
    validId('subject', o.subject)
    validId('criteria', o.criteria)
    if (!ORACLES.includes(o.oracle) || !OUTCOMES.includes(o.outcome)) throw new TypeError('unknown observation oracle or outcome')
    if (!o.assessor.trim()) throw new TypeError('observation must name its independent assessor')
    for (const id of o.evidence) validId('evidence', id)
  }
}

/**
 * Evaluate explicit, independently supplied observations. The projection does
 * not infer semantic correctness, cannot turn a citation check into claim
 * support, and never overrides the Work Controller's authoritative Verdict.
 */
export async function assessCoverage(
  store: EvidenceVerifier,
  obligations: readonly CoverageObligation[],
  observations: readonly CoverageObservation[],
): Promise<CoverageReport> {
  validate(obligations, observations)
  const verification = new Map<string, boolean>()
  const exists = async (id: string): Promise<boolean> => {
    if (verification.has(id)) return verification.get(id)!
    let valid = false
    try {
      valid = !('problem' in (await store.verify(id)))
    } catch {
      // Missing, unreadable or corrupt evidence cannot support the claim.
    }
    verification.set(id, valid)
    return valid
  }

  const items: CoverageItem[] = []
  for (const obligation of obligations) {
    const subjectAndCriteriaStored = (await Promise.all([exists(obligation.subject), exists(obligation.criteria)])).every(Boolean)
    const all = observations.filter((o) => o.obligationId === obligation.id)
    const current = all.filter((o) => o.subject === obligation.subject && o.criteria === obligation.criteria)
    const matches = current.filter((o) => o.oracle === obligation.requiredOracle)
    const sound: CoverageObservation[] = []
    let missingEvidence = false
    for (const observation of matches) {
      if (!observation.evidence.length || !(await Promise.all(observation.evidence.map(exists))).every(Boolean)) {
        missingEvidence = true
        continue
      }
      sound.push(observation)
    }
    const failed = sound.filter((o) => o.outcome === 'fail')
    const passed = sound.filter((o) => o.outcome === 'pass')
    const evidence = [...new Set([...failed, ...passed].flatMap((o) => o.evidence))].sort()
    let state: CoverageState = 'unproved'
    let reason = 'No sufficient matching observation with intact evidence'
    if (!subjectAndCriteriaStored) {
      reason = 'The exact subject or pinned criteria Artifact is missing or failed integrity validation'
    } else if (failed.length) {
      state = 'refuted'
      reason = 'A matching independent oracle reported failure; a separate pass does not erase it'
    } else if (passed.length) {
      state = 'evidenced'
      reason = 'A matching independent oracle passed with intact stored evidence'
    } else if (missingEvidence) {
      reason = 'Evidence is absent, unreadable or failed integrity validation'
    } else if (all.length && !current.length) {
      state = 'stale'
      reason = 'Observations are bound to a different subject or pinned criteria'
    } else if (obligation.oracleAvailable === false) {
      state = 'no-oracle'
      reason = 'No independent oracle is defined for this obligation'
    } else if (current.length && !matches.length) {
      reason = `Existing observations do not perform required oracle ${obligation.requiredOracle}`
    } else if (matches.some((o) => o.outcome === 'inconclusive' || o.outcome === 'error')) {
      reason = 'The matching oracle has not produced a conclusive result'
    }
    items.push({ id: obligation.id, state, reason, evidence: state === 'evidenced' || state === 'refuted' ? evidence : [] })
  }

  const counts = Object.fromEntries(STATES.map((s) => [s, items.filter((item) => item.state === s).length])) as Record<CoverageState, number>
  return { kind: 'proof-coverage@1', items, counts, complete: items.length > 0 && counts.evidenced === items.length }
}
/** The Artifact service already implements the only permitted evidence store. */
export type CoverageArtifactStore = Pick<Artifacts, 'verify'>
