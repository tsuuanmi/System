/** Faults and observations around the real Host's settings and admission boundaries. */
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { reconcileProfilePatches } from '@deepseek-ai/dsh-app-boot'
import { followSettings as follow } from '../../src/settings.ts'

export { configNow } from '../../src/settings.ts'

export function followSettings(...[ctx, profile, path, patches, written]: Parameters<typeof follow>) {
  const home = dirname(path)
  const record = (event: object) => appendFileSync(join(home, 'settings-events.jsonl'), `${JSON.stringify(event)}\n`)
  record({ event: 'watch' })
  const stop = ctx.schedule.stop.bind(ctx.schedule)
  ctx.schedule.stop = () => {
    record({ event: 'stop' })
    return stop()
  }
  const submit = ctx.work.submit.bind(ctx.work)
  ctx.work.submit = async (params) => {
    const receipt = await submit(params)
    record({ event: 'submit', key: params.key, work: receipt.work })
    const deadline = performance.now() + 120_000
    while (existsSync(join(home, 'hold-admission'))) {
      if (performance.now() >= deadline) throw new Error('held Schedule admission was not released within 120 seconds')
      await setTimeout(10)
    }
    return receipt
  }
  return follow(ctx, profile, path, patches, written, async (...args) => {
    record({ event: 'reconcile' })
    const fault = join(home, 'fail-reconcile')
    if (existsSync(fault)) {
      // `twice` fails this reconcile and the next one.
      if (readFileSync(fault, 'utf8') === 'twice') writeFileSync(fault, '')
      else rmSync(fault)
      throw new Error('injected pre-apply reconcile failure')
    }
    return reconcileProfilePatches(...args)
  })
}
