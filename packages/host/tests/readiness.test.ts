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

test('a Host with an enabled row that did not mount is not ready, and the report names the row', () => {
  const report = readiness(loader({ id: 'storage', state: ACTIVE }, { id: 'subprocess', state: FAILED }, { id: 'credentials' }))
  assert.deepEqual(report, {
    ready: false,
    rows: [
      { id: 'storage', name: '@example/storage', state: 'mounted' },
      { id: 'subprocess', name: '@example/subprocess', state: 'not mounted' },
      { id: 'credentials', name: '@example/credentials', state: 'not mounted' },
    ],
  })
})

test('a disabled row does not make the Host unready, and a group is not reported as a row', () => {
  const report = readiness(loader({ id: 'storage', state: ACTIVE }, { id: 'sandbox', disabled: true }, { id: 'extras', group: true }))
  assert.deepEqual(report, {
    ready: true,
    rows: [
      { id: 'storage', name: '@example/storage', state: 'mounted' },
      { id: 'sandbox', name: '@example/sandbox', state: 'disabled' },
    ],
  })
})

test('a Host with no Loader or no rows is not ready', () => {
  assert.deepEqual(readiness(undefined), { ready: false, rows: [] })
  assert.deepEqual(readiness(loader()), { ready: false, rows: [] })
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
