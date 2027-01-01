/**
 * The report over the Works of a period: a pure function of their views and the state of each recorded pull request.
 * Nothing it computes is stored. It holds the Host's one thread, so it looks through the Works a fixed number of times and
 * finds the ones that belong together by a map.
 */
import { ranFor, type Result, type WorkView } from '@system/api'
import { isProgram } from './record.ts'
import { unmetCriteria } from './task.ts'

export type Report = Result<'work.report'>

/** What the git host said of one pull request; `merged` carries the time of the merge. */
export type PullRequestState = { state: 'open' | 'closed' } | { state: 'merged'; mergedAt: string } | { state: 'unknown'; reason: string }

/** `endedBy` is the ID of the failed step that ended the Work. */
type ReportWork = WorkView & { key?: string; endedAt?: string; endedBy?: string }

export interface ReportInput {
  /** The Works of the period. */
  views: ReportWork[]
  /** Every Work the Host holds: a group keeps its repairs whenever they were admitted. */
  all: ReportWork[]
  /** The state of the pull request each opening Work recorded, by the ID of that Work. */
  pullRequests: Map<string, PullRequestState>
}

/** A Work that opened a pull request: it recorded a number and is neither a repair, a review nor a stored research Work that posted its result on one (it has a destination and no base: no candidate). */
export const opensPullRequest = (view: WorkView) =>
  view.publication?.number !== undefined &&
  view.repairs === undefined &&
  view.reviews === undefined &&
  !(view.publication.destination !== undefined && view.base === undefined)

/** The repairs a Work made of its own change, asked for by its own reviews; `withRounds` names their steps. */
const repairsInside = (view: WorkView): number =>
  view.steps.filter((step) => /^repair-\d+$/.test(step.id) && step.attempts.some((attempt) => attempt.unavailable === undefined)).length

const workerAttempts = (view: WorkView) => view.steps.filter((step) => step.kind === 'worker').flatMap((step) => step.attempts)

/** What Attempts used, as their Runtimes reported it, and how long they ran. Each sum is of what is known, and the Attempts of which it is not are counted beside it. */
function spentOn(attempts: ReturnType<typeof workerAttempts>) {
  const spent = {
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    durationMs: 0,
    attempts: 0,
    attemptsWithoutUsage: 0,
    attemptsWithoutCost: 0,
    attemptsWithoutDuration: 0,
  }
  for (const attempt of attempts) {
    spent.attempts++
    const { inputTokens, outputTokens, costUsd } = attempt.usage ?? {}
    const durationMs = ranFor(attempt)
    if (inputTokens === undefined || outputTokens === undefined) spent.attemptsWithoutUsage++
    if (costUsd === undefined) spent.attemptsWithoutCost++
    if (durationMs === undefined) spent.attemptsWithoutDuration++
    spent.inputTokens += inputTokens ?? 0
    spent.outputTokens += outputTokens ?? 0
    spent.costUsd += costUsd ?? 0
    spent.durationMs += durationMs ?? 0
  }
  return spent
}

/** How the reason of a step that no Worker could take begins. */
export const NO_WORKER = 'no Worker is left for'

/** Why a failed Work failed, taken from the structure of its record. Only for a repair that nobody was asked for do the Host's own words tell why. */
export function failureClass(view: WorkView): Report['failures'][number]['class'] {
  const failed = view.steps.find((step) => step.state === 'failed')
  const last = failed?.attempts.at(-1)
  if (last?.status === 'lost') return 'attempt-lost'
  if (failed?.kind === 'check') return view.check?.verdict === 'fail' ? 'check-failed' : 'check-no-verdict'
  if (failed && last?.report) {
    // Another Worker may meet a criterion that this one did not. One that is blocked is the nearest sign of a broken Task.
    if (last.report.criteria.some(({ status }) => status === 'blocked')) return 'criterion-blocked'
    if (unmetCriteria(last.report.criteria).length) return 'criterion-not-met'
  }
  if (failed) return 'other'
  const next = view.steps.findIndex((step) => step.state === 'pending' && step.kind === 'worker')
  const before = view.steps.slice(0, Math.max(next, 0))
  if (before.some((step) => step.kind === 'check')) {
    // The next step waits until the result before it is on the pull request.
    const owner = before.findLast((step) => step.kind === 'worker')!
    const last = view.publication?.attempts.findLast((one) => one.step === owner.id)
    if (!last) return 'branch-not-made'
    // A repair that nobody was asked for ended for want of a Worker, or with its pull request, closed or moved.
    const repair = view.steps[next]!
    if (
      last.outcome === 'failed' ||
      (before.at(-1) === owner && !repair.attempts.length && !view.reason?.startsWith(`step ${repair.id} failed: ${NO_WORKER} `))
    )
      return 'other'
  }
  if (next !== -1) return 'no-worker'
  if (view.steps.every((step) => step.state === 'succeeded') && view.integration.state === 'pending') return 'branch-not-made'
  return 'other'
}

