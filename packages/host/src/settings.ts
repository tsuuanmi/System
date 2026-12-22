/** Apply only Schedule configuration; all other rows retain their boot settings. */
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import { interpolate } from '@deepseek-ai/cordis-plugin-loader'
import { loadOptionalPatches, reconcileProfilePatches, renderConfigDump } from '@deepseek-ai/dsh-app-boot'
import { parse } from 'yaml'
import type { Result } from '@system/api'
import type {} from '@system/schedule'

export type Patches = NonNullable<ReturnType<typeof loadOptionalPatches>>
type Settings = NonNullable<Result<'host.status'>['settings']>
interface Row { id: string; config?: unknown; group?: boolean; [key: string]: unknown }

/** The rows the Profile and these patches make, by id, with `!!js` expressions left unevaluated. */
export function composition(profile: string, patches: Patches): Map<string, Row> {
  const yaml = renderConfigDump('host', profile, [{ label: 'settings', patches }])
  const rows = parse(yaml, { customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value: string) => ({ __jsExpr: value }) }] }) as Row[]
  const result = new Map<string, Row>()
  function visit(rows: Row[]) {
    for (const row of rows) {
      result.set(row.id, row.group ? { ...row, config: undefined } : row)
      if (row.group && Array.isArray(row.config)) visit(row.config)
    }
  }
  visit(rows)
  return result
}

/** Poll file contents so atomic replacements and a removed settings file are observed too. */
export function followSettings(ctx: Context, profile: string, path: string, bootPatches: Patches, reconcile = reconcileProfilePatches) {
  const initial = composition(profile, bootPatches)
  let active = initial.get('schedule')?.config
  let state: Settings = { pendingRestart: [] }
  let seen: string | undefined
  let inspected = false
  let stopped = false
  let running: Promise<void> | undefined
  async function reload() {
    try {
      let contents: string | undefined
      try { contents = readFileSync(path, 'utf8') } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      if (inspected && contents === seen) return
      inspected = true
      seen = contents
      const desired = composition(profile, loadOptionalPatches('host', path) ?? [])
      const pendingRestart: string[] = []
      for (const id of new Set([...initial.keys(), ...desired.keys()])) {
        const before = initial.get(id)
        const after = desired.get(id)
        const omitConfig = (row: Row | undefined) => row && { ...row, config: undefined }
        if (!isDeepStrictEqual(id === 'schedule' ? omitConfig(before) : before, id === 'schedule' ? omitConfig(after) : after)) pendingRestart.push(id)
      }
      state = { pendingRestart }
      const row = desired.get('schedule')
      // Plugin identity and lifecycle settings always wait for a restart, including those of schedule.
      if (!row || pendingRestart.includes('schedule') || isDeepStrictEqual(active, row.config)) return
      ctx.schedule.validate(interpolate(ctx, row.config))
      const patches = (config: unknown): Patches => [...bootPatches, { id: 'schedule', config }]
      await ctx.schedule.stop()
      try {
        await reconcile(ctx, patches(row.config), 'host', ['schedule'])
        active = row.config
      } catch (error) {
        await reconcile(ctx, patches(active), 'host', ['schedule'])
        throw error
      } finally {
        if (!stopped) ctx.schedule.start()
      }
    } catch (error) {
      state = { ...state, reason: `cordis.patch.yml: schedule settings refused: ${error instanceof Error ? error.message : String(error)}` }
    }
  }
  const timer = setInterval(() => {
    if (!running) running = reload().finally(() => { running = undefined })
  }, 500)
  timer.unref()
  return {
    status: () => state,
    async stop() {
      stopped = true
      clearInterval(timer)
      await running
    },
  }
}
