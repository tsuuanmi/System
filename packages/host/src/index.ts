/** What a Host reports about itself: the state of every row of the composition the Loader mounted. */
import { EntryTree, validateOptions } from '@deepseek-ai/cordis-plugin-loader'
import type { Result } from '@system/api'

export type RowState = 'mounted' | 'disabled' | 'not mounted'

export interface Row {
  /** The row's id in the Profile. */
  id: string
  /** The module that provides the plugin. */
  name: string
  state: RowState
}

export interface Readiness {
  /** True when every enabled row that the Loader took is mounted. One that it left out for its options is told as `not mounted` and does not keep the Host from serving. */
  ready: boolean
  rows: Row[]
}

/** The part of the Loader (cordis-plugin-loader) the reports read. `effectiveConfig` is what the running plugin was given. */
interface Entry {
  disabled: boolean
  fiber?: { state: number; effectiveConfig?: unknown }
  subtree?: unknown
  /** The rows a group or an include lists, also those the Loader refused and only logged. */
  subgroup?: { data: unknown[] }
  options: { id: string; name: string; group?: boolean | null }
}

export interface LoaderView {
  entries(): Iterable<Entry>
}

/** `FiberState.ACTIVE` of @deepseek-ai/cordis, a const enum that type stripping cannot import. */
const ACTIVE = 2

const stateOf = (entry: Entry): RowState => (entry.disabled ? 'disabled' : entry.fiber?.state === ACTIVE ? 'mounted' : 'not mounted')

/**
 * Every row of the effective composition, in the Loader's order. A group, and the include that reads the Profile file,
 * only hold rows that `entries()` lists on their own. The rows that the Loader left out come last.
 */
export function readiness(loader: LoaderView | undefined): Readiness {
  const rows: Row[] = []
  const leftOut: Row[] = []
  for (const entry of loader?.entries() ?? []) {
    for (const options of entry.subgroup?.data ?? []) {
      if (validateOptions(options, EntryTree.sep).length === 0) continue
      const { id, name } = (options ?? {}) as { id?: unknown; name?: unknown }
      leftOut.push({ id: String(id), name: String(name), state: 'not mounted' })
    }
    if (entry.options.group || entry.subtree) continue
    rows.push({ id: entry.options.id, name: entry.options.name, state: stateOf(entry) })
  }
  return { ready: rows.length > 0 && rows.every((row) => row.state !== 'not mounted'), rows: [...rows, ...leftOut] }
}

type Sandboxes = Result<'status'>['host']['sandbox']

/** The rows with a `sandbox` setting, and the plugin that gives it its meaning: each refuses a value that is no boolean, and is off without one. */
const SANDBOXED: Record<keyof Sandboxes, string> = {
  'claude-code': '@system/runtime/claude-code',
  codex: '@system/runtime/codex',
  checks: '@system/verification/checks',
}

/** Whether each mounted row of these runs with its sandbox on, whatever the settings file says by now. */
export function sandboxes(loader: LoaderView | undefined): Sandboxes {
  const told: Sandboxes = {}
  for (const [id, plugin] of Object.entries(SANDBOXED) as [keyof Sandboxes, string][]) {
    const entry = [...(loader?.entries() ?? [])].find(({ options }) => options.id === id)
    if (!entry || stateOf(entry) !== 'mounted') continue
    const config = entry.fiber!.effectiveConfig as { sandbox?: boolean } | null | undefined
    told[id] = entry.options.name !== plugin ? 'unknown' : config?.sandbox ? 'on' : 'off'
  }
  return told
}
