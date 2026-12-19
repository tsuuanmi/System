/**
 * The `host` row. Once DSH has committed startup it reports the state of every row of the composition; `check` then
 * exits, 0 when every enabled row is mounted and 1 otherwise.
 *
 * Ported from System v1 (tsuuanmi/system-version-1 at c6276472): `rowsOf` from packages/doctor/src/index.ts and the
 * wait for readiness from packages/cli/src/row.ts.
 */
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-cmdline'

export const name = 'system-host'
export const inject = ['cmdlineArgs', 'appExit', 'appReady']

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

/** Every row of the effective composition, in the Loader's order. A group only holds rows that `entries()` lists on their own. */
export function readiness(loader: LoaderView | undefined): Readiness {
  const rows: Row[] = []
  for (const entry of loader?.entries() ?? []) {
    if (entry.options.group || entry.subtree) continue
    const state: RowState = entry.disabled ? 'disabled' : entry.fiber?.state === ACTIVE ? 'mounted' : 'not mounted'
    rows.push({ id: entry.options.id, name: entry.options.name, state })
  }
  return { ready: rows.length > 0 && rows.every((row) => row.state !== 'not mounted'), rows }
}

export interface Config {}
export const Config: Schema<Config> = Schema.object({})

const USAGE = 'usage: host check    boot the Profile, print the state of every row as JSON, and exit\n'

export function apply(ctx: Context, _config: Config): void {
  const exit = ctx.appExit!
  const args = ctx.cmdlineArgs!.get()
  // Startup must commit first: a row that fails to mount fails the boot, and DSH reports that itself.
  ctx.appReady!.onReady(() => {
    if (args.length !== 1 || args[0] !== 'check') {
      process.stderr.write(USAGE)
      exit(2)
      return
    }
    const report = readiness(ctx.get('loader' as never) as LoaderView | undefined)
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    exit(report.ready ? 0 : 1)
  })
}
