/**
 * The `machines` row: the other machines whose sessions may submit Works, by the names the operator gave them. The row
 * only refuses settings that do not fit. What a machine may do, and of which Projects it gets the notes, is decided here at
 * each of its calls, from this row and the `submit` entries of the `mcp` row in the settings file as it is then, so what is
 * taken out is refused at the next call, also over a connection that is open.
 */
import type { Context } from '@deepseek-ai/cordis'
import { ApiError, machineName, machineOperations, noteOperations, type Handlers, type Params, type Result } from '@system/api'
import { rowConfig, today } from '@system/mcp/row'
import type { WorkService } from '@system/work'
import { shapeOf, workflows } from '@system/work/workflows'
import { z } from 'zod'
import { listWrites, submitFor } from './items.ts'
import { addNote } from './notes.ts'
import type { Tasks } from './tasks.ts'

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
  /** `status` with what the notes of these Projects ask of the operator, and of no other. */
  status(params: Params<'status'>, given: readonly string[]): Promise<Result<'status'>>
  work: Pick<WorkService, 'submit' | 'facts'>
  /** It throws when the row is disabled. */
  tasks(): Tasks
  /** The Host home. */
  home: string
  /** The configs of the two rows in the settings file as it is now, each undefined when its row is disabled. It throws when they cannot be told. */
  config(): { machines: unknown; mcp: unknown }
}

interface Allowed {
  /** The most Works that may be unfinished. */
  works: number
  /** The Projects whose notes it may read and add to, and of which `status` tells it what they ask. */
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

/** The handlers that answer this one request of a machine, or the refusal of it. */
export function handlersFor(machine: string, operation: string, { handlers, status, work, tasks, home, config }: Answers): Handlers {
  let allowed: Allowed | undefined
  try {
    allowed = allowedTo(machine, config())
  } catch {
    // The fault is in `host.status`, for a client this Host answers.
    throw refused('the settings of this Host cannot be read, so it answers no other machine until the operator has mended them')
  }
  if (allowed === undefined) throw refused(`the settings of this Host do not list the machine ${machine}; only the operator can allow it`)
  const { works, notes } = allowed
  if (![...machineOperations, ...noteOperations].some((name) => name === operation))
    throw refused(
      `a session on another machine may not ask for ${operation}; it may ask for ${[...machineOperations, ...(notes.length === 0 ? [] : noteOperations)].join(', ')}`,
    )
  /** It says the same of a Project that is there and of one that is not. */
  const requireGiven = (asked: (typeof noteOperations)[number], project: string) => {
    if (!notes.includes(project))
      throw refused(`a session on another machine may not ask for ${asked} of this Project: the operator's settings do not give it to the device ${machine}`)
  }
  return {
    ...handlers,
    status: (params) => status(params, notes),
    'notes.show': (params) => {
      requireGiven('notes.show', params.project)
      return handlers['notes.show'](params)
    },
    'notes.add': (params) => {
      requireGiven('notes.add', params.project)
      return addNote(home, work.facts().projects, params, machine)
    },
    ...listWrites(home, work, tasks, machine),
    'work.submit': (params) => {
      if (runsUncontained(params.workflow))
        throw refused(
          `workflow: ${params.workflow} runs commands of the repository outside every sandbox, with the operator's access to files and network, so no other machine may ask for it; submit it on the Host's own machine`,
        )
      return submitFor(work, tasks, params, { name: machine, works })
    },
  }
}
