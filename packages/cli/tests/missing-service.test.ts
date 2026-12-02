/**
 * plug-14 (ADR-0017 decision 4): `system-app` declares every service it reads. A Host composed without the `system-host` row
 * runs `system host`, and the app names the missing service and exits 1 (it does not throw from a service it never declared).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import * as app from '../src/row.ts'

test('system host without the host-server row reports the missing service', async () => {
  const root = new Context()
  const exits: number[] = []
  const done = new Promise<void>((resolve) => {
    root.provide('appExit', ((code: number) => {
      exits.push(code)
      resolve()
    }) as never)
  })
  root.provide('cmdlineArgs', { get: () => ['host'] } as never)
  const written: string[] = []
  const write = process.stderr.write.bind(process.stderr)
  process.stderr.write = ((chunk: string) => {
    written.push(String(chunk))
    return true
  }) as never
  try {
    await (root.plugin as (plugin: unknown, config: unknown) => PromiseLike<unknown>).call(root, app, {})
    await done
  } finally {
    process.stderr.write = write
  }
  assert.deepEqual(exits, [1])
  assert.match(written.join(''), /the hostProcess service is not available \(run `system doctor`\)/)
})
