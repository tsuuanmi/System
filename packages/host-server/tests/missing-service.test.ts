/**
 * plug-14 (ADR-0017 decision 4), kept by split-4: `system-host` declares every service it reads. A Host composed without the `work`
 * row loads, and `run()` names the missing service (it does not throw from a service it never declared).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import * as hostProcess from '../src/index.ts'

test('hostProcess.run without the work row reports the missing service', async () => {
  const root = new Context()
  // Every service but `work` is there.
  root.provide('artifacts', {} as never)
  root.provide('capabilities', {} as never)
  await (root.plugin as (plugin: unknown, config: unknown) => PromiseLike<unknown>).call(root, hostProcess, {})
  await assert.rejects(
    () => root.get('hostProcess')!.run(),
    (error: Error) => {
      assert.match(error.message, /the work service is not available \(run `system doctor`\)/)
      assert.doesNotMatch(error.message, /artifacts|capabilities/, 'only the missing service is named')
      return true
    },
  )
})
