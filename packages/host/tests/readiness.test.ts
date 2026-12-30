/** The readiness report over a Loader that a real boot cannot produce on demand: a row that is enabled and not mounted. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readiness, sandboxes, type LoaderView } from '../src/index.ts'

/** `FiberState` of @deepseek-ai/cordis 4.2.1 (lib/types/fiber.d.ts). */
const ACTIVE = 2
const FAILED = 3

function loader(...entries: { id: string; disabled?: boolean; state?: number; group?: boolean }[]): LoaderView {
  return {
    entries: () =>
      entries.map(({ id, disabled = false, state, group }) => ({
        disabled,
        ...(state === undefined ? {} : { fiber: { state } }),
        options: { id, name: `@example/${id}`, group },
      })),
  }
}

test('a Host is ready when each enabled row is mounted, and not without rows; a group is not reported as a row', () => {
  const rows = [
    { id: 'storage', state: ACTIVE },
    { id: 'sandbox', disabled: true },
    { id: 'extras', group: true },
  ]
  const told = [
    { id: 'storage', name: '@example/storage', state: 'mounted' },
    { id: 'sandbox', name: '@example/sandbox', state: 'disabled' },
  ]
  assert.deepEqual(readiness(loader(...rows)), { ready: true, rows: told })
  for (const down of [{ id: 'down', state: FAILED }, { id: 'down' }])
    assert.deepEqual(readiness(loader(...rows, down)), { ready: false, rows: [...told, { id: 'down', name: '@example/down', state: 'not mounted' }] })
  for (const none of [undefined, loader()]) assert.deepEqual(readiness(none), { ready: false, rows: [] })
})

test('the sandbox is told of the mounted rows that have one, and is unknown where another plugin has the place of such a row', () => {
  const row = (id: string, name: string, more: object) => ({ disabled: false, options: { id, name }, ...more })
  const on = { state: ACTIVE, effectiveConfig: { sandbox: true } }
  const told = (...rows: ReturnType<typeof row>[]) => sandboxes({ entries: () => rows })
  assert.deepEqual(
    told(
      row('claude-code', '@system/runtime/claude-code', { fiber: on, disabled: true }),
      row('codex', '@system/runtime/codex', { fiber: { ...on, state: FAILED } }),
      row('checks', '@example/checks', { fiber: on }),
      row('work', '@system/work', { fiber: on }),
    ),
    { checks: 'unknown' },
  )
})
