/**
 * The five measures of effect over a range of Works (Item fl-11, PLAN section 2), computed from the Host's records,
 * never by hand; records are only read. A measure with nothing to divide by, or an input nobody gave, is `unknown`,
 * never zero. Admission decides the range: `since` inclusive, `until` exclusive.
 */
import { costCoverage, usageTotals, type CostCoverage, type UsageReport } from './usage.ts'
import type { WorkRecord } from './record.ts'
import { laterPasses } from './later-pass.ts'
import { assistingActs, summarize, type Failure } from './summary.ts'
import { mergeCommitOf, wasMerged } from './status.ts'
import type { DefectWithdrawal, EscapedDefect } from './operator-records.ts'
import type { CoreLines } from './core-lines.ts'

/**
 * The class of a failure for the Recurring Failure Rate (GLOSSARY: Recurring failure), from the failure's fields and never from
 * test names or reason text: a failure of the change is its check and first failing test (`failure.check`, `failure.test`, written
 * by the Verifier, see failure.ts); an Outside failure is its cause, except a flaky check failure, which keeps its check and test
 * too (`flaky:<check>:<test>`); a failure without fields, or whose cause System cannot place, is `unknown`.
 */
/** The class of one failure (not a touch): the cause when Outside (`flaky` adds its check and test), `unknown`, else the check and first failing test, else the kind. */
export function failureClass(f: Pick<Failure, 'kind' | 'failure' | 'outside' | 'unknown'>): string {
  if (f.outside === 'flaky') return f.failure?.check === undefined ? 'flaky' : `flaky:${f.failure.check}:${f.failure.test ?? ''}`
  if (f.outside) return f.outside
  if (f.unknown) return 'unknown'
  return f.failure?.check === undefined ? `change-${f.kind}` : `change:${f.failure.check}:${f.failure.test ?? ''}`
}

export type Unknown = 'unknown'
interface RangeOptions {
  since: string
  until?: string
  /** An explicit count of Escaped defects that replaces the recorded ones; the report labels it `override (--escaped)`. */
  escaped?: number
  /** The recorded `escaped-defect@1` Artifacts (ms-1): those whose Item or merge commit was merged in the range are the Escaped defects of the range. Without them (and without `escaped`) that measure is `unknown`. */
  defects?: readonly (EscapedDefect & { id?: string })[]
  /** The recorded `escaped-defect-withdrawal@1` contents (def-2): a defect they name is not counted. */
  withdrawals?: readonly DefectWithdrawal[]
  /** The stored `intent@1` Artifacts (when stored, who settled): those with `settledBy: 'operator'` stored in the range are operator acts. */
  intents?: readonly { at: string; settledBy?: 'operator' }[]
  /** The stored `confirmation@1` Artifacts: those dated in the range are operator acts. */
  confirmations?: readonly { date: string }[]
  /** The merge times of `dev` into `main` in the repositories the Host knows Items for (`releasesOf`): those in the range are operator acts. */
  releases?: readonly string[]
  /** ms-4: the merge times of releases made by a caller under the delegation of PLAN (`releasesBy`): those in the range are reported apart (`headline.releasesByCaller`) and are not operator acts. */
  callerReleases?: readonly string[]
  /** relgate-1: the caller's releases that touched what PLAN does not delegate (`releasesBy`); those in the range are `releaseViolations`. */
  violations?: readonly { merge: string; paths: string[]; at: string }[]
  /** meas-1: merges into an Item's branch that no Work made (from git: a commit of the Item's branch not in any Work's merge effect); each is an assisting act of its Item. */
  handMerges?: readonly { item: string; commit: string; at: string }[]
  /** The active core's lines at the range's start and end (`activeCoreLines`, from git); a trend, never a gate (ADR-0015). */
  activeCoreLines?: CoreLines
  /** ct-2 (ADR-0014): the names of the checks whose `on:` lacks `pull_request` (a Work's checks step skips them); a failed `release` verdict on one is a late-caught defect. Without it none is counted. */
  lateChecks?: ReadonlySet<string>
}

