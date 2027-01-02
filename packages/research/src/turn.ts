/** The thread that makes one turn of `rounds.ts` for `flow.ts`, which holds the Works: what a turn needs of them it asks one message after the other. */
import { once } from 'node:events'
import { parentPort, workerData } from 'node:worker_threads'
import type { Names } from './private.ts'
import { turn, type Host } from './rounds.ts'

/** What the thread asks of the Host. */
type Name = Exclude<keyof Host, 'now' | 'names' | 'holdAt'>
export type Call = { [N in Name]: { name: N; given: Parameters<Host[N]>[0] } }[Name]
export interface Data {
  home: string
  names: Names
  holdAt: number
}
export type Said = Call | { stands: Awaited<ReturnType<typeof turn>> }

async function ask<N extends Name>(name: N, given: Parameters<Host[N]>[0]): Promise<Awaited<ReturnType<Host[N]>>> {
  const answered = once(parentPort!, 'message')
  parentPort!.postMessage({ name, given })
  const [answer] = await answered
  return answer
}

const { home, names, holdAt } = workerData as Data
const stands = await turn(home, {
  now: Date.now,
  names,
  holdAt,
  results: (project) => ask('results', project),
  work: (id) => ask('work', id),
  task: (id) => ask('task', id),
  submit: (order) => ask('submit', order),
  place: () => ask('place', undefined),
  judge: (order) => ask('judge', order),
  text: (artifact) => ask('text', artifact),
  reports: (work) => ask('reports', work),
  mark: (order) => ask('mark', order),
  list: (item) => ask('list', item),
  takeBack: (item) => ask('takeBack', item),
  finished: (order) => ask('finished', order),
})
parentPort!.postMessage({ stands } satisfies Said)
