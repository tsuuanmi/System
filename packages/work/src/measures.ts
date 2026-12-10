/**
 * The five measures of effect over a range of Works (Item fl-11, PLAN section 2), computed from the Host's records,
 * never by hand; records are only read. A measure with nothing to divide by, or an input nobody gave, is `unknown`,
 * never zero. Admission decides the range: `since` inclusive, `until` exclusive.
 */
import { OPERATOR_CAUSES, type OutsideCause } from './outside.ts'
import { costCoverage, spendTotals, usageTotals, type CostCoverage, type Spend, type UsageReport } from './usage.ts'
import type { WorkRecord } from './record.ts'
import { laterPasses } from './later-pass.ts'
import { failureClass } from './failures.ts'
import { assistingActs, duration, summarize, type DurationReport } from './summary.ts'
import { factsOf } from './facts.ts'
import type { DefectWithdrawal, EscapedDefect } from './operator-records.ts'
import type { CoreLines } from './core-lines.ts'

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
  /** Failures (not operator touches; a hold on an inconclusive verdict is the verdict's, counted once) whose class, by `failureClass` (the Outside cause, else the check and first failing test), occurred in an earlier Work of the range, over all failures; failures of `unknown` cause (`unknownFailures`) and of `unrecorded` ones (records before `failure@1`: `unrecordedFailures`) are counted apart, in neither. */
  recurringFailureRate: { rate: number | Unknown; recurring: number; failures: number }
  unknownFailures: number
  unrecordedFailures: number
  /** fclass-1: holds that only waited for the Operator's Approval (a Gate path change); they are no failure round and are in neither `recurringFailureRate` nor `recurringClasses`. */
  approvalHolds: number
  /** The active core's lines (.ts of packages/work/src and packages/artifacts/src on `dev`) at the range's start and end; `unknown` without git. A trend (ADR-0015). */
  activeCoreLines: CoreLines
  /** The failure classes (as `failureClass`; `unknown` is one class) seen 2 or more times in the range, most frequent first (ties: latest example first), at most 10; `example` is the latest Work that had the class. Turn each into a root-cause Item. */
  recurringClasses: {
    class: string
    count: number
    example: string
    first: string
    last: string
    parts: { check?: string; cause?: string; count: number; example: string }[]
  }[]
  /** reportoper-1: the Outside causes only the operator can end (`OPERATOR_CAUSES`) with at least one counted failure in the range, as `{ cause, count, example, last }` (`example` the latest Work with it, `last` its admission time), latest first; from `failure@1` fields only. */
  needsOperator: { cause: OutsideCause; count: number; example: string; last: string }[]
  /** The headline measure (Charter): distinct Items merged (verified, then merged) per operator act; `operatorActs` is the sum of `parts` (`releasesByCaller` is apart, not counted): Intents the operator settled, confirmations, releases, and the human touches `summarize` counts (human callers only). With no acts `itemsPerAct` is `no acts`, never Infinity. */
  headline: {
    itemsMerged: number
    parts: { intentsSettled: number; confirmations: number; releases: number; humanTouches: number }
    operatorActs: number
    itemsPerAct: number | 'no acts'
    releasesByCaller: number
  }
  /** relgate-1: a caller's release in the range that touched `packages/verifiers/src`, `packages/effects/src` or `packages/workflows/*.yaml` (before that `packages/app/workflows/*.yaml` and `workflows/*.yaml`), which PLAN does not delegate: an Escaped defect to record. */
  releaseViolations: { merge: string; paths: string[] }[]
  /** Escaped defects over distinct Items merged; `source` says where the count comes from: recorded `escaped-defect@1` Artifacts, the `--escaped` override, or `none` (no input). */
  escapedDefectRate: { rate: number | Unknown; escaped: number | Unknown; itemsMerged: number; source: 'records' | 'override (--escaped)' | 'none' }
  /** guard-1 (ADR-0029 decision 4): the counted Escaped defects of the range that have no `guardrail`. */
  defectsWithoutGuardrail: { id?: string; subject: string; reason: string }[]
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
  /** reportspend-1: the attempts of `usage.total` in four parts by the first rule that fits: `failed` (failed or cancelled), `redone` (succeeded, its step reset by a later reopening), `unaccepted` (succeeded, its Work did not end succeeded), `accepted`; each part has the shape of `usage.total`. */
  spend: Spend
  /** meas-1 (GLOSSARY: Unassisted Item): Items whose Works ended in the range and had no assisting act (`assistingActs`, plus `handMerges`: a merge no Work made, the act `hand-merge`) over all Items that ended (no Work running or held); `assisted` names each other Item, its Works and its acts. */
  unassistedRate: { rate: number | Unknown; unassisted: number; ended: number; assisted: { item: string; works: string[]; acts: string[] }[] }
  /** Admission to acceptance of the accepted Works. */
  timeToVerifiedResolution: { medianMs: number | Unknown; p90Ms: number | Unknown; accepted: number }
  /** speed-1: duration over the Works that ended `succeeded` in the range, in minutes, and share reopened at least once. */
  duration: DurationReport
  /** rounds-1: reopened steps per Work and in total; `medianToPass`/`p90ToPass` are over the succeeded Works (rounds before success); `failedAfterCap` are the failed Works that were automatically reopened (develop.yaml `retry max`) and still failed. */
  reopenRounds: {
    total: number
    perWork: { work: string; rounds: number; status: WorkRecord['state']['status'] }[]
    passed: number
    medianToPass: number | Unknown
    p90ToPass: number | Unknown
    failedAfterCap: string[]
  }
  /** Mean of the attempts' tool-seconds per second (the record's `toolShare`): parallel tool calls overlap, so it is not a share and can pass 1. */
  toolSecondsPerSecond: { mean: number | Unknown; attempts: number }
}