export interface RangeReport {
  since: string
  until?: string
  works: number
  /** Works accepted (`succeeded`) over Works ended (`succeeded`, `failed`, `cancelled`; a running or held Work has not ended). */
  verifiedSuccessRate: { rate: number | Unknown; accepted: number; ended: number }
  /** Failures (not operator touches) whose class, by `failureClass` (the Outside cause, else the check and first failing test), occurred in an earlier Work of the range, over all failures; failures of `unknown` cause are counted apart (`unknownFailures`), in neither. */
  recurringFailureRate: { rate: number | Unknown; recurring: number; failures: number }
  unknownFailures: number
  /** fclass-1: holds that only waited for the Operator's Approval (a Gate path change); they are no failure round and are in neither `recurringFailureRate` nor `recurringClasses`. */
  approvalHolds: number
  /** The active core's lines (.ts of packages/work/src and packages/artifacts/src on `dev`) at the range's start and end; `unknown` without git. A trend (ADR-0015). */
  activeCoreLines: CoreLines
  /** The failure classes (as `failureClass`; `unknown` is one class) seen 2 or more times in the range, most frequent first (ties: latest example first), at most 10; `example` is the latest Work that had the class. Turn each into a root-cause Item. */
  recurringClasses: { class: string; count: number; example: string }[]
  /** The headline measure (Charter): distinct Items merged (verified, then merged) per operator act; `operatorActs` is the sum of `parts` (`releasesByCaller` is apart, not counted): Intents the operator settled, confirmations, releases, and the human touches `summarize` counts (human callers only). With no acts `itemsPerAct` is `no acts`, never Infinity. */
  headline: { itemsMerged: number; parts: { intentsSettled: number; confirmations: number; releases: number; humanTouches: number }; operatorActs: number; itemsPerAct: number | 'no acts'; releasesByCaller: number }
  /** relgate-1: a caller's release in the range that touched `packages/verifiers/src`, `packages/effects/src` or `packages/workflows/*.yaml` (before that `packages/app/workflows/*.yaml` and `workflows/*.yaml`), which PLAN does not delegate: an Escaped defect to record. */
  releaseViolations: { merge: string; paths: string[] }[]
  /** Escaped defects over distinct Items merged; `source` says where the count comes from: recorded `escaped-defect@1` Artifacts, the `--escaped` override, or `none` (no input). */
  escapedDefectRate: { rate: number | Unknown; escaped: number | Unknown; itemsMerged: number; source: 'records' | 'override (--escaped)' | 'none' }
  /** ct-2 (ADR-0014): failed release verdicts (criteria `repo-checks-release-v1`) whose failing check the Works skip (`on:` without `pull_request`), with the check names; the trade-off of tiers by event, made visible. */
  lateCaughtDefects: { count: number; checks: string[] }
  /**
   * API-equivalent cost over the Works whose cost is fully known (every attempt reports `usage.costUsd`), accepted or not:
   * `usd` = `knownCostUsd` / `acceptedWithKnownCost`, `unknown` when that is 0. `knownCostUsd` is the cost of the fully known Works only;
   * `accepted` is every accepted Work, `acceptedWithKnownCost` those among the fully known; `worksWithUnknownCost` counts Works with an
   * attempt that reports no cost (their known attempts are not in `knownCostUsd`).
   */
  costPerVerifiedWork: { usd: number | Unknown; knownCostUsd: number; accepted: number; acceptedWithKnownCost: number; worksWithUnknownCost: number }
  /** usage-1: attempts of the range per Runtime by usage outcome (`known`: tokens and cost; `partial`: tokens without cost or cache split; `unavailable`: none), so cost the Runtime did not report is not read as zero. */
  costCoverage: CostCoverage
  /** sum-1: token totals, the cache-read share, the priced cost and the attempts by usage outcome, in total and by Runtime, Account and local day of admission; an attempt without usage is only counted by outcome. */
  usage: UsageReport
  /** meas-1 (GLOSSARY: Unassisted Item): Items whose Works ended in the range and had no assisting act (`assistingActs`, plus `handMerges`: a merge no Work made, the act `hand-merge`) over all Items that ended (no Work running or held); `assisted` names each other Item, its Works and its acts. */
  unassistedRate: { rate: number | Unknown; unassisted: number; ended: number; assisted: { item: string; works: string[]; acts: string[] }[] }
  /** Admission to acceptance of the accepted Works. */
  timeToVerifiedResolution: { medianMs: number | Unknown; p90Ms: number | Unknown; accepted: number }
  /** rounds-1: reopened steps per Work and in total; `medianToPass`/`p90ToPass` are over the succeeded Works (rounds before success); `failedAfterCap` are the failed Works that were automatically reopened (develop.yaml `retry max`) and still failed. */
  reopenRounds: { total: number; perWork: { work: string; rounds: number; status: WorkRecord['state']['status'] }[]; passed: number; medianToPass: number | Unknown; p90ToPass: number | Unknown; failedAfterCap: string[] }
  /** Mean of the attempts' tool-seconds per second (the record's `toolShare`): parallel tool calls overlap, so it is not a share and can pass 1. */
  toolSecondsPerSecond: { mean: number | Unknown; attempts: number }
}

