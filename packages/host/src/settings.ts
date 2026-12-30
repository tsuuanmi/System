/** Follow the settings file: apply the config of the Schedule row, of the `ui` and `mcp` rows and of the Worker rows, and check that of the `machines` row, which is read at each call of a machine, as the entries of the `mcp` row are, of the `work` row, and of each of the first ones that waits for a restart; all other rows retain their boot settings. */
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import { applyEntryPatches, entryYamlErrorPosition, parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import { EntryTree, interpolate, validateOptions } from '@deepseek-ai/cordis-plugin-loader'
import { loadOptionalPatches, reconcileProfilePatches, renderConfigDump } from '@deepseek-ai/dsh-app-boot'
import { parse } from 'yaml'
import type { Result } from '@system/api'
import type {} from '@system/schedule'
import type { Beside } from '@system/ui/beside'
import type { Worker } from '@system/work'
import { machinesConfig } from './machines.ts'

export type Patches = NonNullable<ReturnType<typeof loadOptionalPatches>>
type Settings = NonNullable<Result<'host.status'>['settings']>
interface FileRow {
  id: string
  config?: unknown
  group?: boolean
  [key: string]: unknown
}
/** `within` holds the `disabled` of each group around the row that has one: a start loads no row of a disabled group. */
interface Row extends FileRow {
  within: unknown[]
}

/** The rows the Profile and these patches make, with `!!js` expressions left unevaluated. `warn` is told of each patch that reaches no row; without it stderr is. */
function rowsOf(profile: string, patches: Patches, warn?: (line: string) => void): FileRow[] {
  const yaml = renderConfigDump('host', profile, [{ label: 'settings', patches }], warn)
  return parse(yaml, { customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value: string) => ({ __jsExpr: value }) }] }) as FileRow[]
}

/** The rows the Profile and these patches make, by id. */
export const composition = (profile: string, patches: Patches) => byId(rowsOf(profile, patches))

