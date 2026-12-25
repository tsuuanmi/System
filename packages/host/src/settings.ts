/** Follow the settings file: apply the config of the Schedule row, of the `ui` row and of the Worker rows, and check that of the `machines` row, which is read at each call, of the `work` row, and of each of the first ones that waits for a restart; all other rows retain their boot settings. */
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import { entryYamlErrorPosition, parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import { interpolate } from '@deepseek-ai/cordis-plugin-loader'
import { loadOptionalPatches, reconcileProfilePatches, renderConfigDump } from '@deepseek-ai/dsh-app-boot'
import { parse } from 'yaml'
import type { Result } from '@system/api'
import type {} from '@system/schedule'
import type { Dashboard } from '@system/ui/row'
import type { Worker } from '@system/work'
import { machinesConfig } from './machines.ts'

export type Patches = NonNullable<ReturnType<typeof loadOptionalPatches>>
type Settings = NonNullable<Result<'host.status'>['settings']>
interface FileRow { id: string; config?: unknown; group?: boolean; [key: string]: unknown }
/** `within` holds the `disabled` of each group around the row that has one: a start loads no row of a disabled group. */
interface Row extends FileRow { within: unknown[] }

/** The rows the Profile and these patches make, by id, with `!!js` expressions left unevaluated. `warn` is told of each patch that reaches no row; without it stderr is. */
export function composition(profile: string, patches: Patches, warn?: (line: string) => void): Map<string, Row> {
  const yaml = renderConfigDump('host', profile, [{ label: 'settings', patches }], warn)
  const rows = parse(yaml, { customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value: string) => ({ __jsExpr: value }) }] }) as FileRow[]
  const result = new Map<string, Row>()
  function visit(rows: FileRow[], within: unknown[]) {
    for (const row of rows) {
      result.set(row.id, { ...row, within, ...(row.group && { config: undefined }) })
      if (row.group && Array.isArray(row.config)) visit(row.config, row.disabled ? [...within, row.disabled] : within)
    }
  }
  visit(rows, [])
  return result
}

