/**
 * Whether what a port returned fits the ledger and the client contract. A port's types do not hold at run time, and a
 * record that does not fit its schema stops the row at its next start, for every Work. A result is checked where it comes
 * in, before the outcome is queued; `mustFit` is the last guard, at the write. What is checked is what is used and stored:
 * the fields of the port's type, each read once, in their JSON form.
 */
import { gitTree, quota, unavailable, usage, workerReport, type Quota, type Usage } from '@system/api'
import { z } from 'zod'
import type { CheckResult, Left, WorkerResult } from './ports.ts'

const text = z.string().optional()
/** The parts of a result the controller reads, without the figures. */
const workerResult = z.object({
  status: z.enum(['succeeded', 'failed', 'cancelled']),
  report: workerReport.optional(),
  change: gitTree.optional(),
  unavailable: unavailable.optional(),
  blocked: z.boolean().optional(),
  timedOut: z.boolean().optional(),
  text,
  reason: text,
  summary: text,
  log: text,
  prompt: text,
  model: text,
})
const leftBehind = z.object({ change: gitTree.optional(), reason: text })
const figures = z.object({ quota: quota.optional(), usage: usage.optional() })
const checkResult = z.object({
  commit: z.string(),
  exitCode: z.number().int().nullable(),
  signal: z.string().nullable(),
  timedOut: z.boolean(),
  /** Rounded for the record, so a fraction fits. */
  durationMs: z.number().max(Number.MAX_SAFE_INTEGER),
  stdout: z.string(),
  stderr: z.string(),
  machine: text,
  returned: text,
  returnedStdout: text,
  returnedStderr: text,
})

type Issues = readonly z.core.$ZodIssue[]
const issuesOf = (schema: z.ZodType, value: unknown): Issues => schema.safeParse(value).error?.issues ?? []
/**
 * One line that names each field, at most five and each cut short: a port can get any number of them wrong, and one issue
 * names every unknown key, however many and long.
 */
const describe = (issues: Issues): string =>
  issues
    .slice(0, 5)
    .map(({ path, message }) => `${path.map(String).join('.') || 'the result'}: ${message}`.slice(0, 150))
    .join('; ')
    .replace(/\s+/g, ' ')

/** The JSON form, which is what the store keeps. A value that has none becomes `null`, which `plain` marks. */
function jsonForm(value: unknown): unknown {
  try {
    const written = JSON.stringify(value)
    return written === undefined ? undefined : JSON.parse(written)
  } catch {
    return null
  }
}

/**
 * The fields `names` of what a port returned, as one plain object: a getter of a class is read as a value is, and any other
 * field is ignored. What is no object stays as it is, for the schema to refuse.
 */
function plain<T>(returned: T, names: readonly string[]): T {
  if (typeof returned !== 'object' || returned === null || Array.isArray(returned)) return returned
  return Object.fromEntries(
    names.flatMap((name) => {
      const own = (returned as Record<string, unknown>)[name]
      const value = jsonForm(own)
      // A `null` the port did not say is none a schema may take: NaN is refused by each.
      return value === undefined ? [] : [[name, value === null && own !== null ? Number.NaN : value]]
    }),
  ) as T
}

type Figures = { quota?: Quota; usage?: Usage }

/** `found` without a `quota` or `usage` that does not fit, each said on stderr. `source` names the Attempt or the Worker. */
function leaveOut<T extends Figures>(found: T, source: string): T {
  const kept = { ...found }
  const issues = issuesOf(figures, kept)
  for (const field of ['quota', 'usage'] as const) {
    const own = issues.filter(({ path }) => path[0] === field)
    if (own.length === 0) continue
    process.stderr.write(`work: the ${field} of ${source} does not fit and is left out: ${describe(own)}\n`)
    delete kept[field]
  }
  return kept
}

/** A Worker's answer about its quota as the controller can use it. */
export function fitFigures<T extends Figures & { unavailable?: unknown }>(answer: T, source: string): T {
  return leaveOut(plain(answer, ['quota', 'usage', 'unavailable']), source)
}

/** The result as the controller can use it: a wrong figure is left out, and any other part that does not fit fails the Attempt. */
export function fitWorkerResult(returned: WorkerResult, attempt: string): WorkerResult {
  const found = plain(returned, [...Object.keys(workerResult.shape), ...Object.keys(figures.shape)])
  const result = leaveOut(found, `Attempt ${attempt}`)
  const issues = issuesOf(workerResult, found)
  if (issues.length === 0) return result
  // A result that is wrong in one part vouches for no change, report or text; what tells how the Attempt went is kept.
  const { status, report: _report, change: _change, text: _text, ...kept } = result
  for (const { path } of issues) delete kept[path[0] as keyof typeof kept]
  // Only a Worker that said it failed was unavailable: otherwise the step would open again for another.
  if (status !== 'failed') delete kept.unavailable
  return { ...kept, status: 'failed', reason: `the Worker returned a result that does not fit: ${describe(issues)}` }
}

/** What an ended Attempt left, as the record can hold it: the Attempt is lost either way, so a part that does not fit costs only the change. */
export function fitLeft(returned: Left): Left {
  const left = plain(returned, Object.keys(leftBehind.shape))
  const issues = issuesOf(leftBehind, left)
  return issues.length === 0 ? left : { reason: `nothing was kept: the Worker answered with what does not fit: ${describe(issues)}` }
}

/** A Check runner's result as the controller can use it, or why it is no Verdict. */
export function fitCheckResult(returned: CheckResult): { result: CheckResult } | { misfit: string } {
  const result = plain(returned, Object.keys(checkResult.shape))
  const issues = issuesOf(checkResult, result)
  return issues.length === 0 ? { result } : { misfit: `the Check runner returned a result that does not fit: ${describe(issues)}` }
}

/** Refuse to write what the store could not read again: the value, and the JSON form the store writes of it. */
export function mustFit(schema: z.ZodType, value: unknown): void {
  let issues = issuesOf(schema, value)
  if (issues.length === 0) issues = issuesOf(schema, jsonForm(value))
  if (issues.length > 0) throw new Error(`the ledger refuses what does not fit its schema: ${describe(issues)}`)
}
