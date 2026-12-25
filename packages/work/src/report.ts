/**
 * The report over the Works of a period: a pure function of their views and the state of each recorded pull request.
 * Nothing it computes is stored. It holds the Host's one thread, so it looks through the Works a fixed number of times and
 * finds the ones that belong together by a map.
 */
import type { Result, WorkView } from '@system/api'
import { providerOf } from './record.ts'
import { unmetCriteria } from './task.ts'

export type Report = Result<'work.report'>

/** What the git host said of one pull request; `merged` carries the time of the merge. */
export type PullRequestState = { state: 'open' | 'closed' } | { state: 'merged'; mergedAt: string } | { state: 'unknown'; reason: string }

/** `endedBy` is the ID of the failed step that ended the Work. */
type ReportWork = WorkView & { key?: string; dispatchedAt?: string; endedAt?: string; endedBy?: string }

export interface ReportInput {
  /** The Works of the period. */
  views: ReportWork[]
  /** Every Work the Host holds: a group keeps its repairs whenever they were admitted. */
  all: ReportWork[]
  /** The state of the pull request each opening Work recorded, by the ID of that Work. */
  pullRequests: Map<string, PullRequestState>
}

/** A Work that opened a pull request: it recorded a number and is neither a repair, a review nor a research Work that posted to a round (it has a destination and no base: no candidate). */
export const opensPullRequest = (view: WorkView) => view.publication?.number !== undefined && view.repairs === undefined && view.reviews === undefined && !(view.publication.destination !== undefined && view.base === undefined)

/** The repairs a Work made of its own change, asked for by its own reviews; `withRounds` names their steps. */
const repairsInside = (view: WorkView): number => view.steps.filter((step) => /^repair-\d+$/.test(step.id) && step.attempts.some((attempt) => attempt.unavailable === undefined)).length

const workerAttempts = (view: WorkView) => view.steps.filter((step) => step.kind === 'worker').flatMap((step) => step.attempts)

/** What Attempts used, as their Runtimes reported it: a figure that was not reported is counted as such and not guessed. */
function spentOn(attempts: ReturnType<typeof workerAttempts>) {
  const spent = { inputTokens: 0, outputTokens: 0, costUsd: 0, durationMs: 0, attempts: 0, attemptsWithoutUsage: 0, attemptsWithoutCost: 0 }
  for (const attempt of attempts) {
    spent.attempts++
    // A CLI that was stopped before it told its tokens still leaves a duration.
    if (attempt.usage?.inputTokens === undefined && attempt.usage?.outputTokens === undefined) spent.attemptsWithoutUsage++
    if (!attempt.usage) continue
    spent.inputTokens += attempt.usage.inputTokens ?? 0
    spent.outputTokens += attempt.usage.outputTokens ?? 0
    if (attempt.usage.costUsd === undefined) spent.attemptsWithoutCost++
    spent.costUsd += attempt.usage.costUsd ?? 0
    spent.durationMs += attempt.usage.durationMs ?? 0
  }
  return spent
}

/** Why a failed Work failed, taken from the structure of its record and not from the words of its reason. */
export function failureClass(view: WorkView): Report['failures'][number]['class'] {
  const failed = view.steps.find((step) => step.state === 'failed')
  const last = failed?.attempts.at(-1)
  if (last?.status === 'lost') return 'attempt-lost'
  if (failed?.kind === 'check') return view.check?.verdict === 'fail' ? 'check-failed' : 'check-no-verdict'
  if (failed && last?.report && unmetCriteria(last.report.criteria).length) return 'criterion-not-met'
  if (failed) return 'other'
  const next = view.steps.findIndex((step) => step.state === 'pending' && step.kind === 'worker')
  const before = view.steps.slice(0, Math.max(next, 0))
  if (before.some((step) => step.kind === 'check')) {
    // The next step waits until the result before it is on the pull request.
    const owner = before.findLast((step) => step.kind === 'worker')!
    const last = view.publication?.attempts.findLast((one) => one.step === owner.id)
    if (!last) return 'branch-not-made'
    // A repair that nobody was asked for ended with its pull request, closed or moved.
    if (last.outcome === 'failed' || (before.at(-1) === owner && !view.steps[next]!.attempts.length)) return 'other'
  }
  if (next !== -1) return 'no-worker'
  if (view.steps.every((step) => step.state === 'succeeded') && view.integration.state === 'pending') return 'branch-not-made'
  return 'other'
}