/** A row whose plugin registers the Workers of its Accounts and exports `rowWorkers`, which refuses a config without registering any. */
const isWorkerRow = (row: Row) => /^@system\/(runtime|website)\//.test(String(row.name))
/** The dashboard's row exports `rowConfig`, which refuses a config that does not fit. */
const isDashboardRow = (row: Row) => row.name === '@system/ui/row'
/** The `work` row exports `rowConfig` too. Its config waits for a restart. */
const isWorkRow = (row: Row) => row.name === '@system/work'
const appliesLive = (row: Row | undefined) => row !== undefined && (row.id === 'schedule' || row.id === 'machines' || isDashboardRow(row) || isWorkerRow(row))
/** What an error says, with every email left out: a refusal can repeat a key or a value of the file, and every client reads the reason. */
const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/[^\s"`/:,;<>()]+@[^\s"'`/:,;<>()]+/g, '<email>')

/** The kind, line and column of the fault that keeps `contents` from parsing. */
function parseFault(contents: string): string {
  try {
    parseEntryYaml(contents)
    return 'the file changed while it was read'
  } catch (error) {
    const at = entryYamlErrorPosition(error)
    return `${(error as { code?: string }).code ?? (error as Error).name}${at ? ` at line ${at.line}, column ${at.column}` : ''}`
  }
}

/** The patches of the file. The parser's own message quotes the broken line, so a file that does not parse is refused without it. */
function loadPatches(path: string, contents: string | undefined): Patches {
  try {
    return loadOptionalPatches('host', path) ?? []
  } catch (error) {
    const [failed, quoted] = (error as Error).message.split(` ${path}: `)
    if (quoted === undefined) throw error
    throw new Error(`${failed}: ${parseFault(contents ?? '')}`)
  }
}

/** The config a row has in the settings file as it is now, whatever the row runs with; undefined for one that is disabled or not there. */
export function configNow(ctx: Context, profile: string, path: string, id: string): unknown {
  const row = composition(profile, loadPatches(path, undefined)).get(id)
  return row === undefined || row.disabled ? undefined : interpolate(ctx, row.config)
}

/** Poll file contents so atomic replacements and a removed settings file are observed too. */
export function followSettings(ctx: Context, profile: string, path: string, bootPatches: Patches, reconcile = reconcileProfilePatches) {
  const initial = composition(profile, bootPatches)
  /** The config of each row an edit changed since the boot. */
  let applied = new Map<string, unknown>()
  /** The rows whose put-back failed: what they run is not known, so no config in the file counts as theirs. */
  const unknown = new Set<string>()
  let state: Settings = { pendingRestart: [] }
  let read: string | undefined
  let seen: string | undefined
  let inspected = false
  let stopped = false
  let running: Promise<void> | undefined
  /** Whether a start loads the row. An edit of the config of one it does not load has nothing to apply to, and nothing that could fail. */
  const loads = (row: Row) => ![row.disabled, ...row.within].some((disabled) => interpolate(ctx, disabled))

  /** Give a row its new config through DSH, and its config before that back when DSH cannot. */
  async function reconcileRow(id: string, config: unknown) {
    const before = applied
    const run = () => reconcile(ctx, [...bootPatches, ...[...applied].map(([id, config]) => ({ id, config }))], 'host', [id])
    applied = new Map(before).set(id, config)
    try {
      await run()
      unknown.delete(id)
    } catch (error) {
      applied = new Map(before).set(id, before.has(id) ? before.get(id) : initial.get(id)!.config)
      unknown.add(id)
      await run()
      unknown.delete(id)
      throw error
    }
  }

  /**
   * Throws for a config that the plugin of the row refuses. No Worker or Schedule runs with it yet, but for `claude-code`
   * and `codex` the login directory of each Account it lists is made: `rowWorkers` has no check without that. The services
   * it sees are those that run now, not one that only the restart brings.
   */
  async function check(row: Row) {
    const config = interpolate(ctx, row.config)
    if (row.name === '@system/host/machines') machinesConfig(config)
    else if (row.name === '@system/schedule') (await import(row.name) as typeof import('@system/schedule')).validateSchedules(config)
    else if (isDashboardRow(row) || isWorkRow(row)) (await import(String(row.name)) as { rowConfig(config: unknown): unknown }).rowConfig(config)
    else if (isWorkerRow(row)) (await import(String(row.name)) as { rowWorkers(ctx: Context, config: unknown): Worker[] }).rowWorkers(ctx, config)
  }

  async function apply(row: Row) {
    await check(row)
    // A call of a machine reads the file itself.
    if (row.id === 'machines') return
    if (isDashboardRow(row)) {
      try {
        return await reconcileRow(row.id, row.config)
      } finally {
        // The row that is mounted again, with the new config or with the one put back, has started nothing.
        ;(ctx.get('dashboard') as Dashboard | undefined)?.start()
      }
    }
    if (isWorkerRow(row)) return ctx.work.replaceWorkers(() => reconcileRow(row.id, row.config))
    await ctx.schedule.stop()
    try {
      await reconcileRow(row.id, row.config)
    } finally {
      if (!stopped) ctx.schedule.start()
    }
  }

  async function reload() {
    try {
      let contents: string | undefined
      try { contents = readFileSync(path, 'utf8') } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      // Two reads alike: a file being written is not applied by halves, and a credential saved just before is loaded.
      const settled = contents === read
      read = contents
      if (!settled || (inspected && contents === seen)) return
      inspected = true
      seen = contents
      const refused: string[] = []
      const desired = composition(profile, loadPatches(path, contents), (line) => {
        process.stderr.write(`${line}\n`)
        refused.push(message(line.replace('host: [settings] ', '')))
      })
      const pendingRestart: string[] = []
      for (const id of new Set([...initial.keys(), ...desired.keys()])) {
        const before = initial.get(id)
        const after = desired.get(id)
        // Plugin identity and lifecycle settings always wait for a restart, including those of a row whose config applies live.
        const compared = (row: Row | undefined) => row && appliesLive(before) ? { ...row, config: undefined } : row
        if (!isDeepStrictEqual(compared(before), compared(after))) pendingRestart.push(id)
      }
      state = { ...state, pendingRestart }
      for (const [id, row] of desired) {
        if (!appliesLive(row) && !isWorkRow(row)) continue
        const pending = pendingRestart.includes(id)
        if (!pending && !unknown.has(id) && isDeepStrictEqual(applied.has(id) ? applied.get(id) : initial.get(id)!.config, row.config)) continue
        try {
          if (!loads(row)) continue
          if (!pending) await apply(row)
          // The restart would fail on it.
          else await check(row)
        } catch (error) {
          refused.push(`${id} settings refused: ${message(error)}`)
        }
      }
      state = { pendingRestart, ...(refused.length === 0 ? {} : { reason: `cordis.patch.yml: ${refused.join('; ')}` }) }
    } catch (error) {
      // Nothing of the file was applied, so it is read again even when it comes back as it was.
      inspected = false
      state = { ...state, reason: `cordis.patch.yml: settings refused: ${message(error)}` }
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
