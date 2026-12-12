/** Task cidocs-1: the docs job installs the workspace before a step runs code from packages/, and checks Items, not STATUS.md. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parse } from 'yaml'

type Step = { name?: string; run?: string }
const steps: Step[] = parse(readFileSync('.github/workflows/docs.yml', 'utf8')).jobs.docs.steps

test('a step that runs node packages/ comes after pnpm install --frozen-lockfile', () => {
  const install = steps.findIndex((s) => s.run?.includes('pnpm install --frozen-lockfile'))
  steps.forEach((s, i) => {
    if (s.run?.includes('node packages/')) assert.ok(install !== -1 && install < i, `${s.name}: runs node packages/ before the install`)
  })
})

test('the docs job runs check-items.ts and nothing of the retired check-status.ts', () => {
  assert.ok(steps.some((s) => s.run?.includes('node packages/work/bin/check-items.ts')))
  for (const s of steps) assert.ok(!s.run?.includes('check-status.ts'), `${s.name}: runs check-status.ts`)
})
