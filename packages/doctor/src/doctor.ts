/**
 * `system doctor`: which rows of the effective composition (read from the Loader) are mounted, and
 * whether durable storage answers. Required rows missing make the report fail
 * closed; an optional row may be disabled by config without failing it.
 */

/** A row of the effective composition, as the Loader holds it. */
export interface RowStatus {
  id: string
  /** The package the row mounts. */
  name: string
  mounted: boolean
  required: boolean
}

/** The rows System cannot run without; the doctor fails closed when one is not mounted. Any other row, listed or added by a profile patch, is optional. */
export const REQUIRED_ROWS: readonly string[] = ['storage', 'storage-sqlite', 'storage-domain', 'attachment-local', 'artifacts', 'work', 'subprocess']

/** The storage backend Work records must use (ADR-0004 decision 9). */
export const REQUIRED_BACKEND = 'sqlite'

export interface StorageStatus {
  ok: boolean
  backend: string
  detail: string
}

/** Whether a Host answers on the home's socket; reported, never a failure of the doctor. */
export interface HostStatus {
  answering: boolean
  /** The Host's socket accepted the connection but the Host gave no sign of life in time: it is running and busy (or hung), which is unknown, not "no Host". */
  busy?: boolean
  detail: string
}

interface DoctorReport {
  ok: boolean
  versions: { node: string; dsh: string }
  rows: RowStatus[]
  storage: StorageStatus
  host: HostStatus
  /** psi-1: the line about CPU pressure (reported, never a failure). */
  cpuPressure: string
  problems: string[]
}

/** What the doctor reads from the running host; a seam so tests need no host. */
export interface DoctorHost {
  /** Every row of the effective composition, in order. */
  rows(): RowStatus[]
  dshVersion(): string
  probeStorage(): Promise<StorageStatus>
  probeHost(): Promise<HostStatus>
  /** The line `cpu pressure: <n>%` or `cpu pressure: not available`; absent where the host cannot say. */
  cpuPressure?(): string
}

export async function runDoctor(host: DoctorHost): Promise<DoctorReport> {
  const rows = host.rows()
  const problems: string[] = []
  for (const row of rows) {
    if (row.required && !row.mounted) problems.push(`required row ${row.id} (${row.name}) is not mounted`)
  }
  const storageMounted = REQUIRED_ROWS.filter((id) => id.startsWith('storage')).every((id) => rows.some((row) => row.id === id && row.mounted))
  const storage = storageMounted
    ? await host.probeStorage()
    : { ok: false, backend: REQUIRED_BACKEND, detail: 'not probed: storage rows are not mounted' }
  if (storageMounted && !storage.ok) problems.push(`storage probe failed: ${storage.detail}`)
  return {
    ok: problems.length === 0,
    versions: { node: process.version, dsh: host.dshVersion() },
    rows,
    storage,
    host: await host.probeHost(),
    cpuPressure: host.cpuPressure?.() ?? 'cpu pressure: not available',
    problems,
  }
}

export function formatReport(report: DoctorReport): string {
  const lines = [`system doctor: ${report.ok ? 'ok' : 'FAILED'}`, `  node ${report.versions.node}, dsh ${report.versions.dsh}`]
  for (const row of report.rows) {
    const state = row.mounted ? 'mounted' : row.required ? 'MISSING' : 'disabled'
    lines.push(`  ${row.id.padEnd(17)} ${state.padEnd(8)} ${row.required ? 'required' : 'optional'}  ${row.name}`)
  }
  lines.push(`  storage probe     ${report.storage.ok ? 'ok' : 'failed'}  backend ${report.storage.backend}: ${report.storage.detail}`)
  lines.push(`  host              ${report.host.answering ? 'answering' : report.host.busy ? 'busy' : 'not answering'}: ${report.host.detail}`)
  lines.push(`  ${report.cpuPressure}`)
  for (const problem of report.problems) lines.push(`  problem: ${problem}`)
  return `${lines.join('\n')}\n`
}
