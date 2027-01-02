/**
 * A Work that the Host asks to think, for a judgement, a report or the first outlines of a direction: what is remembered of it, and how
 * it is asked for again. Its caller makes the Task, checks the answer and holds the state.
 */
import { z } from 'zod'
import { stepKeyOf, textsOf } from './question.ts'
import type { Host } from './rounds.ts'

/** How often it is asked for in a row, and how long it then waits until it is asked for again. */
const IN_A_ROW = 2
const AGAIN_MS = 24 * 3_600_000

/** A Work that is asked to think, again until an answer is taken. */
export interface Trying {
  /** Which one it is. */
  try: number
  key?: string
  task?: Record<string, unknown>
  /** Where it runs: what a second submission has to repeat. */
  repository?: string
  commit?: string
  work?: string
  /** Why the last answer was not taken. */
  why?: string
  /** When the last try of a row was refused. */
  failed?: string
  /** How many answers were refused, where that and no time ends the asking. */
  refused?: number
  /** Why the last of these was: `why` can be of a Work after it that gave none. */
  refusal?: string
}
const text = z.string()
const time = text.refine((value) => !Number.isNaN(Date.parse(value)))
/** The form of what is remembered. */
export const trying = z.looseObject({
  try: z.int().positive(),
  key: text.optional(),
  task: z.record(text, z.unknown()).optional(),
  repository: text.optional(),
  commit: text.optional(),
  work: text.optional(),
  why: text.optional(),
  failed: time.optional(),
  refused: z.int().nonnegative().optional(),
  refusal: text.optional(),
})

/** Why the last answer was refused, and when it is asked for again. */
export const laterOf = ({ why, failed }: Trying, sooner = '') =>
  `${why}; it is asked for again ${sooner}from ${new Date(Date.parse(failed!) + AGAIN_MS).toISOString().slice(0, 16)}Z on`
/** The time as the files have it, in UTC. */
export const timeOf = (host: Pick<Host, 'now'>) => `${new Date(host.now()).toISOString().slice(0, 19)}Z`

/** Who asks. `topic` stands in the key and on the Work, `isPrivate` tells what no Task may hold, and `keep` writes the state. */
interface Asker {
  host: Host
  project: string
  topic: string
  isPrivate(text: string): boolean
  keep(): void
}

/**
 * Has a Work think, one step a look, and carries its answer out: `true` once that was done, else why it stands still, or nothing while
 * the Work runs. An answer that is refused is asked for once more with the reason, and later in a new row. With `until` two answers that
 * were refused are the last ones, however many Works between them gave none.
 */
export async function think<T extends Trying>(
  one: T | undefined,
  of: {
    /** What it is called, in a reason. */
    name: string
    /** The name of the step in the key of its Works. */
    step: string
    /** Remembers it in the state. */
    put(one: T): void
    /** What a new row starts from. */
    begin(): Promise<Omit<T, 'try'>>
    /** Its Task; `why` of it is why the last answer was not taken, and `task` the Task of that one. */
    task(one: T): Record<string, unknown> | Promise<Record<string, unknown>>
    /** Carries the answer out, or says why it is not taken. */
    take(one: T, work: string, answer: string): string | undefined
    rests(why: string): string
    /** Whether a row that failed is over, whatever the time, and how that is told. */
    isOver?(one: T): boolean
    sooner?: string
    /** When it is asked for again after two refused answers, where that is no matter of time: then `isOver` alone says so. */
    until?: string
  },
  { host, project, topic, isPrivate, keep }: Asker,
): Promise<true | string | undefined> {
  // A row that failed and has no count rests.
  const isLast = (one: T) => of.until !== undefined && (one.refused ?? IN_A_ROW) >= IN_A_ROW
  const left = (one: T) =>
    of.rests(isLast(one) ? `${one.why}; it is asked for again ${of.until}` : laterOf(one, of.until === undefined ? of.sooner : `${of.until}, or `))
  if (one?.failed !== undefined && !of.isOver?.(one)) {
    if (isLast(one) || host.now() < Date.parse(one.failed) + AGAIN_MS) return left(one)
  }
  if (one?.work !== undefined && one.failed === undefined) {
    const { work: id } = one
    const work = await host.work(id)
    if (work?.status === 'running') return undefined
    if (work) {
      const isDone = work.status === 'succeeded'
      const answer = isDone && work.result !== undefined ? await host.text(work.result) : ''
      if (answer === undefined) return of.rests(`the answer of the ${of.name} cannot be read`)
      const why = isDone ? of.take(one, id, answer) : `${id} không xong`
      if (why === undefined) return true
      const { key: _, repository: __, commit: ___, work: ____, ...rest } = one
      // Where a try has no count, it counts as refused.
      const isAnswered = isDone && work.result !== undefined
      const refused = (one.refused ?? (one.why === undefined ? 0 : 1)) + (isAnswered ? 1 : 0)
      one = { ...rest, why, ...(of.until === undefined ? {} : { refused, ...(isAnswered ? { refusal: why } : {}) }) } as T
      of.put(one)
      if (one.try % IN_A_ROW === 0 || (of.until !== undefined && isLast(one))) {
        delete one.task
        one.failed = timeOf(host)
        keep()
        return left(one)
      }
      one.try++
    }
    // A Host that holds no such Work never had the answer: it is asked for by the same key.
    else delete one.work
  }
  // One whose receipt never came is asked for as it is, unless it holds what became private since. That cannot be told where a file cannot be read.
  if (one?.repository === undefined || one.commit === undefined || one.failed !== undefined || isPrivate(textsOf(one.task!))) {
    const place = await host.place()
    if ('missing' in place) return of.rests(place.missing)
    // One that the Host did not take is asked for as it is, unless it holds what became private since.
    if (one?.key !== undefined && one.failed === undefined && !isPrivate(textsOf(one.task!))) Object.assign(one, place)
    else {
      const next: T = one !== undefined && one.failed === undefined ? one : ({ try: (one?.try ?? 0) + 1, ...(await of.begin()) } as T)
      const task = await of.task(next)
      one = { ...next, key: stepKeyOf(project, topic, of.step, next.try, task), task, ...place }
      of.put(one)
    }
  }
  // The request is on disk before the Work is asked for.
  keep()
  const { key, task, repository, commit } = one as Required<Trying>
  const receipt = await host.judge({ key, topic, repository, commit, task })
  if ('refused' in receipt) {
    // None was admitted, so it may be asked for at the place that the settings name by then.
    delete one.repository
    keep()
    return of.rests(`the Host did not take the ${of.name}: ${receipt.refused}`)
  }
  one.work = receipt.work
  keep()
  return undefined
}
