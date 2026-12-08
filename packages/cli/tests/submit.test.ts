import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildProgram, type Run } from '../src/cli.ts'
import { fakeHost } from './fake-host.ts'

/** Run `system work submit ...args` against a fake Host; returns the exit code, what was printed, and the calls and flows it used. */
async function submit(args: string[]) {
  const calls: { method: string; params: unknown }[] = []
  const flows: string[] = []
  const host = fakeHost(
    {
      'work.submit': (p) => {
        calls.push({ method: 'work.submit', params: p })
        return { id: 'work:1' }
      },
    },
    {
      wait: async (workId) => {
        flows.push(`wait ${workId}`)
        return { id: workId, events: [], state: { status: 'succeeded' } } as never
      },
    },
  )
  let out = ''
  let run: Run | undefined
  const program = buildProgram(host, { out: (t: string) => (out += t), err: () => {} } as never, (r) => {
    run = r
  })
  program.exitOverride()
  await program.parseAsync(['node', 'system', 'work', 'submit', ...args])
  const code = await run!()
  return { code, out, calls, flows }
}

test('work submit asks the Host to admit and start in one call, then follows the Work: a caller stopped after the admission leaves it running', async () => {
  const result = await submit(['--workflow', 'develop', '--input', 'sha256:' + 'a'.repeat(64)])
  assert.equal(result.code, 0)
  assert.equal(result.out, 'work:1\n')
  assert.deepEqual(
    result.calls.map((c) => [c.method, (c.params as { run: boolean }).run]),
    [['work.submit', true]],
  )
  // The fake Host has no `run` flow: a `work.run` after the admission would fail the test.
  assert.deepEqual(result.flows, ['wait work:1'])
})

test('work submit --no-run only admits', async () => {
  const result = await submit(['--workflow', 'develop', '--input', 'sha256:' + 'a'.repeat(64), '--no-run'])
  assert.equal(result.code, 0)
  assert.deepEqual(
    result.calls.map((c) => [c.method, (c.params as { run: boolean }).run]),
    [['work.submit', false]],
  )
  assert.deepEqual(result.flows, [])
})