function byId(rows: FileRow[]): Map<string, Row> {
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
/** The service of each row that runs a process beside the Host; the module of such a row exports `rowConfig`, which refuses a config that does not fit. */
const BESIDE: Record<string, string> = { '@system/ui/row': 'dashboard', '@system/mcp/row': 'mcpAccess' }
const isBesideRow = (row: Row) => Object.hasOwn(BESIDE, String(row.name))
/** The row that other devices reach the Host by: a `disabled` on it ends their access without waiting for the restart. */
const isAccessRow = (row: Row) => row.name === '@system/mcp/row'
/** The `work` row exports `rowConfig` too. Its config waits for a restart. */
const isWorkRow = (row: Row) => row.name === '@system/work'
const appliesLive = (row: Row | undefined) => row !== undefined && (row.id === 'schedule' || row.id === 'machines' || isBesideRow(row) || isWorkerRow(row))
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

/** What a reason calls a row that has no id. */
const UNNAMED = 'a row without an id'

/** Whether a row was written without an id: `placed` names it by its place, and leaves one alone that only a later patch makes a row of a group. */
const isUnnamed = (id: unknown) => id === undefined || String(id).startsWith('\0')
const called = (id: string) => (isUnnamed(id) ? UNNAMED : id)

/** A copy of patches as the file has them, where each row written without an id has one made of its place: DSH gives it another one at every read. */
function placed(patches: Patches): Patches {
  const own = structuredClone(patches)
  const name = (rows: unknown, path: string) => {
    if (!Array.isArray(rows)) return
    for (const [index, row] of (rows as (FileRow | null)[]).entries()) {
      if (typeof row !== 'object' || row === null) continue
      row.id ||= `\0${path}.${index}`
      if (row.group) name(row.config, `${path}.${index}.config`)
    }
  }
  for (const [index, patch] of own.entries()) for (const key of ['insert', 'config']) name(patch[key], `${index}.${key}`)
  return own
}

/** Whether a plain value stands among the rows of an `insert`: a start fails on it, also in a patch that reaches no row. */
const holdsPlain = (rows: unknown): boolean =>
  Array.isArray(rows) && rows.some((row: FileRow | string | null) => typeof row !== 'object' || row === null || (row.group && holdsPlain(row.config)))

/** Each of the rows and the rows in it, without the plain values. The Loader mounts those of a `cordis:group` whatever its `group` says. */
function* everyRow(rows: unknown[]): Generator<FileRow> {
  for (const row of rows as (FileRow | string | null)[]) {
    if (typeof row !== 'object' || row === null) continue
    yield row
    if ((row.group || row.name === 'cordis:group') && Array.isArray(row.config)) yield* everyRow(row.config)
  }
}

/** The rows whose config a patch replaces that an earlier patch gave. */
function replaced(profile: string, patches: Patches): string[] {
  const base = parseEntryYaml(readFileSync(profile, 'utf8')) as Parameters<typeof applyEntryPatches>[0]
  const after = (count: number) => applyEntryPatches(base, patches.slice(0, count))
  return patches.flatMap(({ id, insert, ...given }, index) => {
    if (!id || insert || !('config' in given)) return []
    // DSH skips a patch that does not fit its row, and says so.
    const owner = after(index + 1).index.key(id, 'config')
    if (owner.type !== 'patch' || owner.index !== index) return []
    const before = after(index)
    const row = [...everyRow(before.data)].find((row) => row.id === id)
    return row && 'config' in row && before.index.key(id, 'config').type !== 'file' ? [id] : []
  })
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

/** The config that each of these rows has in the settings file as it is now, all from one read, whatever the row runs with; undefined for one that is disabled or not there, and only for that. */
export function configNow<Id extends string>(ctx: Context, profile: string, path: string, ...ids: Id[]): Record<Id, unknown> {
  const rows = composition(profile, loadPatches(path, undefined) ?? kept.get(path) ?? [])
  return Object.fromEntries(
    ids.map((id) => {
      const row = rows.get(id)
      return [id, row === undefined || row.disabled ? undefined : interpolate(ctx, row.config ?? {})]
    }),
  ) as Record<Id, unknown>
}

/** Poll file contents so atomic replacements and a removed settings file are observed too. `written` is a copy of `bootPatches` from before the boot, which gives the rows without an id one. A file that is missing changes nothing until it counts as removed. */
export function followSettings(ctx: Context, profile: string, path: string, bootPatches: Patches, written: Patches, reconcile = reconcileProfilePatches) {
  const initial = composition(profile, placed(written))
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

  const workersOf = async (row: Row) =>
    ((await import(String(row.name))) as { rowWorkers(ctx: Context, config: unknown): Worker[] }).rowWorkers(ctx, interpolate(ctx, row.config))

  /**
   * Throws for a config that the plugin of the row refuses. No Worker or Schedule runs with it yet, but for `claude-code`
   * and `codex` the login directory of each Account it lists is made: `rowWorkers` has no check without that. The services
   * it sees are those that run now, not one that only the restart brings.
   */
  async function check(row: Row) {
    const config = interpolate(ctx, row.config)
    if (row.name === '@system/host/machines') machinesConfig(config)
    else if (row.name === '@system/schedule') ((await import(row.name)) as typeof import('@system/schedule')).validateSchedules(config)
    else if (isBesideRow(row) || isWorkRow(row)) ((await import(String(row.name))) as { rowConfig(config: unknown): unknown }).rowConfig(config)
    else if (isWorkerRow(row)) await workersOf(row)
  }

  /** Give a row that runs a process beside the Host its new config, and start what it keeps. */
  async function reconcileBeside(row: Row, config: unknown) {
    try {
      await reconcileRow(row.id, config)
    } finally {
      // The row that is mounted again, with the new config or with the one put back, has started nothing.
      ;(ctx.get(BESIDE[String(row.name)]!) as Beside | undefined)?.start()
    }
  }

  async function apply(row: Row) {
    await check(row)
    // A call of a machine reads the file itself.
    if (row.id === 'machines') return
    if (isBesideRow(row)) return reconcileBeside(row, row.config)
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
    const { workspaces } = ((await import(String(row.name))) as typeof import('@system/work')).rowConfig(interpolate(ctx, row.config))
    return workspaces.map(({ name, path }) => name ?? basename(path))
  }

  /** The Schedules whose Project is no workspace, of the running `work` row or of the file, and has no directory in the Host home: `work` would refuse each of their Firings. */
  async function homeless(desired: Map<string, Row>): Promise<string[]> {
    const row = desired.get('schedule')
    if (row?.name !== '@system/schedule') return []
    try {
      if (!loads(row)) return []
      const known = new Set([...(await projects(initial.get('work'))), ...(await projects(desired.get('work')))])
      const declared = ((await import(row.name)) as typeof import('@system/schedule')).validateSchedules(interpolate(ctx, row.config))
      const { hasNotes } = await import('@system/work')
      const faults = await Promise.all(
        declared.map(async ({ project }, index) =>
          known.has(project) || (await hasNotes(process.env.DSH_HOME, project))
            ? []
            : [
                `schedule: schedules[${index}].project is no workspace of the work row, neither in this file nor in the running Host, and has no directory under projects/ in the Host home, so each Firing would be refused`,
              ],
        ),
      )
      return faults.flat()
    } catch {
      // A config that does not fit is refused by `check`, which says why.
      return []
    }
  }

  /** The Accounts that two rows of the file list, looked for while a Worker row waits for the restart: a start fails on them, and a live edit is refused by `registerWorker`. */
  async function listedTwice(desired: Map<string, Row>, pending: string[]): Promise<string[]> {
    const rows = [...desired].filter(([, row]) => isWorkerRow(row))
    if (!rows.some(([id]) => pending.includes(id))) return []
    const listing = new Map<string, string>()
    const found: string[] = []
    for (const [id, row] of rows) {
      // A config that does not fit is refused by `check`, which says why.
      const workers = await (async () => (loads(row) ? workersOf(row) : []))().catch(() => [])
      for (const { ref } of workers) {
        const first = listing.get(ref)
        if (first === undefined) listing.set(ref, id)
        else found.push(`${called(id)}: the row ${called(first)} lists the Account ${ref} too, and a start fails on that`)
      }
    }
    return found
  }

  async function reload() {
    try {
      let contents: string | undefined
      try {
        contents = readFileSync(path, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      if (contents !== undefined) missed = 0
      else if (kept.has(path)) {
        if (++missed < MISSING_READS) {
          // It is read as a new file when it is back, which also puts its own reason back.
          read = undefined
          inspected = false
          state = {
            ...state,
            reason: 'cordis.patch.yml: the file is missing; what it said last holds, and after some ten seconds without it the Host takes it for removed',
          }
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
      if (patches.some(({ insert }) => holdsPlain(insert))) refused.push(`${UNNAMED} is no mapping but a plain value, and a start fails on it`)
      const own = placed(patches)
      const rows = rowsOf(profile, own, (line) => {
        process.stderr.write(`${line}\n`)
        refused.push(message(line.replace('host: [settings] ', '')))
      })
      if (contents !== undefined) kept.set(path, patches)
      const desired = byId(rows)
      for (const id of desired.keys()) if (id?.startsWith?.('\0')) refused.push(`${UNNAMED}: give it one, by which pendingRestart and a patch can name it`)
      for (const id of replaced(profile, own))
        refused.push(message(`${called(id)}: config replaces the config that an earlier patch of this file gives the row: only the last one counts`))
      // The Loader's own rule for the options it refuses.
      for (const row of everyRow(rows))
        for (const issue of validateOptions(row, EntryTree.sep)) refused.push(message(`${called(row.id)}: ${issue.message}, and a start refuses the row`))
      const pendingRestart: string[] = []
      for (const id of new Set([...initial.keys(), ...desired.keys()])) {
        const before = initial.get(id)
        const after = desired.get(id)
        // Plugin identity and lifecycle settings always wait for a restart, including those of a row whose config applies live. A row without an id cannot be reached live.
        const compared = (row: Row | undefined) => (row && !isUnnamed(id) && appliesLive(before) ? { ...row, config: undefined } : row)
        if (!isDeepStrictEqual(compared(before), compared(after))) pendingRestart.push(id)
      }
      // The file can give a row no id or a number for one; `reason` tells of such a row, and the contract takes only texts.
      const named = pendingRestart.filter((id) => typeof id === 'string' && !isUnnamed(id))
      state = { ...state, pendingRestart: named }
      for (const [id, row] of desired) {
        if (!appliesLive(row) && !isWorkRow(row)) continue
        const pending = pendingRestart.includes(id)
        if (!pending && !unknown.has(id) && isDeepStrictEqual(applied.has(id) ? applied.get(id) : initial.get(id)!.config, row.config)) continue
        try {
          if (!loads(row)) {
            // Without settings the row runs nothing. What a start did not load runs nothing as it is.
            const before = initial.get(id)
            if (before && isAccessRow(before) && loads(before)) await reconcileBeside(before, {})
            continue
          }
          // What the row that gives access says beside its config can wait for the restart; an entry taken out of it cannot.
          if (!pending || (isAccessRow(row) && initial.get(id)?.name === row.name && loads(initial.get(id)!))) await apply(row)
          // The restart would fail on it.
          else await check(row)
        } catch (error) {
          refused.push(`${called(id)} settings refused: ${message(error)}`)
        }
      }
      refused.push(...(await listedTwice(desired, pendingRestart)), ...(await homeless(desired)))
      state = { pendingRestart: named, ...(refused.length === 0 ? {} : { reason: `cordis.patch.yml: ${refused.join('; ')}` }) }
    } catch (error) {
      // Nothing of the file was applied, so it is read again even when it comes back as it was.
      inspected = false
      state = { ...state, reason: `cordis.patch.yml: settings refused: ${message(error)}` }
    }
  }
  const timer = setInterval(() => {
    if (!running)
      running = reload().finally(() => {
        running = undefined
      })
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
