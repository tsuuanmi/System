/**
 * What a Host reports about itself: the state of every row of the composition the Loader mounted.
 *
 * Ported from System v1 (tsuuanmi/system-version-1 at c6276472): `rowsOf` from packages/doctor/src/index.ts.
 */
export type RowState = 'mounted' | 'disabled' | 'not mounted'

export interface Row {
  /** The row's id in the Profile. */
  id: string
  /** The module that provides the plugin. */
  name: string
  state: RowState
}

export interface Readiness {
  /** True when every enabled row is mounted. */
  ready: boolean
  rows: Row[]
}

/** The part of the Loader (cordis-plugin-loader) the report reads. */
export interface LoaderView {
  entries(): Iterable<{ disabled: boolean; fiber?: { state: number }; subtree?: unknown; options: { id: string; name: string; group?: boolean | null } }>
}

/** `FiberState.ACTIVE` of @deepseek-ai/cordis, a const enum that type stripping cannot import. */
const ACTIVE = 2

/**
 * Every row of the effective composition, in the Loader's order. A group, and the include that reads the Profile file,
 * only hold rows that `entries()` lists on their own.
 */
export function readiness(loader: LoaderView | undefined): Readiness {
  const rows: Row[] = []
  for (const entry of loader?.entries() ?? []) {
    if (entry.options.group || entry.subtree) continue
    const state: RowState = entry.disabled ? 'disabled' : entry.fiber?.state === ACTIVE ? 'mounted' : 'not mounted'
    rows.push({ id: entry.options.id, name: entry.options.name, state })
  }
  return { ready: rows.length > 0 && rows.every((row) => row.state !== 'not mounted'), rows }
}
