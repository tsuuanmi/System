/** The merge rule's reading of a change, in a thread of its own: a text can be made that takes it very long. */
import { parentPort, Worker, workerData } from 'node:worker_threads'
import { asks, recounts, rereads, type Change } from '@system/gate/rule'

const LIMIT_MS = 30_000

if (parentPort && workerData?.judge) parentPort.postMessage([...asks(workerData.judge), ...rereads(workerData.judge), ...recounts(workerData.judge)])

/** Every reason of the merge rule to ask the operator about these changes or to have the head reviewed whatever its size, by two Accounts or once for its tests: a run stops at each. */
export async function asksOf(changes: Change[], limitMs = LIMIT_MS): Promise<string[]> {
  const thread = new Worker(import.meta.filename, { workerData: { judge: changes } })
  const { promise, resolve, reject } = Promise.withResolvers<string[]>()
  const timer = setTimeout(() => resolve([`the change could not be read in ${limitMs / 1000} s`]), limitMs)
  thread.once('message', resolve).once('error', reject)
  try {
    return await promise
  } finally {
    clearTimeout(timer)
    void thread.terminate()
  }
}
