/** Asks `directions.ts` in a thread of its own: many or large files take seconds to parse, and the Host has one thread for all it does. */
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { ApiError } from '@system/api'
import type { Answered, Asked } from './directions.ts'

/** A client waits 30 seconds for an answer. */
const LIMIT_MS = 20_000
/** A heap that runs out ends the thread and not the Host. */
const HEAP_MB = 1024

/** The result of what is asked, or its refusal. The thread ends with the answer, with `signal` and after `limitMs`. */
export async function inThread(home: string, asked: Asked, signal: AbortSignal, limitMs = LIMIT_MS): Promise<unknown> {
  const thread = new Worker(new URL('./directions.ts', import.meta.url), { workerData: { home, asked }, resourceLimits: { maxOldGenerationSizeMb: HEAP_MB } })
  // An error after the signal has no other listener, and would end the Host.
  thread.on('error', () => {})
  let answered: Answered
  try {
    ;[answered] = (await once(thread, 'message', { signal: AbortSignal.any([signal, AbortSignal.timeout(limitMs)]) })) as [Answered]
  } catch (error) {
    const { name, code } = error as NodeJS.ErrnoException
    const why = signal.aborted
      ? 'were not read: the Host stops'
      : name === 'AbortError'
        ? 'took too long'
        : code === 'ERR_WORKER_OUT_OF_MEMORY'
          ? 'need too much memory'
          : 'could not be read'
    // The message of the error is not told: it can hold words of a file.
    const kept = 'say' in asked ? '. It is not known whether the words were kept: look with direction_list or topic_show before you hand them in again' : ''
    throw new ApiError('refused', `the files of research ${why}${kept}`)
  } finally {
    await thread.terminate()
  }
  if ('code' in answered) throw new ApiError(answered.code, answered.why)
  return answered.result
}
