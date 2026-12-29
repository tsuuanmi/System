/** One run of a finding: the limits, what the Works of a run say, and what to do next. It reads nothing and asks nobody. */
import { posix } from 'node:path'
import type { Params, WorkView } from '@system/api'
import { evidenceOf } from '@system/api/evidence'
import { failureClass, isProgram, providerOf, taskErrors, workflows } from '@system/work'
import { z } from 'zod'

// The limits of the findings loop, as `docs/architecture/findings-loop.md` sets them. A change of one is a change of that decision.
export const OPEN_RUNS = 3
const CHECKS = 4

/** The longest answer of a check that is read, in characters: a usual one has less than 20000. */
const ANSWER_LENGTH = 30_000
/** The longest Task of a change, in characters: the git host takes a body of 65536, and what the Worker says comes on top of it. */
const CHANGE_LENGTH = 40_000
const REASON_LENGTH = 1000
export const cut = (text: string, length = REASON_LENGTH): string =>
  text.length > length ? `${text.slice(0, Math.max(length - 1, 0)).replace(/[\uD800-\uDBFF]$/, '')}…` : text

/** What the Works of a run cannot tell. A field this release does not know is kept. */
export const runSchema = z.looseObject({
  id: z.string(),
  finding: z.string(),
  project: z.string(),
  task: z.record(z.string(), z.unknown()),
  proposedBy: z.string().optional(),
  began: z.string(),
  /** The commit of the change that was found within every limit. */
  judged: z.string().optional(),
  ended: z.looseObject({ at: z.string(), state: z.enum(['merged', 'closed', 'stopped']), reason: z.string() }).optional(),
})
export type Run = z.infer<typeof runSchema>

export const KINDS = ['check', 'change'] as const
export type Kind = (typeof KINDS)[number]
export type StepName = `${Kind}-${number}`

/** What of the Work of a step decides; `text` is its answer, that of a change its last review, which one made by an earlier release lacks. */
export interface Step {
  work: string
  status: WorkView['status']
  reason?: string | undefined
  /** It failed for want of a Worker and opened no pull request, which says nothing about the Task. */
  unserved?: boolean
  provider?: string | undefined
  text?: string | undefined
  candidate?: string | undefined
}

export function providerOfWork(view: WorkView): string | undefined {
  const worker = view.steps
    .flatMap((step) => step.attempts)
    .findLast(
      ({ status, worker, output }) => status === 'succeeded' && worker !== undefined && !isProgram(worker) && (view.base === undefined || output === undefined),
    )?.worker
  return worker === undefined ? undefined : providerOf(worker)
}

/** The Artifact with the answer of a Work that succeeded: its result, or for a change the text of its last review. */
export const answeredIn = (view: WorkView): string | undefined =>
  view.result ?? view.steps.flatMap((step) => step.attempts).findLast(({ status, output }) => status === 'succeeded' && output !== undefined)?.output

export function stepOf(view: WorkView, text?: string): Step {
  const stopped = view.steps.findLast((step) => step.state === 'failed')?.attempts.at(-1)?.status === 'cancelled'
  return {
    work: view.id,
    status: view.status,
    reason: view.reason,
    text,
    unserved: view.status === 'failed' && view.publication?.number === undefined && (stopped || ['no-worker', 'attempt-lost'].includes(failureClass(view))),
    provider: providerOfWork(view),
    candidate: view.candidate?.commit,
  }
}

const criterion = z.object({ id: z.string(), requirement: z.string() })
const said = z.object({ verdict: z.string(), reason: z.string() })
const written = z.string().regex(/\S/, 'empty')
const found = said.extend({
  reason: written,
  passage: written,
  files: z
    .array(
      z
        .string()
        .min(1)
        .transform((path) => posix.normalize(path))
        .refine((path) => !/^(?:\/|\.\.?(?:\/|$))/.test(path), 'not a path in the repository'),
    )
    .min(1)
    .max(100),
  task: z.object({
    title: z.string(),
    goal: z.string(),
    context: z.string().default(''),
    constraints: z.array(z.string()).default([]),
    acceptance: z.array(criterion).min(1),
  }),
})
type Answer = z.infer<typeof found>