const median = (sorted: number[]) => (sorted.length % 2 ? sorted[(sorted.length - 1) / 2]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2)

/** The criteria of the first Works: the Workers' own statement in the last report each gave. */
function criteriaOf(works: WorkView[]): Report['replays'][number]['criteria'] {
  let declared = 0
  let met = 0
  let worksWithoutReport = 0
  for (const first of works.filter((view) => view.base !== undefined && view.repairs === undefined)) {
    const reported = workerAttempts(first).findLast((attempt) => attempt.report !== undefined)?.report
    if (!reported) {
      worksWithoutReport++
      continue
    }
    declared += reported.criteria.length
    met += reported.criteria.filter((criterion) => criterion.status === 'met').length
  }
  return { declared, met, worksWithoutReport }
}

/** One entry for each label: the replays are in none of the other figures of the report. */
function replaysOf(replays: WorkView[]): Report['replays'] {
  const byLabel = Map.groupBy(replays, (view) => view.replay!)
  return [...byLabel.keys()].sort().map((label) => {
    const works = byLabel.get(label)!
    const byStatus = { succeeded: 0, failed: 0, cancelled: 0, running: 0 }
    for (const view of works) byStatus[view.status]++
    return {
      label,
      works: works.length,
      byStatus,
      failed: works.filter((view) => view.status === 'failed').map((view) => view.id),
      criteria: criteriaOf(works),
      checksPassed: works.filter((view) => view.check?.verdict === 'pass').length,
      cost: { count: works.length, ...spentOn(works.flatMap(workerAttempts)) },
    }
  })
}

/** The match of the admission key of a Schedule's Work: the name, the Firing and `/retry`. A replay is no Work of a Schedule. */
export const scheduleKey = (view: { replay?: string; key?: string }) =>
  view.replay === undefined ? /^schedule\/([a-z0-9]+(?:-[a-z0-9]+)*)\/(0|[1-9][0-9]*)(\/retry)?$/.exec(view.key ?? '') : null

/** The statistics of the times from admission to a later moment, over the Works that have one. */
function timesFromAdmission(works: ReportWork[], moment: (work: ReportWork) => string | undefined) {
  const times = works
    .flatMap((work) => {
      const at = moment(work)
      return at === undefined ? [] : [Date.parse(at) - Date.parse(work.admittedAt)]
    })
    .sort((a, b) => a - b)
  return {
    count: times.length,
    ...(times.length ? { medianMs: median(times), p95Ms: times[Math.ceil(times.length * 0.95) - 1]!, longestMs: times.at(-1)! } : {}),
  }
}

const durationsOf = (works: ReportWork[]) => timesFromAdmission(works, (work) => (work.status === 'running' ? undefined : work.endedAt))

/** Whether the Host does the step itself with this Worker: it uses no Account's quota. */
const byHost = (worker: string | undefined) => worker !== undefined && isProgram(worker)

/** One entry for each Workflow of these Works, by ID: how many there are and what their Worker Attempts used. */
function workflowsOf(views: WorkView[]): Report['workflows'] {
  const byWorkflow = Map.groupBy(views, (view) => view.workflow.id)
  return [...byWorkflow.keys()].sort().map((workflow) => {
    const works = byWorkflow.get(workflow)!
    return { workflow, works: works.length, ...spentOn(works.flatMap(workerAttempts).filter((attempt) => !byHost(attempt.worker))) }
  })
}

