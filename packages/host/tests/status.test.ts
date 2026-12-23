/** The bounds of `status` on more than a test can carry through a Host: the Works are records folded as the Host folds them. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { operations } from '@system/api'
import { fold, recordSchema } from '../../work/src/record.ts'
import { status, type Sources } from '../src/status.ts'

const HOUR = 3_600_000

test('with 300 ended Works, 40 failed for different reasons, and more of everything than is shown, the answer stays under 32 KB and each list says how many it left out', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'system-status-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  for (let n = 0; n < 10; n++) {
    mkdirSync(join(home, 'projects', `p${n}`), { recursive: true })
    writeFileSync(join(home, 'projects', `p${n}`, 'HANDOFF.md'), '## Asked of the operator\n- One question?\n')
  }
  const commit = 'c'.repeat(40)
  const now = Date.now()
  const at = (ago: number) => new Date(now - ago).toISOString()
  const long = 'A long title '.repeat(15)
  /** Work `n` ended `n` minutes ago, or runs. */
  const record = (n: number, end?: { status: 'succeeded' | 'failed'; reason?: string }, ago = n * 60_000) => {
    const parsed = recordSchema.parse({
      id: `w-${String(n).padStart(16, '0')}`,
      events: [
        { type: 'admitted', at: at(ago + HOUR), key: `k${n}`, request: 'r', task: 't', workflow: { id: 'brainstorm', version: 1, steps: [{ id: 'idea', kind: 'worker', capability: 'x', produces: 'text' }] } },
        ...(end ? [{ type: 'terminal', at: at(ago), ...end }] : []),
      ],
    })
    return { view: fold(parsed).view, events: parsed.events, title: async () => long }
  }
  const ended = Array.from({ length: 300 }, (_, n) => record(n, n < 40 ? { status: 'failed', reason: `reason ${n} ${'of a failure '.repeat(40)}` } : { status: 'succeeded' }))
  const running = Array.from({ length: 30 }, (_, n) => record(1000 + n))
  const old = record(2000, { status: 'failed', reason: 'long ago' }, 25 * HOUR)
  const refs = Array.from({ length: 45 }, (_, n) => `codex/${n + 1}`)
  const sources: Sources = {
    home,
    root: join(home, 'releases', commit),
    readiness: { ready: true, rows: [] },
    settings: { pendingRestart: ['sandbox'], reason: 'cordis.patch.yml: settings refused: a typo' },
    schedules: Array.from({ length: 12 }, (_, n) => ({ name: `watch-${n}`, ...(n === 0 ? {} : { reason: 'the calendar failed' }) })),
    work: {
      facts: () => ({ works: [...ended, ...running, old], accounts: refs.map((ref) => ({ ref, login: `/login/${ref}` })), projects: [] }),
      show: (id) => running.find(({ view }) => view.id === id)?.view,
      // The last one is over, with a window that has reset since it was read.
      workers: () => refs.map((ref, n) => ({ ref, runtime: 'codex', capabilities: [], state: n === 44 ? 'over' as const : 'headroom' as const, quota: { observedAt: at(0), windows: { five_hour: { percentUsed: n === 44 ? 90 : 10, resetsAt: at(-HOUR) }, seven_day: { percentUsed: 99, resetsAt: at(HOUR) } } } })),
      capacity: () => ({ slots: 3, unconfirmed: Array.from({ length: 11 }, (_, n) => `attempt-${n}`) }),
    },
  }
  const answer = operations.status.result.parse(await status(sources, 24))
  const bytes = Buffer.byteLength(JSON.stringify(answer, null, 2))
  assert.ok(bytes < 32 * 1024, `the answer has ${bytes} bytes as the command line prints it`)
  assert.deepEqual(answer.ended.submitted, { succeeded: 260, failed: 40 }, 'a Work that ended before the period is not counted')
  const shown = (list: { items: unknown[]; omitted: number }) => [list.items.length, list.omitted]
  assert.deepEqual(
    {
      running: shown(answer.running), failures: shown(answer.ended.failures), latest: shown(answer.ended.latest), accounts: shown(answer.accounts),
      schedules: [answer.schedules.total, ...shown(answer.schedules.troubled)], unconfirmed: shown(answer.host.unconfirmed), asked: shown(answer.operator.asked),
    },
    { running: [20, 10], failures: [10, 30], latest: [10, 290], accounts: [30, 15], schedules: [12, 10, 1], unconfirmed: [10, 1], asked: [8, 2] },
  )
  assert.equal(answer.ended.latest.items[0]!.id, ended[0]!.view.id, 'the newest first')
  assert.deepEqual(answer.accounts.items[0], { account: 'codex/45', state: 'over', used: { five_hour: 90 } }, 'an Account that needs attention is not the one left out')
  assert.equal(answer.host.release, commit)
  assert.equal(answer.operator.settings, 'cordis.patch.yml: settings refused: a typo')
})
