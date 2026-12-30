/** One press on a Schedule or its Questions: the status and the answer. The request was already checked to come from this page. */
import type { Questions } from './questions.ts'
import { Refused } from '@system/schedule/settings-file'
import type { Schedules } from './schedules.ts'

type Written = { body: Record<string, unknown> } | [number, { refused: string }]

export async function pressSchedule(
  found: Written,
  schedules: Schedules,
  questions: Questions,
  projects: string[],
  written: () => void,
): Promise<[number, object]> {
  if (Array.isArray(found)) return found
  const { token: _, do: verb, ...asked } = found.body
  const { name, id, at, reports, was, file } = found.body
  try {
    if (verb === 'check') return [200, { times: await schedules.check(at) }]
    if (verb === 'change') await schedules.change(name, at, reports, was ?? {})
    else if (verb === 'pause') schedules.setAside(name, 'paused')
    else if (verb === 'delete') schedules.setAside(name, 'deleted')
    else if (verb === 'restore') schedules.restore(id)
    else if (verb === 'ask') return [200, await questions.ask(asked, projects)]
    else if (verb === 'rest' || verb === 'wake') await questions.move(name, file, verb)
    else return [400, { refused: '`do` is `check`, `change`, `pause`, `delete`, `restore`, `ask`, `rest` or `wake`' }]
    return [200, {}]
  } catch (error) {
    return [422, { refused: error instanceof Refused ? error.message : 'the write failed' }]
  } finally {
    // Also after a refusal: one of the two files may have been written.
    if (verb !== 'check') written()
  }
}
