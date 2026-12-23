/**
 * The report over the Works of a period: a pure function of their views and the state of each recorded pull request.
 * Nothing it computes is stored.
 */
import type { Result, WorkView } from '@system/api'
import { providerOf } from './record.ts'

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

const workerAttempts = (view: WorkView) => view.steps.filter((step) => step.kind === 'worker').flatMap((step) => step.attempts)

/** What Attempts used, as their Runtimes reported it: a figure that was not reported is counted as such and not guessed. */
function spentOn(attempts: ReturnType<typeof workerAttempts>) {
  const spent = { inputTokens: 0, outputTokens: 0, costUsd: 0, durationMs: 0, attempts: 0, attemptsWithoutUsage: 0, attemptsWithoutCost: 0 }
  for (const attempt of attempts) {
    spent.attempts++
    if (!attempt.usage) { spent.attemptsWithoutUsage++; continue }
    spent.inputTokens += attempt.usage.inputTokens ?? 0
    spent.outputTokens += attempt.usage.outputTokens ?? 0
    if (attempt.usage.costUsd === undefined) spent.attemptsWithoutCost++
    spent.costUsd += attempt.usage.costUsd ?? 0
    spent.durationMs += attempt.usage.durationMs ?? 0
  }
  return spent
}

/** Why a failed Work failed, taken from the structure of its record and not from the words of its reason. */
export function failureClass(view: WorkView): Exclude<Report['failures'][number]['class'], never> {
  const failed = view.steps.find((step) => step.state === 'failed')
  const last = failed?.attempts.at(-1)
  if (last?.status === 'lost') return 'attempt-lost'
  if (failed?.kind === 'check') return view.check?.verdict === 'fail' ? 'check-failed' : 'check-no-verdict'
  if (failed && last?.report?.criteria.some((criterion) => criterion.status !== 'met')) return 'criterion-not-met'
  if (failed) return 'other'
  if (view.steps.some((step) => step.state === 'pending' && step.kind === 'worker')) return 'no-worker'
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
  const labels = [...new Set(replays.map((view) => view.replay!))].sort()
  return labels.map((label) => {
    const works = replays.filter((view) => view.replay === label)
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

function projectWorks(works: ReportWork[]) {
  const running = works.filter(work => work.status === 'running')
  const waiting = running.filter(work => !work.steps.some(step => step.attempts.some(attempt => attempt.status === 'running')))
  return { works: works.length, running: running.length, waiting: waiting.length, toFirstDispatch: timesFromAdmission(works, work => work.dispatchedAt) }
}

/** One entry for each Project of these Works, by name, and last the one of the Works that name none. */
function projectsOf(views: ReportWork[]): Report['projects'] {
  const names = [...new Set(views.map(view => view.project))].sort()
  return names.map(project => {
    const works = views.filter(view => view.project === project)
    const attempts = works.flatMap(workerAttempts).filter(attempt => attempt.worker !== undefined && !HOST_PROVIDERS.has(providerOf(attempt.worker)))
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
  const works = input.views.filter(work => scheduleKey(work))
  return [...new Set(works.map(work => scheduleKey(work)![1]!))].sort().map(name => {
    const members = works.filter(work => scheduleKey(work)![1] === name)
    const firsts = members.filter(work => !scheduleKey(work)![3])
    let questionsEnded = 0, firstFailures = 0, unanswered = 0, failedPendingQuestions = 0
    for (const first of firsts) {
      const retry = input.all.find(work => work.replay === undefined && work.key === `${first.key}/retry`)
      if (first.status === 'succeeded') questionsEnded++
      else if (first.status === 'failed' && (retry ? retry.status !== 'running' : input.all.some(work => {
        const key = scheduleKey(work)
        return key && key[1] === name && !key[3] && BigInt(key[2]!) > BigInt(scheduleKey(first)![2]!)
      }))) {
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
  const groups = openers.map((first) => ({ first, repairs: input.all.filter((view) => view.repairs === first.id), state: pullRequests.get(first.id) }))

  const count = { open: 0, closed: 0, merged: 0, mergedWithoutRepair: 0 }
  const unknown: Report['pullRequests']['unknown'] = []
  const accepted: ReturnType<typeof workerAttempts> = []
  let merged = 0
  const times: number[] = []
  for (const { first, repairs, state } of groups) {
    if (!state || state.state === 'unknown') {
      unknown.push({ work: first.id, ...(first.publication?.url === undefined ? {} : { url: first.publication.url }), reason: state?.state === 'unknown' ? state.reason : 'the pull request was not read' })
      continue
    }
    count[state.state]++
    if (state.state !== 'merged') continue
    if (repairs.length === 0) count.mergedWithoutRepair++
    merged++
    accepted.push(...[first, ...repairs].flatMap(workerAttempts))
    times.push(Date.parse(state.mergedAt) - Date.parse(first.admittedAt))
  }
  times.sort((a, b) => a - b)

  const criteria = criteriaOf(views)

  const failures: Report['failures'] = []
  for (const view of views.filter((one) => one.status === 'failed')) {
    const kind = failureClass(view)
    const reason = kind === 'other' ? view.reason ?? 'no reason was recorded' : undefined
    const group = failures.find((one) => one.class === kind && one.reason === reason)
    if (group) group.works.push(view.id)
    else failures.push({ class: kind, works: [view.id], ...(reason === undefined ? {} : { reason }) })
  }

  const recorded = groups.length
  const repairWorks = groups.reduce((sum, group) => sum + group.repairs.length, 0)
  return {
    works: { total: views.length, byWorkflow, byStatus },
    pullRequests: { recorded, open: count.open, merged: count.merged, closed: count.closed, mergedWithoutRepair: count.mergedWithoutRepair, repairWorks, repairsPerPullRequest: recorded === 0 ? 0 : repairWorks / recorded, unknown },
    acceptedOutcomes: { count: merged, ...spentOn(accepted) },
    criteria,
    timeToMerge: { count: times.length, ...(times.length === 0 ? {} : { medianMs: median(times), longestMs: times.at(-1)! }) },
    failures,
    workers: workersOf(views),
    schedules: schedulesOf(input),
    scheduleDuration: durationsOf(input.views.filter(work => scheduleKey(work))),
    projects: projectsOf(views),
    replays,
  }
}