const ratio = (n: number, d: number): number | Unknown => (d === 0 ? 'unknown' : n / d)
const ms = (iso: string) => Date.parse(iso)
/** Nearest-rank percentile of a sorted list. */
const percentile = (sorted: number[], p: number) => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!

export function rangeReport(
  records: readonly WorkRecord[],
  {
    since,
    until,
    escaped,
    defects: recordedDefects,
    withdrawals,
    intents,
    confirmations,
    releases,
    callerReleases,
    violations,
    activeCoreLines,
    lateChecks,
    handMerges,
  }: RangeOptions,
): RangeReport {
  const inRange = records
    .filter((r) => r.events[0]!.at >= since && (until === undefined || r.events[0]!.at < until))
    .sort((a, b) => ms(a.events[0]!.at) - ms(b.events[0]!.at))
  const later = laterPasses(records)
  let accepted = 0
  let ended = 0
  let failures = 0
  let recurring = 0
  let unknownFailures = 0
  let unrecordedFailures = 0
  let approvalHolds = 0
  let knownCostUsd = 0
  let worksWithUnknownCost = 0
  let acceptedWithKnownCost = 0
  const seen = new Set<string>()
  const tally = new Map<
    string,
    {
      count: number
      example: string
      last: number
      first: number
      parts: Map<string, { check?: string; cause?: string; count: number; example: string; last: number }>
    }
  >()
  const operator = new Map<OutsideCause, { count: number; example: string; last: number }>()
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
    const facts = factsOf(record)
    const { item } = facts
    if (item) {
      const key = `${item.repository ?? ''}\0${item.id}`
      const entry = itemWorks.get(key) ?? { item: item.id, works: [], acts: [], open: false }
      entry.works.push(record.id)
      entry.acts.push(...assistingActs(record))
      if (record.state.status === 'running' || record.state.status === 'held') entry.open = true
      itemWorks.set(key, entry)
    }
    const status = record.state.status
    if (status !== 'running' && status !== 'held') ended += 1
    if (status === 'succeeded') {
      accepted += 1
      resolution.push(ms(facts.lastEventAt) - ms(facts.admittedAt))
    }
    if (facts.merged) {
      merged.add(item ? `${item.repository}\0${item.id}` : record.id)
      if (item) mergedItems.add(item.id)
      if (facts.mergeCommit) mergedCommits.push(facts.mergeCommit)
    }
    const summary = summarize(record, later)
    rounds.push({ work: record.id, rounds: summary.reopenRounds, status })
    if (status === 'succeeded') toPass.push(summary.reopenRounds)
    if (status === 'failed' && record.events.some((e) => e.type === 'reopened' && e.automatic)) failedAfterCap.push(record.id)
    operatorTouches += summary.operatorTouches
    approvalHolds += summary.approvalHolds ?? 0
    // failcount-1: a hold on an inconclusive verdict repeats that verdict's fields and class; the verdict is the one failure.
    const repeatsVerdict = (f: (typeof summary.failures)[number], i: number) => {
      const event = record.events[Number(f.event.slice(f.event.lastIndexOf('#') + 1))]
      return f.kind === 'hold' && event?.type === 'terminal' && event.hold === 'inconclusive' && summary.failures.slice(0, i).some((v) => v.kind === 'verdict')
    }
    const counted = summary.failures.filter((f, i) => f.kind !== 'touch' && !repeatsVerdict(f, i))
    unknownFailures += counted.filter((f) => f.unknown).length
    unrecordedFailures += counted.filter((f) => f.unrecorded).length
    const classes = counted.filter((f) => !f.unknown && !f.unrecorded).map(failureClass)
    failures += classes.length
    recurring += classes.filter((c) => seen.has(c)).length
    for (const c of classes) seen.add(c)
    for (const f of counted) {
      if (!f.outside || !OPERATOR_CAUSES.includes(f.outside)) continue
      const o = operator.get(f.outside)
      operator.set(f.outside, { count: (o?.count ?? 0) + 1, example: record.id, last: ms(facts.admittedAt) })
    }
    for (const f of counted.filter((f) => !f.unrecorded)) {
      const c = failureClass(f)
      const t = tally.get(c)
      const at = ms(facts.admittedAt)
      // reportcause-1: a class's parts are its failures by the fields (check, cause); no reason text is read.
      const check = f.failure?.check
      const cause = f.failure?.cause
      const key = JSON.stringify([check ?? null, cause ?? null])
      const parts = t?.parts ?? new Map()
      const p = parts.get(key)
      parts.set(key, {
        ...(check !== undefined ? { check } : {}),
        ...(cause !== undefined ? { cause } : {}),
        count: (p?.count ?? 0) + 1,
        ...(p && p.last > at ? { example: p.example, last: p.last } : { example: record.id, last: at }),
      })
      tally.set(c, { count: (t?.count ?? 0) + 1, example: record.id, last: at, first: Math.min(t?.first ?? at, at), parts })
    }
    for (const event of record.events) {
      if (event.type === 'verified' && event.verdict === 'fail' && event.criteria === 'repo-checks-release-v1') {
        const check = event.failure?.check
        if (check !== undefined && lateChecks?.has(check)) late.push(check)
      }
      if (event.type !== 'observed') continue
      if (event.summary && typeof event.summary.toolShare === 'number') shares.push(event.summary.toolShare)
    }
    if (!facts.usage.costKnown) worksWithUnknownCost += 1
    else {
      knownCostUsd += facts.usage.costUsd ?? 0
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
  const gone = new Set<string>([
    ...(recordedDefects ?? []).flatMap((d) => (d.supersedes ? [d.supersedes] : [])),
    ...(withdrawals ?? []).map((w) => w.withdraws),
  ])
  const defects = recordedDefects?.filter((d) => d.id === undefined || !gone.has(d.id))
  const countedDefects = defects?.filter(
    (d) => (d.item !== undefined && mergedItems.has(d.item)) || (d.commit !== undefined && mergedCommits.some((c) => c.startsWith(d.commit!))),
  )
  const recorded = countedDefects?.length
  const defectsWithoutGuardrail = (countedDefects ?? [])
    .filter((d) => !d.guardrail)
    .map((d) => ({ ...(d.id !== undefined ? { id: d.id } : {}), subject: (d.item ?? d.commit)!, reason: d.reason }))
  const count = escaped ?? recorded
  toPass.sort((a, b) => a - b)
  const recurringClasses = [...tally]
    .filter(([, t]) => t.count >= 2)
    .sort((a, b) => b[1].count - a[1].count || b[1].last - a[1].last)
    .slice(0, 10)
    .map(([c, t]) => ({
      class: c,
      count: t.count,
      example: t.example,
      first: new Date(t.first).toISOString(),
      last: new Date(t.last).toISOString(),
      parts: [...t.parts.values()].sort((a, b) => b.count - a.count || b.last - a.last).map(({ last: _last, ...part }) => part),
    }))
  const needsOperator = [...operator]
    .sort((a, b) => b[1].last - a[1].last)
    .map(([cause, o]) => ({ cause, count: o.count, example: o.example, last: new Date(o.last).toISOString() }))
  return {
    since,
    ...(until === undefined ? {} : { until }),
    works: inRange.length,
    activeCoreLines: activeCoreLines ?? 'unknown',
    unknownFailures,
    unrecordedFailures,
    approvalHolds,
    recurringClasses,
    needsOperator,
    verifiedSuccessRate: { rate: ratio(accepted, ended), accepted, ended },
    recurringFailureRate: { rate: ratio(recurring, failures), recurring, failures },
    headline: {
      itemsMerged: merged.size,
      parts,
      operatorActs,
      itemsPerAct: operatorActs === 0 ? 'no acts' : merged.size / operatorActs,
      releasesByCaller: callerReleases?.filter(inRangeAt).length ?? 0,
    },
    releaseViolations: (violations ?? []).filter((v) => inRangeAt(v.at)).map(({ merge, paths }) => ({ merge, paths })),
    escapedDefectRate: {
      rate: count === undefined ? 'unknown' : ratio(count, merged.size),
      escaped: count ?? 'unknown',
      itemsMerged: merged.size,
      source: escaped !== undefined ? 'override (--escaped)' : recorded !== undefined ? 'records' : 'none',
    },
    defectsWithoutGuardrail,
    unassistedRate: {
      rate: ratio(endedItems.length - assisted.length, endedItems.length),
      unassisted: endedItems.length - assisted.length,
      ended: endedItems.length,
      assisted,
    },
    lateCaughtDefects: { count: late.length, checks: [...new Set(late)].sort() },
    costCoverage: costCoverage(inRange),
    usage: usageTotals(inRange),
    spend: spendTotals(inRange),
    costPerVerifiedWork: {
      usd: acceptedWithKnownCost === 0 ? 'unknown' : knownCostUsd / acceptedWithKnownCost,
      knownCostUsd,
      accepted,
      acceptedWithKnownCost,
      worksWithUnknownCost,
    },
    timeToVerifiedResolution:
      resolution.length === 0
        ? { medianMs: 'unknown', p90Ms: 'unknown', accepted }
        : {
            medianMs: (resolution[Math.floor((resolution.length - 1) / 2)]! + resolution[Math.floor(resolution.length / 2)]!) / 2,
            p90Ms: percentile(resolution, 0.9),
            accepted,
          },
    duration: duration(inRange),
    reopenRounds: {
      total: rounds.reduce((n, r) => n + r.rounds, 0),
      perWork: rounds,
      passed: toPass.length,
      medianToPass: toPass.length === 0 ? 'unknown' : (toPass[Math.floor((toPass.length - 1) / 2)]! + toPass[Math.floor(toPass.length / 2)]!) / 2,
      p90ToPass: toPass.length === 0 ? 'unknown' : percentile(toPass, 0.9),
      failedAfterCap,
    },
    toolSecondsPerSecond: { mean: shares.length === 0 ? 'unknown' : shares.reduce((a, b) => a + b, 0) / shares.length, attempts: shares.length },
  }
}