const median = (sorted: number[]) => (sorted.length % 2 ? sorted[(sorted.length - 1) / 2]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2)

/** The criteria of the first Works: the Workers' own statement in the last report each gave. */
function criteriaOf(works: WorkView[]): Report['criteria'] {
  let declared = 0
  let met = 0
  let worksWithoutReport = 0
  for (const first of works.filter((view) => view.base !== undefined && view.repairs === undefined)) {
    const reported = workerAttempts(first).findLast((attempt) => attempt.report !== undefined)?.report
    if (!reported) { worksWithoutReport++; continue }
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
    const byStatus = { succeeded: 0, failed: 0, running: 0 }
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

/** Each Worker that made an Attempt in the period, by its ref: how its Attempts ended, when it was unavailable, how long it took. */
function workersOf(views: WorkView[]): Report['workers'] {
  const by = new Map<string, { byStatus: Record<string, number>; unavailable: Record<string, number>; durations: number[]; attempts: number }>()
  for (const attempt of views.flatMap(workerAttempts)) {
    if (attempt.worker === undefined) continue
    const entry = by.get(attempt.worker) ?? { byStatus: {}, unavailable: {}, durations: [], attempts: 0 }
    entry.attempts++
    entry.byStatus[attempt.status] = (entry.byStatus[attempt.status] ?? 0) + 1
    if (attempt.unavailable !== undefined) entry.unavailable[attempt.unavailable] = (entry.unavailable[attempt.unavailable] ?? 0) + 1
    if (attempt.usage?.durationMs !== undefined) entry.durations.push(attempt.usage.durationMs)
    by.set(attempt.worker, entry)
  }
  return [...by].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([worker, { attempts, byStatus, unavailable, durations }]) => ({
    worker, attempts, byStatus, unavailable,
    ...(durations.length === 0 ? {} : { medianDurationMs: median(durations.sort((a, b) => a - b)) }),
  }))
}

/** The match of the admission key of a Schedule's Work: the name, the Firing and `/retry`. A replay is no Work of a Schedule. */
export const scheduleKey = (view: { replay?: string; key?: string }) => view.replay === undefined ? /^schedule\/([a-z0-9]+(?:-[a-z0-9]+)*)\/(0|[1-9][0-9]*)(\/retry)?$/.exec(view.key ?? '') : null

/** The statistics of the times from admission to a later moment, over the Works that have one. */
function timesFromAdmission(works: ReportWork[], moment: (work: ReportWork) => string | undefined) {
  const times = works.flatMap(work => { const at = moment(work); return at === undefined ? [] : [Date.parse(at) - Date.parse(work.admittedAt)] })
    .sort((a, b) => a - b)
  return { count: times.length, ...(times.length ? { medianMs: median(times), p95Ms: times[Math.ceil(times.length * 0.95) - 1]!, longestMs: times.at(-1)! } : {}) }
}

const durationsOf = (works: ReportWork[]) => timesFromAdmission(works, work => work.status === 'running' ? undefined : work.endedAt)

/** The providers of the Workers with which the Host does a step itself: they use no Account's quota. */
const HOST_PROVIDERS = new Set(['citations', 'engineering'])
const byHost = (worker: string | undefined) => worker !== undefined && HOST_PROVIDERS.has(providerOf(worker))

/** One entry for each Workflow of these Works, by ID: how many there are and what their Worker Attempts used. */
function workflowsOf(views: WorkView[]): Report['workflows'] {
  const byWorkflow = Map.groupBy(views, view => view.workflow.id)
  return [...byWorkflow.keys()].sort().map(workflow => {
    const works = byWorkflow.get(workflow)!
    return { workflow, works: works.length, ...spentOn(works.flatMap(workerAttempts).filter(attempt => !byHost(attempt.worker))) }
  })
}

function projectWorks(works: ReportWork[]) {
  const running = works.filter(work => work.status === 'running')
  const waiting = running.filter(work => !work.steps.some(step => step.attempts.some(attempt => attempt.status === 'running')))
  return { works: works.length, running: running.length, waiting: waiting.length, toFirstDispatch: timesFromAdmission(works, work => work.dispatchedAt) }
}

/** One entry for each Project of these Works, by name, and last the one of the Works that name none. */
function projectsOf(views: ReportWork[]): Report['projects'] {
  const byProject = Map.groupBy(views, view => view.project)
  return [...byProject.keys()].sort().map(project => {
    const works = byProject.get(project)!
    const attempts = works.flatMap(workerAttempts).filter(attempt => attempt.worker !== undefined && !byHost(attempt.worker))
    const providers = [...new Set(attempts.map(attempt => providerOf(attempt.worker!)))].sort()
    return {
      project: project ?? null,
      direct: projectWorks(works.filter(work => !scheduleKey(work))),
      scheduled: projectWorks(works.filter(work => scheduleKey(work))),
      providers: providers.map(provider => ({ provider, ...spentOn(attempts.filter(attempt => providerOf(attempt.worker!) === provider)) })),
    }
  })
}

function schedulesOf(input: ReportInput): Report['schedules'] {
  const byName = Map.groupBy(input.views.filter(work => scheduleKey(work)), work => scheduleKey(work)![1]!)
  /** Of every Work the Host holds: the retries by their key, and the newest Firing of each Schedule that has a first Work. */
  const retries = new Map<string, ReportWork>()
  const newest = new Map<string, bigint>()
  for (const work of input.all) {
    const key = scheduleKey(work)
    if (!key) continue
    if (key[3]) { retries.set(key[0], work); continue }
    const firing = BigInt(key[2]!)
    if (firing > (newest.get(key[1]!) ?? -1n)) newest.set(key[1]!, firing)
  }
  return [...byName.keys()].sort().map(name => {
    const members = byName.get(name)!
    const firsts = members.filter(work => !scheduleKey(work)![3])
    let questionsEnded = 0, firstFailures = 0, unanswered = 0, failedPendingQuestions = 0
    for (const first of firsts) {
      const retry = retries.get(`${first.key}/retry`)
      if (first.status === 'succeeded') questionsEnded++
      else if (first.status === 'failed' && (retry ? retry.status !== 'running' : (newest.get(name) ?? -1n) > BigInt(scheduleKey(first)![2]!))) {
        questionsEnded++
        firstFailures++
        if (!retry || retry.status === 'failed') unanswered++
      } else if (first.status === 'failed') failedPendingQuestions++
    }
    const failures: Record<string, number> = {}
    const otherSteps: Record<string, number> = {}
    for (const work of members.filter(work => work.status === 'failed')) {
      const kind = failureClass(work)
      failures[kind] = (failures[kind] ?? 0) + 1
      if (kind !== 'other') continue
      const step = work.endedBy ?? '(no failed step)'
      otherSteps[step] = (otherSteps[step] ?? 0) + 1
    }
    return { name, questionsEnded, firstFailures, unanswered, failedPendingQuestions, pendingQuestions: firsts.length - questionsEnded,
      retries: members.filter(work => scheduleKey(work)![3]).length,
      running: members.filter(work => work.status === 'running').length, duration: durationsOf(members), failures, otherSteps }
  })
}

/** The most bytes of the list of unknown pull requests, and the most characters of a reason once the list is cut. */
const UNKNOWN_BYTES = 64 * 1024
const UNKNOWN_REASON = 300

/**
 * The first entries of the list that have room. A client may refuse a field it does not know, so how many are left out is
 * said in the reason of the last entry; it is also what the counts of the states leave of `recorded`, less the entries shown.
 */
function cutUnknown(unknown: Report['pullRequests']['unknown']): Report['pullRequests']['unknown'] {
  const fitting = (entries: typeof unknown) => {
    let room = UNKNOWN_BYTES
    const end = entries.findIndex((entry) => (room -= Buffer.byteLength(JSON.stringify(entry))) < 0)
    return end === -1 ? entries.length : end
  }
  if (fitting(unknown) === unknown.length) return unknown
  // The cut may fall between the two halves of a character: the first half goes too.
  const cut = (reason: string) => `${reason.slice(0, UNKNOWN_REASON - 1).replace(/[\uD800-\uDBFF]$/, '')}…`
  const short = unknown.map((entry) => entry.reason.length <= UNKNOWN_REASON ? entry : { ...entry, reason: cut(entry.reason) })
  // At least one is shown: with its reason cut, an entry is far smaller than the room.
  const shown = short.slice(0, fitting(short))
  const omitted = unknown.length - shown.length
  const last = shown.at(-1)!
  return omitted === 0 ? shown : [...shown.slice(0, -1), { ...last, reason: `${last.reason}; ${omitted} more pull requests of unknown state are left out of this list` }]
}

export function report(input: ReportInput): Report {
  const replays = replaysOf(input.views.filter((view) => view.replay !== undefined))
  const { pullRequests } = input
  const views = input.views.filter((view) => view.replay === undefined)
  const byWorkflow: Record<string, number> = {}
  const byStatus = { succeeded: 0, failed: 0, running: 0 }
  for (const view of views) {
    byWorkflow[view.workflow.id] = (byWorkflow[view.workflow.id] ?? 0) + 1
    byStatus[view.status]++
  }

  // A group is the Work that opened a pull request and the repairs that name it; a review Work and a Work without a pull request are in none.
  const openers = views.filter(opensPullRequest)
  const repairsOf = Map.groupBy(input.all, (view) => view.repairs)
  const groups = openers.map((first) => ({ first, repairs: repairsOf.get(first.id) ?? [], state: pullRequests.get(first.id) }))

  const count = { open: 0, merged: 0, closed: 0, mergedWithoutRepair: 0, mergedRepairedInside: 0 }
  const unknown: Report['pullRequests']['unknown'] = []
  const accepted: ReturnType<typeof workerAttempts> = []
  const times: number[] = []
  for (const { first, repairs, state } of groups) {
    if (!state || state.state === 'unknown') {
      unknown.push({ work: first.id, ...(first.publication?.url === undefined ? {} : { url: first.publication.url }), reason: state?.state === 'unknown' ? state.reason : 'the pull request was not read' })
      continue
    }
    count[state.state]++
    if (state.state !== 'merged') continue
    if (repairs.length === 0) count[repairsInside(first) === 0 ? 'mergedWithoutRepair' : 'mergedRepairedInside']++
    accepted.push(...[first, ...repairs].flatMap(workerAttempts))
    times.push(Date.parse(state.mergedAt) - Date.parse(first.admittedAt))
  }
  times.sort((a, b) => a - b)

  const failures = new Map<string, Report['failures'][number]>()
  for (const view of views.filter((one) => one.status === 'failed')) {
    const kind = failureClass(view)
    const reason = kind === 'other' ? view.reason ?? 'no reason was recorded' : undefined
    const key = reason === undefined ? kind : `${kind} ${reason}`
    const group = failures.get(key)
    if (group) group.works.push(view.id)
    else failures.set(key, { class: kind, works: [view.id], ...(reason === undefined ? {} : { reason }) })
  }

  const repairWorks = groups.reduce((sum, group) => sum + group.repairs.length + repairsInside(group.first), 0)
  return {
    works: { total: views.length, byWorkflow, byStatus },
    pullRequests: { recorded: groups.length, ...count, repairWorks, repairsPerPullRequest: groups.length === 0 ? 0 : repairWorks / groups.length, unknown: cutUnknown(unknown) },
    acceptedOutcomes: { count: count.merged, ...spentOn(accepted) },
    criteria: criteriaOf(views),
    timeToMerge: { count: times.length, ...(times.length === 0 ? {} : { medianMs: median(times), longestMs: times.at(-1)! }) },
    failures: [...failures.values()],
    workers: workersOf(views),
    schedules: schedulesOf(input),
    scheduleDuration: durationsOf(input.views.filter(work => scheduleKey(work))),
    workflows: workflowsOf(views),
    projects: projectsOf(views),
    replays,
  }
}
