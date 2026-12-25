/** One run of a finding: the limits, what the Works of a run say, and what to do next. It reads nothing and asks nobody. */
import { posix } from 'node:path'
import type { Params, WorkView } from '@system/api'
import { evidenceOf } from '@system/gate/rule'
import { failureClass, providerOf, taskErrors, workflows } from '@system/work'
import { z } from 'zod'

// The limits of the findings loop, as ADR-0003 sets them under "The findings loop". A change of one is a change of that decision.
export const OPEN_RUNS = 3
const REPAIRS = 2
const CHECKS = 4
/** How often a pull request that could not be opened or brought up to date is tried, by the Host itself or for a run. */
const PUBLICATIONS = 3

/** The longest answer of a check that is read, in characters: a usual one has less than 20000. */
const ANSWER_LENGTH = 30_000
/** The longest Task of a repair, in characters: the Host posts it with what the Worker says of the repair, and the git host takes 65536. */
const REPAIR_LENGTH = 50_000
/** The longest Task of a change. That of a repair repeats most of it, and has room for a review besides. */
const CHANGE_LENGTH = 40_000
const REASON_LENGTH = 1000
export const cut = (text: string, length = REASON_LENGTH): string => (text.length > length ? `${text.slice(0, Math.max(length - 1, 0)).replace(/[\uD800-\uDBFF]$/, '')}…` : text)

/** What the Works of a run cannot tell. A field this release does not know is kept. */
export const runSchema = z.looseObject({
  id: z.string(), finding: z.string(), project: z.string(), task: z.record(z.string(), z.unknown()), proposedBy: z.string().optional(), began: z.string(),
  ended: z.looseObject({ at: z.string(), state: z.enum(['merged', 'closed', 'stopped']), reason: z.string() }).optional(),
})
export type Run = z.infer<typeof runSchema>

export const KINDS = ['check', 'change', 'review', 'repair'] as const
export type Kind = (typeof KINDS)[number]
export type StepName = `${Kind}-${number}`

/** What of the Work of a step decides; `text` is its answer. */
export interface Step {
  work: string
  status: WorkView['status']
  reason?: string | undefined
  /** It failed for want of a Worker, which says nothing about the Task. */
  unserved?: boolean
  provider?: string | undefined
  text?: string | undefined
  candidate?: string | undefined
  /** The commit a review read. */
  head?: string | undefined
  published?: { outcome: string; reason?: string | undefined }[]
}

/** The programs that check citations and engineering cases answer for no provider. */
const PROGRAM = /^(?:citations|engineering)\//
export function providerOfWork(view: WorkView): string | undefined {
  const worker = view.steps.flatMap((step) => step.attempts).findLast(({ status, worker }) => status === 'succeeded' && worker !== undefined && !PROGRAM.test(worker))?.worker
  return worker === undefined ? undefined : providerOf(worker)
}

export function stepOf(view: WorkView, text?: string): Step {
  const stopped = view.steps.findLast((step) => step.state === 'failed')?.attempts.at(-1)?.status === 'cancelled'
  return {
    work: view.id, status: view.status, reason: view.reason, text,
    unserved: view.status === 'failed' && (stopped || ['no-worker', 'attempt-lost'].includes(failureClass(view))),
    provider: providerOfWork(view), candidate: view.candidate?.commit, head: view.reviews?.head, published: view.publication?.attempts ?? [],
  }
}

const criterion = z.object({ id: z.string(), requirement: z.string() })
const said = z.object({ verdict: z.string(), reason: z.string() })
const written = z.string().regex(/\S/, 'empty')
const found = said.extend({
  reason: written,
  passage: written,
  files: z.array(z.string().min(1).transform((path) => posix.normalize(path)).refine((path) => !/^(?:\/|\.\.?(?:\/|$))/.test(path), 'not a path in the repository')).min(1).max(100),
  task: z.object({ title: z.string(), goal: z.string(), context: z.string().default(''), constraints: z.array(z.string()).default([]), acceptance: z.array(criterion).min(1) }),
})
type Answer = z.infer<typeof found>

/** The block marked json that ends the text of a check; a verdict other than "go" needs no more than its reason. */
function answerOf(text: string): Answer | z.infer<typeof said> {
  if (text.length > ANSWER_LENGTH) throw new Error(`it has ${text.length} characters, and at most ${ANSWER_LENGTH} are read`)
  const lines = text.trimEnd().split('\n').map((line) => line.trim())
  const from = lines.lastIndexOf('```json')
  if (from < 0 || lines.at(-1) !== '```') throw new Error('it does not end with a fenced block marked json')
  const value: unknown = JSON.parse(lines.slice(from + 1, -1).join('\n'))
  const answer = said.parse(value)
  return answer.verdict === 'go' ? found.parse(value) : answer
}

