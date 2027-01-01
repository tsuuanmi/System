/** One Work as the dialog of its task shows it: its steps, their Attempts, and what they took and cost. */
import type { Result } from '@system/api'
import { cut, short } from './text.ts'

/** An Attempt that the Host cannot tell has ended, as it names it in what a Work waits for. */
export const UNSTOPPED = /Attempt (\S+) of (?:an earlier Host|a cancelled Work) is not confirmed stopped/

/**
 * The runtimes whose Workers are programs of the Host, not Accounts. `engineering` is none of this release: it is here for
 * the Works of that Workflow that a Host has stored.
 */
export const PROGRAMS = ['citations', 'operations', 'engineering']

/** The most Attempts of a step, and criteria of a report or verdicts of a reader, that a dialog holds; the newest Attempts stay. */
const ATTEMPTS = 20
const CRITERIA = 50
const stands = ({ status }: { status: string }) => status === 'met' || status === 'check'

/** The words of a reader in the order in which they are kept: `unknown` decides nothing. */
const WORDS = ['not-met', 'met', 'unknown']

type Attempt = Result<'work.show'>['steps'][number]['attempts'][number]
const isProgram = ({ worker }: Attempt) => worker !== undefined && PROGRAMS.includes(worker.split('/')[0]!)

/**
 * How long an Attempt ran: what its Worker reported, else from its beginning to its end. When a lost one stopped is not
 * known: its end is when that was found.
 */
const ranFor = ({ status, usage, startedAt, endedAt }: Attempt) =>
  usage?.durationMs ?? (startedAt === undefined || endedAt === undefined || status === 'lost' ? undefined : Date.parse(endedAt) - Date.parse(startedAt))

/** What a reader said of the criteria, cut as a report is; without `verdicts` where the text of the review could not be read. */
const readOf = ({ commit, verdicts, omitted = 0 }: NonNullable<Attempt['reading']>) => ({
  commit,
  verdicts: verdicts
    ?.toSorted((a, b) => WORDS.indexOf(a.word) - WORDS.indexOf(b.word))
    .slice(0, CRITERIA)
    .map(({ label, word, evidence }) => ({ label, word, evidence: cut(evidence, 4000) })),
  left: Math.max(0, (verdicts?.length ?? 0) - CRITERIA) + omitted || undefined,
})

/** The sum of the figures that are there, none when there is none. */
const sum = (figures: (number | undefined)[]) => figures.reduce((all, one) => (one === undefined ? all : (all ?? 0) + one), undefined)

/**
 * The time and cost of a step, all its Attempts together, and how many that ended lack a time (`untimed`) or, of those of
 * a Worker, a cost (`uncosted`).
 */
function sumsOf({ kind, attempts }: Result<'work.show'>['steps'][number], timeOf: typeof ranFor) {
  const ended = attempts.filter(({ status }) => status !== 'running')
  const ran = ended.map(timeOf)
  const costs = ended.flatMap((one) => (kind === 'check' || isProgram(one) ? [] : [one.usage?.costUsd]))
  const lacking = (figures: (number | undefined)[]) => figures.filter((one) => one === undefined).length || undefined
  return { ms: sum(ran), untimed: lacking(ran), costUsd: sum(costs), uncosted: lacking(costs) }
}

/** What the Task of a change asks for: its goal, and each criterion by its ID. */
export interface Asked {
  goal: string
  needs: Record<string, string>
}

/**
 * One Work of a task, as its dialog shows it, with its long texts cut. A time that `work.show` does not give is absent.
 * A running Attempt that is in `unconfirmed`, or that the Work waits for as not confirmed stopped, does not read as
 * running.
 */
export function detail(work: Result<'work.show'>, title?: string, unconfirmed: string[] = [], asked?: Asked) {
  const { id, status, workflow, publication, check } = work
  const stopping = new Set([...unconfirmed, UNSTOPPED.exec(work.waiting ?? '')?.[1]])
  const tried = publication?.attempts ?? []
  const last = tried.at(-1)
  const url = publication?.url
  // The Host gives the Verdict of the newest Check alone, which tells how long that one ran where the Host does not give the
  // times.
  const judged = work.steps
    .flatMap((step) => (step.kind === 'check' ? step.attempts : []))
    .findLast((one) => one.status === (check?.verdict === 'pass' ? 'succeeded' : 'failed'))
  const timeOf = (one: Attempt) => ranFor(one) ?? (one === judged ? check?.durationMs : undefined)
  return {
    id,
    status,
    workflow: workflow.id,
    title: short(title, 300),
    asked,
    repairs: work.repairs,
    reviews: work.reviews?.work,
    admittedAt: work.admittedAt,
    // What a Work publishes for its steps comes before its end, unless it is the last event of the record. Without a step
    // it comes after the end, and only the first try comes right after it.
    took:
      status === 'running' || (last?.step === undefined ? tried.length > 1 : last.at === work.updatedAt)
        ? undefined
        : Date.parse(work.updatedAt) - Date.parse(work.admittedAt),
    reason: short(work.reason),
    waiting: status === 'running' ? short(work.waiting) : undefined,
    pr: publication?.number ?? work.reviews?.number,
    published: url === undefined ? undefined : { number: publication!.number, url },
    notPublished: last?.outcome === 'failed' ? short(last.reason ?? 'no reason was given') : undefined,
    steps: work.steps.map((step) => ({
      id: step.id,
      kind: step.kind,
      state: step.state,
      reason: short(step.reason),
      tries: step.attempts.length,
      ...sumsOf(step, timeOf),
      earlier: Math.max(0, step.attempts.length - ATTEMPTS) || undefined,
      attempts: step.attempts.slice(-ATTEMPTS).map((attempt) => {
        const { id, status, worker, model, reason, unavailable, usage, report, reading, summary, startedAt, endedAt } = attempt
        return {
          status: status === 'running' && stopping.has(id) ? 'not confirmed stopped' : status,
          worker,
          program: isProgram(attempt) || undefined,
          model,
          unavailable,
          reason: short(reason),
          said: short(summary, 4000),
          startedAt,
          endedAt,
          ms: timeOf(attempt),
          costUsd: usage?.costUsd,
          inputTokens: usage?.inputTokens,
          cacheReadTokens: usage?.cacheReadTokens,
          outputTokens: usage?.outputTokens,
          // Those that are not met first, so that none of them is left out for one that is.
          criteria: report?.criteria
            .toSorted((a, b) => Number(stands(a)) - Number(stands(b)))
            .slice(0, CRITERIA)
            .map((one) => ({ id: cut(one.id, 100), status: one.status, evidence: cut(one.evidence, 4000) })),
          criteriaLeft: Math.max(0, (report?.criteria.length ?? 0) - CRITERIA) || undefined,
          reading: reading && readOf(reading),
        }
      }),
    })),
  }
}
export type Work = ReturnType<typeof detail>
