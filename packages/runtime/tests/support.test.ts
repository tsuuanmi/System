/** What the shared support of these tests owes them. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { makeRepo, scratch } from './support/index.ts'

// Such a git changes the template while it is copied. This file is a process of its own, so the call makes the template.
test('`makeRepo` makes its template with no git left in the background, also where the configuration of the machine asks for one', (t) => {
  const dir = scratch(t)
  const trace = join(dir, 'trace')
  const config = join(dir, 'config')
  writeFileSync(config, '[core]\n\tfsmonitor = true\n')
  const set = { GIT_CONFIG_GLOBAL: config, GIT_TRACE2_EVENT: trace }
  for (const [key, value] of Object.entries(set)) {
    const before = process.env[key]
    t.after(() => {
      if (before === undefined) delete process.env[key]
      else process.env[key] = before
    })
    process.env[key] = value
  }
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
    started.filter((command) => /^(-c \S+ )*(maintenance|gc|fsmonitor--daemon)\b/.test(command)),
    [],
  )
})
