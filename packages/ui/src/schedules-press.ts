/** One press on a Schedule: the status and the answer. The request was already checked to come from this page. */
import { Refused, type Schedules } from './schedules.ts'

type Written = { body: Record<string, unknown> } | [number, { refused: string }]

export async function pressSchedule(found: Written, schedules: Schedules, written: () => void): Promise<[number, object]> {
  if (Array.isArray(found)) return found
  const { do: verb, name, id, at, reports, was } = found.body
  try {
    if (verb === 'check') return [200, { times: await schedules.check(at) }]
    if (verb === 'change') await schedules.change(name, at, reports, was ?? {})
    else if (verb === 'pause') schedules.setAside(name, 'paused')
    else if (verb === 'delete') schedules.setAside(name, 'deleted')
    else if (verb === 'restore') schedules.restore(id)
    else return [400, { refused: '`do` is `check`, `change`, `pause`, `delete` or `restore`' }]
    return [200, {}]
  } catch (error) {
    return [422, { refused: error instanceof Refused ? error.message : 'the write failed' }]
  } finally {
    // Also after a refusal: one of the two files may have been written.
    if (verb !== 'check') written()
  }
}
