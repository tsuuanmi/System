/** Holds each Worker row of the Profile to what a live change of its settings calls (`../src/settings.ts`). */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import { composition } from '../src/settings.ts'

/** The rule of `../src/settings.ts` for a Worker row. */
const rows = [...composition(join(import.meta.dirname, '..', 'cordis.yml'), []).values()].filter((row) =>
  /^@system\/(runtime|website)\//.test(String(row.name)),
)

test('each Worker row of the Profile exports rowWorkers and apply, and refuses an unknown field without registering', async () => {
  assert.notEqual(rows.length, 0, 'the Profile has no Worker row')
  for (const row of rows) {
    const where = `the Worker row ${row.id} (${row.name})`
    const plugin = (await import(String(row.name))) as Record<string, unknown>
    for (const field of ['rowWorkers', 'apply']) assert.equal(typeof plugin[field], 'function', `${where} exports no ${field}`)

    const registered: unknown[] = []
    const ctx = {
      subprocess: {},
      credentials: {},
      work: { registerWorker: (worker: unknown) => registered.push(worker) },
      effect: (run: () => unknown) => run(),
    } as unknown as Context
    const rowWorkers = plugin.rowWorkers as (ctx: Context, config: unknown) => unknown
    assert.throws(() => rowWorkers(ctx, { notASetting: true }), /notASetting/, `${where} does not refuse an unknown field`)
    assert.deepEqual(registered, [], `${where} registered a Worker from a config it refuses`)
  }
})
