/**
 * The UTC day on which each operation last answered a call, kept in the storage domain `system_operations`, one record for
 * each operation. The domain is of their own: a release that does not know it never opens it. Keeping is beside the
 * answer: a day that cannot be kept is said on stderr, and no answer waits for it or fails.
 */
import { setImmediate } from 'node:timers/promises'
import { defineDomain, domainTable, type DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'

const lastUseSchema = z.object({ operation: z.string(), day: z.string() })
const domainSpec = defineDomain({
  name: 'system_operations',
  version: 1,
  tables: { last_use: domainTable<string, z.infer<typeof lastUseSchema>>(lastUseSchema) },
})

export interface LastUse {
  /** Keep today as the last day of an operation that was answered, unless this was done or tried today. Returns at once. */
  keep(operation: string): void
  /** Write what is queued, then close the domain. What is answered later is not kept. */
  close(): Promise<void>
}

const complain = (what: string, error: unknown) => void process.stderr.write(`host: ${what}: ${error instanceof Error ? error.message : String(error)}\n`)

export async function openLastUse(storage: DomainFacility): Promise<LastUse> {
  let domain
  try {
    domain = await storage.open(domainSpec)
  } catch (error) {
    complain('the last use of operations cannot be opened, and none is kept', error)
    return { keep: () => {}, close: async () => {} }
  }
  const table = domain.table('last_use')
  /** The day stored or queued of each operation. One that failed stays, so that it is said once and not at each call. */
  const days = new Map([...table.entries()].map(([operation, { day }]) => [operation, day]))
  let queue: Promise<unknown> = Promise.resolve()
  let closed = false
  return {
    keep(operation) {
      const day = new Date().toISOString().slice(0, 10)
      if (closed || days.get(operation) === day) return
      days.set(operation, day)
      queue = queue
        // The store writes synchronously: in a later turn of the event loop the answer has gone out first.
        .then(() => setImmediate())
        .then(() => table.put(operation, { operation, day }))
        .catch((error: unknown) => complain(`the last use of ${operation} could not be kept`, error))
    },
    async close() {
      closed = true
      await queue
      await domain.close().catch((error: unknown) => complain('closing the last use of operations failed', error))
    },
  }
}