/** The block marked json that ends the text of a check; a verdict other than "go" needs no more than its reason. */
function answerOf(text: string): Answer | z.infer<typeof said> {
  if (text.length > ANSWER_LENGTH) throw new Error(`it has ${text.length} characters, and at most ${ANSWER_LENGTH} are read`)
  const lines = text
    .trimEnd()
    .split('\n')
    .map((line) => line.trim())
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

const REPRODUCED = {
  id: 'reproduced',
  requirement: 'A test fails for the cause the finding names: it was seen failing before the change, for that reason, and passes with it.',
}
const rules = ({ files }: Answer): string[] => [`Write only these files, and a document that has to follow the change: ${files.join(', ')}.`]
const origin = (run: Run, check: string, { reason, passage }: Answer): string =>
  `System makes this change for the finding ${run.finding}, in the run ${run.id}. The check is Work ${check}${run.proposedBy === undefined ? '' : `, and Work ${run.proposedBy} proposed the finding`}.\nEvidence: ${reason}\nPassage: ${passage}`

const changeTask = (run: Run, check: string, answer: Answer) => ({
  title: answer.task.title,
  goal: answer.task.goal,
  context: `${origin(run, check, answer)}\n\n${answer.task.context}`.trimEnd(),
  constraints: [...answer.task.constraints, ...rules(answer)],
  acceptance: [REPRODUCED, ...answer.task.acceptance.filter(({ id }) => id !== REPRODUCED.id)],
})

type Request = Pick<Params<'work.submit'>, 'workflow' | 'task' | 'tier'>
export type Move =
  | { kind: 'wait'; reason?: string }
  /** The files that are `expected` are judged before the Work is submitted. */
  | { kind: 'submit'; step: StepName; request: Request; expected?: string[] }
  /** The whole change of the commit `made` is judged. */
  | { kind: 'judge'; made: string }
  | { kind: 'ready' }
  | { kind: 'stop'; reason: string }

/**
 * What to do next for a run that has not ended. `clean` takes out of a text of a Work what must not be published: the Host
 * posts the Task of a change as it is written. `proposer` is the provider that proposed the finding.
 */
export function next(run: Run, stepAt: (step: StepName) => Step | undefined, clean: (work: string, text: string) => string, proposer?: string): Move {
  const asked = { check: 0, change: 0 }
  const stop = (reason: string): Move => ({ kind: 'stop', reason })
  /** The Work of the next step of a kind once it succeeded, or what to do before that. */
  const ask = (kind: Kind, what: Omit<Extract<Move, { kind: 'submit' }>, 'kind' | 'step'>): Step | Move => {
    let lost = ''
    for (let again = false; ; again = true) {
      if (kind === 'check' && asked.check === CHECKS)
        return stop(`${CHECKS} checks were asked, and ${lost || `none that says go is by another provider than ${proposer ?? 'the proposer'}`}`)
      const name: StepName = `${kind}-${++asked[kind]}`
      const step = stepAt(name)
      if (!step) return { kind: 'submit', step: name, ...what }
      if (step.status === 'running') return { kind: 'wait' }
      if (step.status === 'succeeded') return step
      lost = `the Work ${step.work} of ${name} ${step.status === 'cancelled' ? 'was cancelled' : 'failed'}: ${step.reason ?? 'no reason was recorded'}`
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
  if ('kind' in change && change.kind === 'submit' && length > CHANGE_LENGTH)
    return stop(
      `the Task of the change that the check ${check.work} wrote has ${length} characters once it is fit to publish, and at most ${CHANGE_LENGTH} are submitted`,
    )
  if ('kind' in change) return change

  if (change.text === undefined)
    return stop(
      `the change ${change.work} was made by an earlier release and has no review of its own, so the run does not go on; its pull request can still be reviewed and merged by a Coordinator`,
    )
  const review = `the last review of the change ${change.work}`
  const evidence = evidenceOf(change.text)
  if (!evidence) return stop(`${review} does not end with the line of its merge evidence, so what it found is not known`)
  if (evidence.weakened) return stop(`${review} names ${evidence.weakened} test(s) deleted, skipped, loosened or isolated`)
  if (evidence.kinds !== 'none') return stop(`${review} names what a run may not touch: ${evidence.kinds}`)
  if (evidence.important) return stop(`${review} names ${evidence.important} important finding(s)`)
  // A development Work that succeeded gives a reason only when its pull request was merged or has another head than the one reviewed.
  if (change.reason !== undefined) return stop(`something else changed the branch of the change ${change.work}: ${change.reason}`)
  return run.judged === change.candidate ? { kind: 'ready' } : { kind: 'judge', made: change.candidate! }
}

/** What `docs/architecture/findings-loop.md` never puts under the grant and the merge rule does not name: the pages that hold decisions, and these limits. */
const NEVER = /^(?:docs\/(?:architecture|requirements)|packages\/evolution)\//
export interface OpenPull {
  number: number
  files: string[]
}

/** The limit that files break by their names: those the check expects, or those the change has. */
export function forbidden(paths: string[]): string | undefined {
  const never = paths.filter((path) => NEVER.test(path))
  return never.length ? `the change touches recorded decisions or the limits of a run: ${never.join(', ')}` : undefined
}

/**
 * The open pull requests a run waits for, because they change one of its files too. `own` is the number of its own: then
 * only those opened before it count, or two that share a file would wait for each other for ever.
 */
export function waitsFor(paths: string[], open: OpenPull[], own = Infinity): string | undefined {
  const found = open
    .filter(({ number }) => number < own)
    .flatMap(({ number, files }) => {
      const both = paths.filter((path) => files.includes(path))
      return both.length ? [`the open pull request ${number}, which changes ${both.join(', ')} too`] : []
    })
  return found.length ? `the run waits for ${found.join('; and for ')}` : undefined
}