const ANSWER = [
  `Your whole answer has at most ${ANSWER_LENGTH} characters: a longer one is not read.`,
  'End your answer, after every other section, with one fenced block marked json that holds one object and nothing else:',
  '{"verdict", "reason", "passage", "files": [...], "task": {"title", "goal", "context", "constraints": [...], "acceptance": [{"id", "requirement"}]}}.',
  'verdict is "go" only when you show the gap in this checkout with its file and line, and there is one failed Work of the Host\'s record, a recorded act that the operator had to do by hand, or the answer of a research Work that names the gap, with a number of the Host\'s record from before the change, the way to read it again and the value that counts as better. The change must also touch nothing that is always asked of the operator, no permission and no code that runs or contains the Check.',
  'A file that another open pull request changes is no reason against "go": the run waits for that pull request. Any other word ends the run, and then verdict and reason are enough.',
  'passage is the file, the line and the code that show the gap. files names every file the change writes, by its path in the repository, tests and documents included.',
  'task is the Task of the change, which quotes no web page. A large change may be made in parts that are each useful: then task is the Task of the first part, and reason says what is left.',
].join('\n')

/** The Task a run was started with, with the form of the answer. */
export const checkTask = (task: Run['task']): Run['task'] => ({ ...task, constraints: [...(Array.isArray(task.constraints) ? task.constraints : []), ANSWER] })

/** Every text of an answer, made fit to publish. After the JSON is read: an escaped quote or line break would hide what to take out. */
const cleaned = (answer: Answer, clean: (text: string) => string): Answer =>
  JSON.parse(JSON.stringify(answer), (_key, value: unknown) => (typeof value === 'string' ? clean(value) : value)) as Answer

const REPRODUCED = { id: 'reproduced', requirement: 'A test fails for the cause the finding names: it was seen failing before the change, for that reason, and passes with it.' }
const rules = ({ files }: Answer): string[] => [
  `Write only these files, and a document that has to follow the change: ${files.join(', ')}.`,
]
const origin = (run: Run, check: string, { reason, passage }: Answer): string =>
  `System makes this change for the finding ${run.finding}, in the run ${run.id}. The check is Work ${check}${run.proposedBy === undefined ? '' : `, and Work ${run.proposedBy} proposed the finding`}.\nEvidence: ${reason}\nPassage: ${passage}`

const changeTask = (run: Run, check: string, answer: Answer) => ({
  title: answer.task.title, goal: answer.task.goal,
  context: `${origin(run, check, answer)}\n\n${answer.task.context}`.trimEnd(),
  constraints: [...answer.task.constraints, ...rules(answer)],
  acceptance: [REPRODUCED, ...answer.task.acceptance.filter(({ id }) => id !== REPRODUCED.id)],
})

/** `said` is what the review found, fit to publish. */
function repairTask(run: Run, check: string, answer: Answer, change: string, review: string, said: string) {
  const { title, constraints } = changeTask(run, check, answer)
  const holding = (text: string, goal = `Close every important finding of the review ${review}, which the context holds.`) => ({
    title: `Repair: ${title}`,
    goal,
    context: `${origin(run, check, answer)}\n\nThe review:\n\n${text}`,
    constraints,
    repairs: change,
    acceptance: [REPRODUCED, { id: 'findings-closed', requirement: 'Each important finding of the review that the context holds is closed, and the evidence says by what.' }],
  })
  if (said.length <= REPAIR_LENGTH - JSON.stringify(holding('')).length) return holding(said)
  // Its findings can stand anywhere, and its last line counts them.
  const goal = `Close every important finding of the review ${review} that the context shows. It holds the beginning and the end of that review: its middle is left out, and its last line says how many important findings it names.`
  const note = (count: number) => `\n\n[${count} characters of the middle are left out here, because the review is too long for a comment: Work ${review} holds the whole.]\n\n`
  const half = Math.floor((REPAIR_LENGTH - JSON.stringify(holding(note(said.length), goal)).length) / 2)
  const first = said.slice(0, half).replace(/[\uD800-\uDBFF]$/, '')
  const last = said.slice(-half).replace(/^[\uDC00-\uDFFF]/, '')
  return holding(first + note(said.length - first.length - last.length) + last, goal)
}

type Request = Pick<Params<'work.submit'>, 'workflow' | 'task' | 'tier'>
export type Move =
  | { kind: 'wait'; reason?: string }
  /** What is judged before the Work is submitted: the files that are `expected`, or the whole change of the commit `made`. */
  | { kind: 'submit'; step: StepName; request: Request; expected?: string[]; made?: string }
  | { kind: 'publish'; work: string; reason: string }
  | { kind: 'ready' }
  | { kind: 'stop'; reason: string }

/**
 * What to do next for a run that has not ended. `clean` takes out of a text of a Work what must not be published: the Host
 * posts the Task of a change or a repair as it is written. `proposer` is the provider that proposed the finding.
 */
