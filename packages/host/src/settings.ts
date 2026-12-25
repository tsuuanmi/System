/** Follow the settings file: apply the config of the Schedule row, of the `ui` row and of the Worker rows, and check that of the `machines` row, which is read at each call, of the `work` row, and of each of the first ones that waits for a restart; all other rows retain their boot settings. */
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import { entryYamlErrorPosition, parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import { type EntryOptions, EntryTree, interpolate, validateOptions } from '@deepseek-ai/cordis-plugin-loader'
import { loadOptionalPatches, reconcileProfilePatches, renderConfigDump } from '@deepseek-ai/dsh-app-boot'
import { isAlias, isMap, isScalar, isSeq, LineCounter, parse, parseDocument } from 'yaml'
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

/** The keys of a row that the Loader reads: the type makes a version with another list fail the typecheck. */
const ROW_KEYS: Record<keyof EntryOptions, true> = { id: true, name: true, config: true, group: true, disabled: true, inject: true, intercept: true, isolate: true }

type Where = (path: (string | number)[]) => string

/** Says the line of `contents` where a key or an item of a list stands, and nothing for one that is not written there. */
function lineIn(contents: string): Where {
  const lines = new LineCounter()
  const document = parseDocument(contents, { lineCounter: lines, logLevel: 'silent' })
  return (path) => {
    let node: unknown = document.contents
    let at: unknown
    for (const step of path) {
      if (isAlias(node)) node = node.resolve(document)
      if (isMap(node)) {
        const pair = node.items.find(({ key }) => String(isScalar(key) ? key.value : key) === step)
        at = pair?.key
        node = pair?.value
      } else at = node = isSeq(node) ? node.items[step as number] : undefined
    }
    const range = (at as { range?: [number, number, number] } | undefined)?.range
    return range ? ` (line ${lines.linePos(range[0]).line})` : ''
  }
}

/** What the patches say that a start passes over without a word. No fault holds a value of the file, which can be a secret. */
function faults(patches: Patches, where: Where): string[] {
  const found: string[] = []
  const configured = new Set<unknown>()
  const look = (row: FileRow, path: (string | number)[], kind: 'patch' | 'insert' | 'row') => {
    const tell = (at: (string | number)[], what: string) => found.push(`${row.id ?? (kind === 'insert' ? 'insert' : 'a row without an id')}: ${at.join('.')}${where([...path, ...at])} ${what}`)
    for (const key of Object.keys(row)) {
      if (kind === 'insert' ? key !== 'id' && key !== 'insert' : !Object.hasOwn(ROW_KEYS, key)) tell([key], kind === 'insert' ? 'has no effect beside insert' : 'is no key of a row and has no effect: a setting of the plugin stands under config')
    }
    if (kind === 'insert') return
    // The Loader's own rule for the options it refuses. A patch gives a part of them: the row has the name, and a group its rows.
    for (const { message, path: at } of validateOptions(kind === 'patch' ? { name: 'of the row', ...row } : row, EntryTree.sep)) {
      if (kind === 'row' || at[0] !== 'config') tell(at as (string | number)[], `is refused: ${message}, and a start leaves out a row that has it`)
    }
    if (row.id === undefined || !('config' in row)) return
    if (configured.has(row.id)) tell(['config'], 'replaces the config that an earlier patch of this file gives the row: only the last one counts')
    configured.add(row.id)
  }
  const inserted = (rows: unknown, path: (string | number)[]) => {
    if (!Array.isArray(rows)) return
    for (const [index, row] of (rows as FileRow[]).entries()) {
      look(row, [...path, index], 'row')
      if (row.group) inserted(row.config, [...path, index, 'config'])
    }
  }
  for (const [index, patch] of patches.entries()) {
    look(patch as FileRow, [index], patch.insert ? 'insert' : 'patch')
    inserted(patch.insert, [index, 'insert'])
  }
  return found
}

/** The patches of the file, undefined when there is none. The parser's own message quotes the broken line, so a file that does not parse is refused without it. */
function loadPatches(path: string, contents: string | undefined): Patches | undefined {
  try {
    return loadOptionalPatches('host', path)
  } catch (error) {
    const [failed, quoted] = (error as Error).message.split(` ${path}: `)
    if (quoted === undefined) throw error
    throw new Error(`${failed}: ${parseFault(contents ?? '')}`)
  }
}

/** The reads in a row, half a second apart, that find no file before it counts as removed: some ten seconds. */
const MISSING_READS = 20
/** The patches last read from each file that is followed, which hold while it is missing and does not count as removed. */
const kept = new Map<string, Patches>()

/** The config a row has in the settings file as it is now, whatever the row runs with; undefined for one that is disabled or not there. */
export function configNow(ctx: Context, profile: string, path: string, id: string): unknown {
  const row = composition(profile, loadPatches(path, undefined) ?? kept.get(path) ?? []).get(id)
  return row === undefined || row.disabled ? undefined : interpolate(ctx, row.config)
}

/** Poll file contents so atomic replacements and a removed settings file are observed too. A file that is missing changes nothing until it counts as removed. */
export function followSettings(ctx: Context, profile: string, path: string, bootPatches: Patches, reconcile = reconcileProfilePatches) {
  const initial = composition(profile, bootPatches)
  // A home without a settings file misses none.
  if (bootPatches.length > 0) kept.set(path, bootPatches)
  let missed = 0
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

  /** The names of the Projects that a `work` row approves; none for a row that a start does not load. */
  async function projects(row: Row | undefined): Promise<string[]> {
    if (!row || !isWorkRow(row) || !loads(row)) return []
    const { workspaces } = (await import(String(row.name)) as typeof import('@system/work')).rowConfig(interpolate(ctx, row.config))
    return workspaces.map(({ name, path }) => name ?? basename(path))
  }

  /** The Schedules whose Project is no workspace, of the running `work` row or of the file: `work` would refuse each of their Firings. */
  async function homeless(desired: Map<string, Row>, patches: Patches, where: Where): Promise<string[]> {
    const row = desired.get('schedule')
    if (row?.name !== '@system/schedule') return []
    try {
      if (!loads(row)) return []
      const known = new Set([...await projects(initial.get('work')), ...await projects(desired.get('work'))])
      const declared = (await import(row.name) as typeof import('@system/schedule')).validateSchedules(interpolate(ctx, row.config))
      const patch = patches.findLastIndex((one) => one.id === row.id && !one.insert && 'config' in one)
      return declared.flatMap(({ project }, index) => known.has(project) ? [] : [`schedule: schedules[${index}].project${where([patch, 'config', 'schedules', index, 'project'])} is no workspace of the work row, neither in this file nor in the running Host, so each Firing would be refused`])
    } catch {
      // A config that does not fit is refused by `check`, which says why.
      return []
    }
  }

  async function reload() {
    try {
      let contents: string | undefined
      try { contents = readFileSync(path, 'utf8') } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      if (contents !== undefined) missed = 0
      else if (kept.has(path)) {
        if (++missed < MISSING_READS) {
          // It is read as a new file when it is back, which also puts its own reason back.
          read = undefined
          inspected = false
          state = { ...state, reason: 'cordis.patch.yml: the file is missing; what it said last holds, and after some ten seconds without it the Host takes it for removed' }
          return
        }
        kept.delete(path)
      }
      // Two reads alike: a file being written is not applied by halves, and a credential saved just before is loaded.
      const settled = contents === read
      read = contents
      if (!settled || (inspected && contents === seen)) return
      inspected = true
      seen = contents
      const refused: string[] = []
      const patches = contents === undefined ? [] : loadPatches(path, contents)
      if (patches === undefined) throw new Error('the file went away while it was read')
      const desired = composition(profile, patches, (line) => {
        process.stderr.write(`${line}\n`)
        refused.push(message(line.replace('host: [settings] ', '')))
      })
      if (contents !== undefined) kept.set(path, patches)
      const where = lineIn(contents ?? '')
      refused.push(...faults(patches, where).map(message))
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
      refused.push(...await homeless(desired, patches, where))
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
