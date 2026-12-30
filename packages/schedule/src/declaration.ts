/** What the settings of one Schedule may hold. A file of its own, so that a client checks an entry without the row and the Work service. */
import { operations, type Params } from '@system/api'
import { reportsRefusal } from '@system/work/workflows'

export interface Declaration {
  name: string
  project: string
  workflow: Params<'work.submit'>['workflow']
  at: string
  tier?: Params<'work.submit'>['tier']
  round?: number
  reports?: number
  /** True for one that stays in the settings and asks nothing. */
  paused?: boolean
}
const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The Schedules of the row's config, none when it is empty; it throws for one that does not fit. */
export function validateSchedules(config: unknown): Declaration[] {
  const raw = config ?? { schedules: [] }
  if (!isMap(raw) || Object.keys(raw).some((key) => key !== 'schedules') || !Array.isArray(raw.schedules))
    throw new Error('the config of the schedule row must hold only schedules, a list')
  const names = new Set<string>()
  return raw.schedules.map((value, index) => {
    const label = isMap(value) && typeof value.name === 'string' ? value.name : `at index ${index + 1} (unnamed)`
    const refuse = (reason: string): never => {
      throw new Error(`Schedule ${label}: ${reason}`)
    }
    if (!isMap(value)) return refuse('expected a map')
    for (const key of Object.keys(value))
      if (!['name', 'project', 'workflow', 'at', 'tier', 'round', 'reports', 'paused'].includes(key)) refuse(`unknown field ${key}`)
    for (const key of ['name', 'project', 'workflow', 'at'])
      if (typeof value[key] !== 'string' || !value[key].trim()) refuse(`${key} is required, a non-empty string`)
    if (typeof value.name !== 'string' || value.name.length > 40 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(value.name))
      refuse('name must be 1 to 40 lowercase letters or digits with single hyphens')
    if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(value.project as string)) refuse('project must be a Project name')
    if (!operations['work.submit'].params.shape.workflow.safeParse(value.workflow).success) refuse('workflow must name a Workflow')
    if (!operations['work.submit'].params.shape.tier.safeParse(value.tier).success) refuse('tier must be economy, standard or frontier')
    if (value.round !== undefined && (typeof value.round !== 'number' || !Number.isSafeInteger(value.round) || value.round < 1))
      refuse('round must be a positive whole number')
    const wrong = value.reports === undefined ? undefined : reportsRefusal(value.workflow as string, value.reports)
    if (wrong !== undefined) refuse(wrong)
    if (value.paused !== undefined && typeof value.paused !== 'boolean') refuse('paused must be true or false')
    if (names.has(value.name as string)) refuse('name is used twice')
    names.add(value.name as string)
    return value as unknown as Declaration
  })
}