const ratio = (n: number, d: number): number | Unknown => (d === 0 ? 'unknown' : n / d)
const ms = (iso: string) => Date.parse(iso)
/** Nearest-rank percentile of a sorted list. */
const percentile = (sorted: number[], p: number) => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!

export function rangeReport(records: readonly WorkRecord[], { since, until, escaped, defects: recordedDefects, withdrawals, intents, confirmations, releases, callerReleases, violations, activeCoreLines, lateChecks, handMerges }: RangeOptions): RangeReport {
  const inRange = records
    .filter((r) => r.events[0]!.at >= since && (until === undefined || r.events[0]!.at < until))
    .sort((a, b) => ms(a.events[0]!.at) - ms(b.events[0]!.at))
  const later = laterPasses(records)
  let accepted = 0
  let ended = 0
  let failures = 0
  let recurring = 0
  let unknownFailures = 0
  let approvalHolds = 0
  let knownCostUsd = 0
  let worksWithUnknownCost = 0
  let acceptedWithKnownCost = 0
  const seen = new Set<string>()
  const tally = new Map<string, { count: number; example: string; last: number }>()
  const merged = new Set<string>()
  const mergedItems = new Set<string>()
  const mergedCommits: string[] = []
  let operatorTouches = 0
  const resolution: number[] = []
  const rounds: RangeReport['reopenRounds']['perWork'] = []
  const toPass: number[] = []
  const failedAfterCap: string[] = []
  const shares: number[] = []
  const late: string[] = []
  const itemWorks = new Map<string, { item: string; works: string[]; acts: string[]; open: boolean }>()
  for (const record of inRange) {
    const admission = record.events[0]!
    if (admission.type === 'admitted' && admission.item) {
      const key = `${admission.item.repository ?? ''}\0${admission.item.id}`
      const entry = itemWorks.get(key) ?? { item: admission.item.id, works: [], acts: [], open: false }
      entry.works.push(record.id)
      entry.acts.push(...assistingActs(record))
      if (record.state.status === 'running' || record.state.status === 'held') entry.open = true
      itemWorks.set(key, entry)
    }
    const status = record.state.status
    if (status !== 'running' && status !== 'held') ended += 1
    if (status === 'succeeded') {
      accepted += 1
      resolution.push(ms(record.events.at(-1)!.at) - ms(record.events[0]!.at))
    }
    if (wasMerged(record)) {
      const first = record.events[0]!
      const item = first.type === 'admitted' ? first.item : undefined
      merged.add(item ? `${item.repository}\0${item.id}` : record.id)
      if (item) mergedItems.add(item.id)
      const commit = mergeCommitOf(record)
      if (commit) mergedCommits.push(commit)
    }
    const summary = summarize(record, later)
    rounds.push({ work: record.id, rounds: summary.reopenRounds, status })
    if (status === 'succeeded') toPass.push(summary.reopenRounds)
    if (status === 'failed' && record.events.some((e) => e.type === 'reopened' && e.automatic)) failedAfterCap.push(record.id)
    operatorTouches += summary.operatorTouches
    approvalHolds += summary.approvalHolds ?? 0
    const counted = summary.failures.filter((f) => f.kind !== 'touch')
    unknownFailures += counted.filter((f) => f.unknown).length
    const classes = counted.filter((f) => !f.unknown).map(failureClass)
    failures += classes.length
    recurring += classes.filter((c) => seen.has(c)).length
    for (const c of classes) seen.add(c)
    for (const f of counted) {
      const c = f.unknown ? 'unknown' : failureClass(f)
      const t = tally.get(c)
      tally.set(c, { count: (t?.count ?? 0) + 1, example: record.id, last: ms(record.events[0]!.at) })
    }
    let unknownCost = false
    let workCostUsd = 0
    for (const event of record.events) {
      if (event.type === 'verified' && event.verdict === 'fail' && event.criteria === 'repo-checks-release-v1') {
        const check = event.failure?.check
        if (check !== undefined && lateChecks?.has(check)) late.push(check)
      }
      if (event.type !== 'observed') continue
      if (event.usage.state === 'observed' && event.usage.costUsd !== undefined) workCostUsd += event.usage.costUsd
      else unknownCost = true
      if (event.summary && typeof event.summary.toolShare === 'number') shares.push(event.summary.toolShare)
    }
    if (unknownCost) worksWithUnknownCost += 1
    else {
      knownCostUsd += workCostUsd
      if (status === 'succeeded') acceptedWithKnownCost += 1
    }
  }
  const endedItems = [...itemWorks.values()].filter((i) => !i.open)
  for (const h of handMerges ?? []) endedItems.find((i) => i.item === h.item)?.acts.push('hand-merge')
  const assisted = endedItems.filter((i) => i.acts.length > 0).map(({ item, works, acts }) => ({ item, works, acts }))
  const inRangeAt = (at: string) => at >= since && (until === undefined || at < until)
  const parts = {
    intentsSettled: intents?.filter((i) => i.settledBy === 'operator' && inRangeAt(i.at)).length ?? 0,
    confirmations: confirmations?.filter((c) => inRangeAt(c.date)).length ?? 0,
    releases: releases?.filter(inRangeAt).length ?? 0,
    humanTouches: operatorTouches,
  }
  const operatorActs = parts.intentsSettled + parts.confirmations + parts.releases + parts.humanTouches
  resolution.sort((a, b) => a - b)
  // def-2: a defect another one supersedes (a chain resolves to its latest) or a withdrawal names is not counted.
  const gone = new Set<string>([...(recordedDefects ?? []).flatMap((d) => (d.supersedes ? [d.supersedes] : [])), ...(withdrawals ?? []).map((w) => w.withdraws)])
  const defects = recordedDefects?.filter((d) => d.id === undefined || !gone.has(d.id))
  const recorded = defects?.filter((d) => (d.item !== undefined && mergedItems.has(d.item)) || (d.commit !== undefined && mergedCommits.some((c) => c.startsWith(d.commit!)))).length
  const count = escaped ?? recorded
  toPass.sort((a, b) => a - b)
  const recurringClasses = [...tally].filter(([, t]) => t.count >= 2).sort((a, b) => b[1].count - a[1].count || b[1].last - a[1].last).slice(0, 10).map(([c, t]) => ({ class: c, count: t.count, example: t.example }))
  return {
    since, ...(until === undefined ? {} : { until }), works: inRange.length, activeCoreLines: activeCoreLines ?? 'unknown', unknownFailures, approvalHolds, recurringClasses,
    verifiedSuccessRate: { rate: ratio(accepted, ended), accepted, ended },
    recurringFailureRate: { rate: ratio(recurring, failures), recurring, failures },
    headline: { itemsMerged: merged.size, parts, operatorActs, itemsPerAct: operatorActs === 0 ? 'no acts' : merged.size / operatorActs, releasesByCaller: callerReleases?.filter(inRangeAt).length ?? 0 },
    releaseViolations: (violations ?? []).filter((v) => inRangeAt(v.at)).map(({ merge, paths }) => ({ merge, paths })),
    escapedDefectRate: { rate: count === undefined ? 'unknown' : ratio(count, merged.size), escaped: count ?? 'unknown', itemsMerged: merged.size, source: escaped !== undefined ? 'override (--escaped)' : recorded !== undefined ? 'records' : 'none' },
    unassistedRate: { rate: ratio(endedItems.length - assisted.length, endedItems.length), unassisted: endedItems.length - assisted.length, ended: endedItems.length, assisted },
    lateCaughtDefects: { count: late.length, checks: [...new Set(late)].sort() },
    costCoverage: costCoverage(inRange),
    usage: usageTotals(inRange),
    costPerVerifiedWork: { usd: acceptedWithKnownCost === 0 ? 'unknown' : knownCostUsd / acceptedWithKnownCost, knownCostUsd, accepted, acceptedWithKnownCost, worksWithUnknownCost },
    timeToVerifiedResolution: resolution.length === 0 ? { medianMs: 'unknown', p90Ms: 'unknown', accepted } : { medianMs: (resolution[Math.floor((resolution.length - 1) / 2)]! + resolution[Math.floor(resolution.length / 2)]!) / 2, p90Ms: percentile(resolution, 0.9), accepted },
    reopenRounds: { total: rounds.reduce((n, r) => n + r.rounds, 0), perWork: rounds, passed: toPass.length, medianToPass: toPass.length === 0 ? 'unknown' : (toPass[Math.floor((toPass.length - 1) / 2)]! + toPass[Math.floor(toPass.length / 2)]!) / 2, p90ToPass: toPass.length === 0 ? 'unknown' : percentile(toPass, 0.9), failedAfterCap },
    toolSecondsPerSecond: { mean: shares.length === 0 ? 'unknown' : shares.reduce((a, b) => a + b, 0) / shares.length, attempts: shares.length },
  }
}
