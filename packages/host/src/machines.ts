/**
 * The `machines` row: the other machines whose sessions may submit Works, by the names the operator gave them. The row
 * only refuses settings that do not fit. What a machine may do, and of which Projects it gets the notes and the questions to the operator, is decided here at
 * each of its calls, from this row and the `submit` entries of the `mcp` row in the settings file as it is then, so what is
 * taken out is refused at the next call, also over a connection that is open.
 */
import type { Context } from '@deepseek-ai/cordis'
import { ApiError, askOperations, machineName, machineOperations, noteOperations, readOnlyOperations, readOnlySession, type Handlers } from '@system/api'
import { rowConfig, today } from '@system/mcp/row'
import type { WorkService } from '@system/work'
import { shapeOf, workflows } from '@system/work/workflows'
import { z } from 'zod'
import { listWrites, submitFor } from './items.ts'
import { addNote } from './notes.ts'
import { isGiven, seenBy, type Tasks } from './tasks.ts'

export const name = 'machines'

const configSchema = z
  .object({
    names: z.array(machineName).default([]),
    /** The most Works of one machine that may run or wait at once. */
    works: z.number().int().min(1).default(3),
  })
  .strict()
export type Config = z.output<typeof configSchema>

export function machinesConfig(raw: unknown): Config {
  const parsed = configSchema.safeParse(raw ?? {})
  if (!parsed.success) throw new Error(`the config of the machines row is not valid: ${z.prettifyError(parsed.error)}`)
  return parsed.data
}

export function apply(_ctx: Context, raw: unknown): void {
  machinesConfig(raw)
}

const refused = (why: string) => new ApiError('refused', why)

/**
 * Whether a step of the Workflow is a program that gets a checkout: a step without instructions is no agent's, and what
 * a program does with a checkout is run commands of the repository, in no sandbox. The Check is a step of its own kind.
 */
const runsUncontained = (workflow: string) =>
  shapeOf(workflows[workflow]!).steps.some(
    (step) => step.kind === 'worker' && step.instructions === undefined && (step.produces !== 'text' || step.repository === 'read'),
  )

export interface Answers {
  handlers: Handlers
  /** The handlers that read these work lists. */
  lists(tasks: () => Tasks): Pick<Handlers, 'status' | 'todo.list' | 'todo.history' | 'event.list'>
  work: Pick<WorkService, 'submit' | 'facts'>
  /** It throws when the row is disabled. */
  tasks(): Tasks
  /** Refuses a goal that is no direction. */
  requireGoal(goal: string): Promise<void>
  /** The Host home, and the directory the Host's code runs from. */
  home: string
  root: string
  /** The configs of the two rows in the settings file as it is now, each undefined when its row is disabled. It throws when they cannot be told. */
  config(): { machines: unknown; mcp: unknown }
}

interface Allowed {
  /** The most Works that may be unfinished. */
  works: number
  /** The Projects whose notes it may read and add to, of whose work lists it is told the questions and answers, and whose goals it is told and sets. */
  notes: readonly string[]
}

/**
 * What the settings allow a machine, by its name on the `machines` row or by its entry of the `mcp` row; undefined for
 * one that they do not let submit. Only an entry gives notes. A disabled `machines` row lets none in.
 */
function allowedTo(machine: string, { machines, mcp }: ReturnType<Answers['config']>): Allowed | undefined {
  const { names, works } = machinesConfig(machines)
  const entry = rowConfig(mcp)?.devices.find(({ name, mode, until }) => name === machine && mode === 'submit' && today() <= until)
  if (machines === undefined) return undefined
  const notes = entry?.notes ?? []
  if (names.includes(machine)) return { works: Math.min(works, entry?.works ?? works), notes }
  return entry && { works: entry.works ?? works, notes }
}

/** The handlers that answer this one request of a machine or of a read-only session, or the refusal of it. */
export function handlersFor(machine: string, operation: string, { handlers, lists, work, tasks: all, requireGoal, home, root, config }: Answers): Handlers {
  // It has no entry to look up: whoever let it in, by a token or a key, let it read.
  if (machine === readOnlySession) {
    if (!readOnlyOperations.some((name) => name === operation))
      throw refused(`a read-only session may not ask for ${operation}; it may ask for ${readOnlyOperations.join(', ')}`)
    return { ...handlers, ...lists(() => seenBy(all(), [])) }
  }
  let allowed: Allowed | undefined
  try {
    allowed = allowedTo(machine, config())
  } catch {
    // The fault is in `host.status`, for a client this Host answers.
    throw refused('the settings of this Host cannot be read, so it answers no other machine until the operator has mended them')
  }
  if (allowed === undefined) throw refused(`the settings of this Host do not list the machine ${machine}; only the operator can allow it`)
  const { works, notes } = allowed
  if (askOperations.some((name) => name === operation))
    throw refused(
      `a session on another machine may not ask for ${operation}: the operator is asked, and the answer recorded, only in a session on the Host's own machine; do it there, or tell the operator in your chat`,
    )
  if (![...machineOperations, ...noteOperations].some((name) => name === operation))
    throw refused(
      `a session on another machine may not ask for ${operation}; it may ask for ${[...machineOperations, ...(notes.length === 0 ? [] : noteOperations)].join(', ')}`,
    )
  /** It says the same of a Project that is there and of one that is not. */
  const requireGiven = (asked: (typeof noteOperations)[number], project: string) => {
    if (!notes.includes(project))
      throw refused(`a session on another machine may not ask for ${asked} of this Project: the operator's settings do not give it to the device ${machine}`)
  }
  /** Every answer to the machine rests on these, so that none tells of a question or a goal of another Project. */
  const tasks = () => seenBy(all(), notes)
  /** Nothing is looked for in another Project, so that the refusal says the same whether the goal is there or not. */
  const requireGivenGoal = async (goal: string) => {
    if (!isGiven(goal, notes))
      throw refused(
        `goal: the operator's settings do not give the device ${machine} the goals of the Project that this one names, so it can set none of them; leave goal out`,
      )
    await requireGoal(goal)
  }
  return {
    ...handlers,
    ...lists(tasks),
    'notes.show': (params) => {
      requireGiven('notes.show', params.project)
      return handlers['notes.show'](params)
    },
    'notes.add': (params) => {
      requireGiven('notes.add', params.project)
      return addNote(home, work.facts().projects, params, machine)
    },
    ...listWrites(home, root, work, tasks, requireGivenGoal, machine),
    'work.submit': (params) => {
      if (runsUncontained(params.workflow))
        throw refused(
          `workflow: ${params.workflow} runs commands of the repository outside every sandbox, with the operator's access to files and network, so no other machine may ask for it; submit it on the Host's own machine`,
        )
      return submitFor(root, work, tasks, params, { name: machine, works })
    },
  }
}