function schedulesOf(input: ReportInput): Report['schedules'] {
  const byName = Map.groupBy(
    input.views.filter((work) => scheduleKey(work)),
    (work) => scheduleKey(work)![1]!,
  )
  /** Of every Work the Host holds: the retries by their key, and the newest Firing of each Schedule that has a first Work. */
  const retries = new Map<string, ReportWork>()
  const newest = new Map<string, bigint>()
  for (const work of input.all) {
    const key = scheduleKey(work)
    if (!key) continue
    if (key[3]) {
      retries.set(key[0], work)
      continue
    }
    const firing = BigInt(key[2]!)
    if (firing > (newest.get(key[1]!) ?? -1n)) newest.set(key[1]!, firing)
  }
  return [...byName.keys()].sort().map((name) => {
    const members = byName.get(name)!
    const firsts = members.filter((work) => !scheduleKey(work)![3])
    let questionsEnded = 0,
      firstFailures = 0,
      unanswered = 0,
      cancelled = 0,
      failedPendingQuestions = 0
    for (const first of firsts) {
      const retry = retries.get(`${first.key}/retry`)
      if (first.status === 'cancelled' || retry?.status === 'cancelled') cancelled++
      if (first.status === 'succeeded' || first.status === 'cancelled') questionsEnded++
      else if (first.status === 'failed' && (retry ? retry.status !== 'running' : (newest.get(name) ?? -1n) > BigInt(scheduleKey(first)![2]!))) {
        questionsEnded++
        firstFailures++
        if (!retry || retry.status === 'failed') unanswered++
      } else if (first.status === 'failed') failedPendingQuestions++
    }
    const failures: Record<string, number> = {}
    const otherSteps: Record<string, number> = {}
    for (const work of members.filter((work) => work.status === 'failed')) {
      const kind = failureClass(work)
      failures[kind] = (failures[kind] ?? 0) + 1
      if (kind !== 'other') continue
      const step = work.endedBy ?? '(no failed step)'
      otherSteps[step] = (otherSteps[step] ?? 0) + 1
    }
    return {
      name,
      questionsEnded,
      firstFailures,
      unanswered,
      cancelled,
      failedPendingQuestions,
      pendingQuestions: firsts.length - questionsEnded,
      retries: members.filter((work) => scheduleKey(work)![3]).length,
      running: members.filter((work) => work.status === 'running').length,
      duration: durationsOf(members),
      failures,
      otherSteps,
    }
  })
}