export function next(run: Run, stepAt: (step: StepName) => Step | undefined, clean: (work: string, text: string) => string, proposer?: string): Move {
  const asked = { check: 0, change: 0, review: 0, repair: 0 }
  const stop = (reason: string): Move => ({ kind: 'stop', reason })
  /** The Work of the next step of a kind once it succeeded, or what to do before that. */
  const ask = (kind: Kind, what: Omit<Extract<Move, { kind: 'submit' }>, 'kind' | 'step'>): Step | Move => {
    let lost = ''
    for (let again = false; ; again = true) {
      if (kind === 'check' && asked.check === CHECKS) return stop(`${CHECKS} checks were asked, and ${lost || `none that says go is by another provider than ${proposer ?? 'the proposer'}`}`)
      const name: StepName = `${kind}-${++asked[kind]}`
      const step = stepAt(name)
      if (!step) return { kind: 'submit', step: name, ...what }
      if (step.status === 'running') return { kind: 'wait' }
      if (step.status === 'succeeded') return step
      lost = `the Work ${step.work} of ${name} failed: ${step.reason ?? 'no reason was recorded'}`
      if (!step.unserved || again) return stop(lost)
    }
  }

  let check: Step | Move
  let answer: ReturnType<typeof answerOf>
  do {
    check = ask('check', { request: { workflow: 'investigate', task: checkTask(run.task) } })
    if ('kind' in check) return check
    try {
      answer = answerOf(check.text ?? '')
    } catch (error) {
      return stop(`the answer of the check ${check.work} cannot be read: ${error instanceof z.ZodError ? z.prettifyError(error) : (error as Error).message}`)
    }
    if (!('files' in answer)) return stop(`the check ${check.work} says ${answer.verdict}: ${answer.reason}`)
  } while (proposer !== undefined && check.provider === proposer)

  const { work } = check
  const safe = cleaned(answer, (text) => clean(work, text))
  const task = changeTask(run, work, safe)
  const wrong = taskErrors(task, workflows.development!.task)
  if (wrong.length) return stop(`the answer of the check ${check.work} cannot be read: its Task does not fit development: ${wrong.join('; ')}`)
  const change = ask('change', { request: { workflow: 'development', tier: 'frontier', task }, expected: answer.files })
  const { length } = JSON.stringify(task)
  if ('kind' in change && change.kind === 'submit' && length > CHANGE_LENGTH) return stop(`the Task of the change that the check ${check.work} wrote has ${length} characters once it is fit to publish, and at most ${CHANGE_LENGTH} are submitted`)
  if ('kind' in change) return change

  let newest = change
  let earlier = ''
  for (let repairs = 0; ; repairs++) {
    const tries = newest.published ?? []
    const last = tries.at(-1)
    if (!last) return { kind: 'wait', reason: `the Host has not yet recorded a try to publish Work ${newest.work}` }
    if (last.outcome === 'failed') {
      const reason = `the change of Work ${newest.work} is not on its pull request: ${last.reason ?? 'no reason was recorded'}`
      return tries.length >= PUBLICATIONS ? stop(reason) : { kind: 'publish', work: newest.work, reason }
    }
    const review: Step | Move = ask('review', {
      request: { workflow: 'review', task: { title: `Review: ${task.title}`, reviews: change.work, ...(earlier && { context: earlier }) } },
      made: newest.candidate!,
    })
    if ('kind' in review) return review
    if (review.head !== newest.candidate) return stop(`the review ${review.work} read ${review.head}, which is not the change of Work ${newest.work}: something else changed the branch`)
    const evidence = evidenceOf(review.text ?? '')
    if (!evidence) return stop(`the review ${review.work} does not end with the line of its merge evidence, so what it found is not known`)
    if (evidence.weakened) return stop(`the review ${review.work} names ${evidence.weakened} test(s) deleted, skipped, loosened or isolated`)
    if (evidence.kinds !== 'none') return stop(`the review ${review.work} names what a run may not touch: ${evidence.kinds}`)
    if (!evidence.important) return { kind: 'ready' }
    if (repairs === REPAIRS) return stop(`the review ${review.work} names ${evidence.important} important finding(s) after ${REPAIRS} repairs, and a run has no third`)
    const said = clean(review.work, review.text!.trimEnd())
    const repair = ask('repair', { request: { workflow: 'development', tier: 'frontier', task: repairTask(run, work, safe, change.work, review.work, said) } })
    if ('kind' in repair) return repair
    earlier = `The last reviewed head is ${review.head}. The review of it, Work ${review.work}, said:\n\n${said}`
    newest = repair
  }
}

/** What ADR-0003 never puts under the grant and the merge rule does not name: the decision records, and these limits. */
const NEVER = /^(?:docs\/decisions|packages\/evolution)\//
export interface OpenPull { number: number; files: string[] }

/** The limit that files break by their names: those the check expects, or those the change has. */
export function forbidden(paths: string[]): string | undefined {
  const never = paths.filter((path) => NEVER.test(path))
  return never.length ? `the change touches decision records or the limits of a run: ${never.join(', ')}` : undefined
}

/**
 * The open pull requests a run waits for, because they change one of its files too. `own` is the number of its own: then
 * only those opened before it count, or two that share a file would wait for each other for ever.
 */
export function waitsFor(paths: string[], open: OpenPull[], own = Infinity): string | undefined {
  const found = open.filter(({ number }) => number < own).flatMap(({ number, files }) => {
    const both = paths.filter((path) => files.includes(path))
    return both.length ? [`the open pull request ${number}, which changes ${both.join(', ')} too`] : []
  })
  return found.length ? `the run waits for ${found.join('; and for ')}` : undefined
}
