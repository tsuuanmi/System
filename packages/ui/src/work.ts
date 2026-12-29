/** One Work as the dialog of its task shows it: its steps, their Attempts, and what they took and cost. */
import type { Result } from '@system/api'
import { currentName, isProgram, currentNames } from '@system/work/names'
import { cut, short } from './text.ts'

/** An Attempt that the Host cannot tell has ended, as it names it in what a Work waits for. */
export const UNSTOPPED = /Attempt (\S+) of (?:an earlier Host|a cancelled Work) is not confirmed stopped/

/** The most Attempts of a step and criteria of a report that a dialog holds; the newest Attempts stay. */
const ATTEMPTS = 20
const CRITERIA = 50

type Attempt = Result<'work.show'>['steps'][number]['attempts'][number]
const byProgram = ({ worker }: Attempt) => worker !== undefined && isProgram(worker)

/**
 * How long an Attempt ran: what its Worker reported, else from its beginning to its end. When a lost one stopped is not
 * known: its end is when that was found.
 */
const ranFor = ({ status, usage, startedAt, endedAt }: Attempt) =>
  usage?.durationMs ?? (startedAt === undefined || endedAt === undefined || status === 'lost' ? undefined : Date.parse(endedAt) - Date.parse(startedAt))

/** A recorded reason or what a Work waits for, cut, with the names of now. */
const said = (text: string | undefined) => short(text && currentNames(text))

/** The sum of the figures that are there, none when there is none. */
const sum = (figures: (number | undefined)[]) => figures.reduce((all, one) => (one === undefined ? all : (all ?? 0) + one), undefined)

/**
 * The time and cost of a step, all its Attempts together, and how many that ended lack a time (`untimed`) or, of those of
 * a Worker, a cost (`uncosted`).
 */
function sumsOf({ kind, attempts }: Result<'work.show'>['steps'][number], timeOf: typeof ranFor) {
  const ended = attempts.filter(({ status }) => status !== 'running')
  const ran = ended.map(timeOf)
  const costs = ended.flatMap((one) => (kind === 'check' || byProgram(one) ? [] : [one.usage?.costUsd]))
  const lacking = (figures: (number | undefined)[]) => figures.filter((one) => one === undefined).length || undefined
  return { ms: sum(ran), untimed: lacking(ran), costUsd: sum(costs), uncosted: lacking(costs) }
}

/**
 * One Work of a task, as its dialog shows it, with its long texts cut. A time that `work.show` does not give is absent.
 * A running Attempt that is in `unconfirmed`, or that the Work waits for as not confirmed stopped, does not read as
 * running.
 */
export function detail(work: Result<'work.show'>, title?: string, unconfirmed: string[] = []) {
  const { id, status, workflow, publication, check } = work
  const stopping = new Set([...unconfirmed, UNSTOPPED.exec(work.waiting ?? '')?.[1]])
  const tried = publication?.attempts ?? []
  const last = tried.at(-1)
  const url = publication?.url
  const comment = publication?.comment
  // The Host gives the Verdict of the newest Check alone, which tells how long that one ran where the Host does not give the
  // times.
  const judged = work.steps
    .flatMap((step) => (step.kind === 'check' ? step.attempts : []))
    .findLast((one) => one.status === (check?.verdict === 'pass' ? 'succeeded' : 'failed'))
  const timeOf = (one: Attempt) => ranFor(one) ?? (one === judged ? check?.durationMs : undefined)
  const steps = work.steps.map((step) => ({ step, sums: sumsOf(step, timeOf) }))
  return {
    id,
    status,
    workflow: currentName(workflow.id),
    title: short(title, 300),
    repairs: work.repairs,
    reviews: work.reviews?.work,
    admittedAt: work.admittedAt,
    // What a Work publishes for its steps comes before its end, unless it is the last event of the record. Without a step
    // it comes after the end, and only the first try comes right after it.
    took:
      status === 'running' || (last?.step === undefined ? tried.length > 1 : last.at === work.updatedAt)
        ? undefined
        : Date.parse(work.updatedAt) - Date.parse(work.admittedAt),
    reason: said(work.reason),
    waiting: status === 'running' ? said(work.waiting) : undefined,
    total: { ms: sum(steps.map(({ sums }) => sums.ms)), costUsd: sum(steps.map(({ sums }) => sums.costUsd)) },
    pr: publication?.number ?? work.reviews?.number,
    published: url || comment ? { number: publication!.number, url, comment } : undefined,
    notPublished: last?.outcome === 'failed' ? short(last.reason ?? 'no reason was given') : undefined,
    steps: steps.map(({ step, sums }) => ({
      id: step.id,
      kind: step.kind,
      state: step.state,
      reason: said(step.reason),
      tries: step.attempts.length,
      ...sums,
      earlier: Math.max(0, step.attempts.length - ATTEMPTS) || undefined,
      attempts: step.attempts.slice(-ATTEMPTS).map((attempt) => {
        const { id, status, worker, model, reason, unavailable, usage, report, startedAt, endedAt } = attempt
        return {
          status: status === 'running' && stopping.has(id) ? 'not confirmed stopped' : status,
          worker: worker && currentName(worker),
          program: byProgram(attempt) || undefined,
          model,
          unavailable,
          reason: said(reason),
          startedAt,
          endedAt,
          ms: timeOf(attempt),
          costUsd: usage?.costUsd,
          inputTokens: usage?.inputTokens,
          cacheReadTokens: usage?.cacheReadTokens,
          outputTokens: usage?.outputTokens,
          criteria: report?.criteria.slice(0, CRITERIA).map((one) => ({ id: cut(one.id, 100), status: one.status, evidence: cut(one.evidence, 1500) })),
          criteriaLeft: Math.max(0, (report?.criteria.length ?? 0) - CRITERIA) || undefined,
        }
      }),
    })),
  }
}
export type Work = ReturnType<typeof detail>
