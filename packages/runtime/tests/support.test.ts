/** What the shared support of these tests owes them. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { makeRepo, scratch } from './support/index.ts'

// Such a git changes the objects of the template while they are copied. This file is a process of its own, so the call makes the template.
test('`makeRepo` makes its template with no maintenance of git, which would go on in the background', (t) => {
  const trace = join(scratch(t), 'trace')
  const before = process.env.GIT_TRACE2_EVENT
  t.after(() => {
    if (before === undefined) delete process.env.GIT_TRACE2_EVENT
    else process.env.GIT_TRACE2_EVENT = before
  })
  process.env.GIT_TRACE2_EVENT = trace
  makeRepo(t)
  const started = readFileSync(trace, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { event: string; argv?: string[] })
    .flatMap(({ event, argv }) => (event === 'start' ? [argv!.slice(1).join(' ')] : []))
  assert.ok(
    started.some((command) => command.includes('commit')),
    'the trace holds the making of the template',
  )
  assert.deepEqual(
    started.filter((command) => /^(maintenance|gc)\b/.test(command)),
    [],
  )
})
