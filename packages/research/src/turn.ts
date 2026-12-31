/** The thread that makes one turn of `rounds.ts` for `flow.ts`, which holds the Works: what a turn needs of them it asks one message after the other. */
import { once } from 'node:events'
import { parentPort, workerData } from 'node:worker_threads'
import type { Names } from './private.ts'
import { turn, type Host } from './rounds.ts'

/** What the thread asks of the Host. */
export type Call = { [N in 'results' | 'work' | 'task' | 'submit']: { name: N; given: Parameters<Host[N]>[0] } }['results' | 'work' | 'task' | 'submit']
export interface Data {
  home: string
  names: Names
}
export type Said = Call | { stands: Awaited<ReturnType<typeof turn>> }

async function ask<N extends Call['name']>(name: N, given: Parameters<Host[N]>[0]): Promise<Awaited<ReturnType<Host[N]>>> {
  const answered = once(parentPort!, 'message')
  parentPort!.postMessage({ name, given })
  const [answer] = await answered
  return answer
}

const { home, names } = workerData as Data
const stands = await turn(home, {
  now: Date.now,
  names,
  results: (project) => ask('results', project),
  work: (id) => ask('work', id),
  task: (id) => ask('task', id),
  submit: (order) => ask('submit', order),
})
parentPort!.postMessage({ stands } satisfies Said)
