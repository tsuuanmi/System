/**
 * The `machines` row: the other machines whose sessions may submit Works, by the names the operator gave them. The row
 * only refuses settings that do not fit. What a machine may do is decided here at each of its calls, from this row and
 * the `submit` entries of the `mcp` row in the settings file as it is then, so a name taken out of both is refused at the
 * next call, also over a connection that is open.
 */
import type { Context } from '@deepseek-ai/cordis'
import { ApiError, machineName, machineOperations, type Handlers } from '@system/api'
import { rowConfig, today } from '@system/mcp/row'
import type { WorkService } from '@system/work'
import { shapeOf, workflows } from '@system/work/workflows'
import { z } from 'zod'
import { readList } from './todo.ts'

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
  work: Pick<WorkService, 'submit'>
  /** The Host home. */
  home: string
  /** The configs of the two rows in the settings file as it is now, each undefined when its row is disabled. It throws when they cannot be told. */
  config(): { machines: unknown; mcp: unknown }
}

/**
 * The most unfinished Works of a machine that the settings let submit, by its name on the `machines` row or by its entry
 * of the `mcp` row; undefined for one they do not. A disabled `machines` row lets none.
 */
function limitOf(machine: string, { machines, mcp }: ReturnType<Answers['config']>): number | undefined {
  const { names, works } = machinesConfig(machines)
  const entry = rowConfig(mcp)?.devices.find(({ name, mode, until }) => name === machine && mode === 'submit' && today() <= until)
  if (machines === undefined) return undefined
  if (names.includes(machine)) return Math.min(works, entry?.works ?? works)
  return entry && (entry.works ?? works)
}

/** The handlers that answer this one request of a machine, or the refusal of it. */
export function handlersFor(machine: string, operation: string, { handlers, work, home, config }: Answers): Handlers {
  let works: number | undefined
  try {
    works = limitOf(machine, config())
  } catch {
    // The fault is in `host.status`, for a client this Host answers.
    throw refused('the settings of this Host cannot be read, so it answers no other machine until the operator has mended them')
  }
  if (works === undefined) throw refused(`the settings of this Host do not list the machine ${machine}; only the operator can allow it`)
  if (!(machineOperations as readonly string[]).includes(operation))
    throw refused(`a session on another machine may not ask for ${operation}; it may ask for ${machineOperations.join(', ')}`)
  const requireItem = (project: string, item: string) => {
    const list = readList(home, project)
    if ('unknown' in list) throw refused(`key: the work list of the Project ${project} cannot be read: ${list.unknown}`)
    if ('none' in list) throw refused(`key: the Project ${project} has no TODO.yml, so no item ${item}; the operator makes it on the Host's machine`)
    if (!list.items.some(({ id }) => id === item))
      throw refused(`key: the TODO.yml of the Project ${project} has no item ${item}; add it with todo.add, then send this request again`)
  }
  return {
    ...handlers,
    'work.submit': (params) => {
      if (runsUncontained(params.workflow))
        throw refused(
          `workflow: ${params.workflow} runs commands of the repository outside every sandbox, with the operator's access to files and network, so no other machine may ask for it; submit it on the Host's own machine`,
        )
      return work.submit(params, { machine, works, requireItem })
    },
  }
}