/** A Worker, a provider or a person wrote these texts, so an email in one is taken out. */
export const withoutEmails = (text: string) => text.replace(/[^\s@<>()"'`,;:]{1,64}@[^\s@<>()"'`,;:]{1,255}\.[A-Za-z]{2,}/g, '[email]')

/** The most bytes of the free texts that one answer gives whole: the socket carries at most 1 MiB in one answer. */
const MOST_TEXT = 100 * 1024

/** A free text that a client wrote, as an answer gives it: without emails, and cut where one answer could not carry it and the others of its kind, `sharing` in all. */
export function told(whole: string, sharing = 1): string {
  const most = Math.floor(MOST_TEXT / sharing)
  const said = withoutEmails(whole)
  if (Buffer.byteLength(said) <= most) return said
  // A character that is cut in two at the end is left out.
  return `${Buffer.from(said)
    .subarray(0, most)
    .toString()
    .replace(/\uFFFD+$/, '')}…`
}

/** Why a Work failed, with what differs between two Works that failed for one reason taken out. */
const sameReason = (reason: string) =>
  // Before a number in one is taken out, which would hide it from the pattern.
  withoutEmails(reason)
    .replace(/\bw-[0-9a-f]{16}\b/g, '<work>')
    .replace(/\bsha256:[0-9a-f]{64}\b/g, '<artifact>')
    .replace(/\b(?:[0-9a-f]{40}|[0-9a-f]{12})\b/g, '<commit>')
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, '<time>')

/** What may differ between two failures of one group: the Workers listed after "no Worker is left for ...:", and each number. */
const VARIES = /(?<=no Worker is left for [^:]*: )(?<workers>.+?)(?=; the pool |$)|\d+(?:[.,]\d+)*/gs
const variantsOf = (reason: string) =>
  [...reason.matchAll(VARIES)].map(({ 0: text, groups }) => ({ text, name: groups?.workers === undefined ? '<number>' : '<Workers>' }))

/** The failures by class and reason, in the order of their first members. A reason has a name in place of what differs between the members. */
export function groupFailures<T extends { class: string; reason: string }>(failures: readonly T[]): { class: T['class']; reason: string; members: T[] }[] {
  /** `variants` has what each member of the group says alike, and a name where they differ. */
  const groups = new Map<string, { class: T['class']; reason: string; variants: string[]; members: T[] }>()
  for (const failure of failures) {
    const reason = sameReason(failure.reason)
    const variants = variantsOf(reason)
    const key = `${failure.class} ${reason.replace(VARIES, '<>')}`
    const group = groups.get(key)
    if (group) {
      group.members.push(failure)
      group.variants = variants.map(({ text, name }, n) => (group.variants[n] === text ? text : name))
    } else groups.set(key, { class: failure.class, reason, variants: variants.map(({ text }) => text), members: [failure] })
  }
  return [...groups.values()].map(({ class: kind, reason, variants, members }) => {
    let n = 0
    return { class: kind, reason: reason.replace(VARIES, () => variants[n++]!), members }
  })
}

/** The most entries of a list of `grouped`, and of one entry the most characters of its reason and the most Work IDs. */
const ENTRIES = 30
const REASON = 300
const WORKS = 20

/** The cut may fall between the two halves of a character: the first half goes too. */
const cutReason = (reason: string) => (reason.length <= REASON ? reason : `${reason.slice(0, REASON - 1).replace(/[\uD800-\uDBFF]$/, '')}…`)

/**
 * How each list of Works that can be long is given: grouped by class and reason, each entry with its count and its first
 * Works. Those without a reason come first, then the largest. The last entry stands for all that have no room.
 */
function grouped<C extends string>(ones: { id: string; class: C; reason: string }[]) {
  const groups = groupFailures(ones).sort((a, b) => Number(a.reason !== '') - Number(b.reason !== '') || b.members.length - a.members.length)
  const rest = groups.length > ENTRIES ? groups.splice(ENTRIES - 1) : []
  if (rest.length) groups.push({ class: rest[0]!.class, reason: `${rest.length} other reasons`, members: rest.flatMap(({ members }) => members) })
  return groups.map(({ class: kind, reason, members }) => ({
    class: kind,
    reason: cutReason(reason),
    count: members.length,
    works: members.slice(0, WORKS).map(({ id }) => id),
  }))
}

/** The failed Works by class, those of class `other` by reason too. */
function failuresOf(views: WorkView[]): Report['failures'] {
  const failed = views
    .filter((view) => view.status === 'failed')
    .map((view) => {
      const kind = failureClass(view)
      return { id: view.id, class: kind, reason: kind === 'other' ? (view.reason ?? 'no reason was recorded') : '' }
    })
  return grouped(failed).map(({ reason, ...entry }) => ({ ...entry, ...(reason === '' ? {} : { reason }) }))
}

export function report(input: ReportInput): Report {
  const replays = replaysOf(input.views.filter((view) => view.replay !== undefined))
  const { pullRequests } = input
  const views = input.views.filter((view) => view.replay === undefined)
  const byWorkflow: Record<string, number> = {}
  const byStatus = { succeeded: 0, failed: 0, cancelled: 0, running: 0 }
  for (const view of views) {
    byWorkflow[view.workflow.id] = (byWorkflow[view.workflow.id] ?? 0) + 1
    byStatus[view.status]++
  }

  // A group is the Work that opened a pull request and the repairs that name it; a review Work and a Work without a pull request are in none.
  const openers = views.filter(opensPullRequest)
  const repairsOf = Map.groupBy(input.all, (view) => view.repairs)
  const groups = openers.map((first) => ({ first, repairs: repairsOf.get(first.id) ?? [], state: pullRequests.get(first.id) }))

  const count = { open: 0, merged: 0, closed: 0, mergedWithoutRepair: 0, mergedRepairedInside: 0 }
  const unknown: { id: string; class: ''; reason: string }[] = []
  const accepted: ReturnType<typeof workerAttempts> = []
  for (const { first, repairs, state } of groups) {
    if (!state || state.state === 'unknown') {
      unknown.push({ id: first.id, class: '', reason: state?.state === 'unknown' ? state.reason : 'the pull request was not read' })
      continue
    }
    count[state.state]++
    if (state.state !== 'merged') continue
    if (repairs.length === 0) count[repairsInside(first) === 0 ? 'mergedWithoutRepair' : 'mergedRepairedInside']++
    accepted.push(...[first, ...repairs].flatMap(workerAttempts))
  }

  const repairWorks = groups.reduce((sum, group) => sum + group.repairs.length + repairsInside(group.first), 0)
  return {
    works: { total: views.length, byWorkflow, byStatus },
    pullRequests: {
      recorded: groups.length,
      ...count,
      repairWorks,
      repairsPerPullRequest: groups.length === 0 ? 0 : repairWorks / groups.length,
      unknown: grouped(unknown).map(({ class: _class, ...entry }) => entry),
    },
    acceptedOutcomes: { count: count.merged, ...spentOn(accepted) },
    failures: failuresOf(views),
    schedules: schedulesOf(input),
    scheduleDuration: durationsOf(input.views.filter((work) => scheduleKey(work))),
    workflows: workflowsOf(views),
    replays,
  }
}
