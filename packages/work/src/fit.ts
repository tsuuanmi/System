/**
 * Whether what a port returned fits the ledger and the client contract. A port's types do not hold at run time, and a
 * record that does not fit its schema stops the row at its next start, for every Work. A result is checked where it comes
 * in, before the outcome is queued; `mustFit` is the last guard, at the write.
 */
import { gitTree, quota, unavailable, usage, workerReport, type Quota, type Usage } from '@system/api'
import { z } from 'zod'
import type { CheckResult, WorkerResult } from './ports.ts'

const text = z.string().optional()
/** The parts of a result the controller reads, without the figures. */
const workerResult = z.object({
  status: z.enum(['succeeded', 'failed', 'cancelled']),
  report: workerReport.optional(),
  change: gitTree.optional(),
  unavailable: unavailable.optional(),
  text,
  reason: text,
  summary: text,
  log: text,
  prompt: text,
  model: text,
})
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
})

type Issues = readonly z.core.$ZodIssue[]
const issuesOf = (schema: z.ZodType, value: unknown): Issues => schema.safeParse(value).error?.issues ?? []
/** One line that names each field, at most five: a port can get any number of them wrong. */
const describe = (issues: Issues): string =>
  issues.slice(0, 5).map(({ path, message }) => `${path.map(String).join('.') || 'the result'}: ${message}`).join('; ').replace(/\s+/g, ' ')

/** `found` without a `quota` or `usage` that does not fit, each said on stderr. `source` names the Attempt or the Worker. */
export function fitFigures<T extends { quota?: Quota; usage?: Usage }>(found: T, source: string): T {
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

/** The result as the controller can use it: a wrong figure is left out, and any other part that does not fit fails the Attempt. */
export function fitWorkerResult(returned: WorkerResult, attempt: string): WorkerResult {
  const result = fitFigures(returned, `Attempt ${attempt}`)
  const issues = issuesOf(workerResult, returned)
  if (issues.length === 0) return result
  // A result that is wrong in one part vouches for no change, report or text; what tells how the Attempt went is kept.
  const { status, report: _report, change: _change, text: _text, ...kept } = result
  for (const { path } of issues) delete kept[path[0] as keyof typeof kept]
  // Only a Worker that said it failed was unavailable: otherwise the step would open again for another.
  if (status !== 'failed') delete kept.unavailable
  return { ...kept, status: 'failed', reason: `the Worker returned a result that does not fit: ${describe(issues)}` }
}

/** Why a Check runner's result is no Verdict, or nothing when it fits. */
export function checkMisfit(result: CheckResult): string | undefined {
  const issues = issuesOf(checkResult, result)
  return issues.length === 0 ? undefined : `the Check runner returned a result that does not fit: ${describe(issues)}`
}

/** Refuse to write what the store could not read again. */
export function mustFit(schema: z.ZodType, value: unknown): void {
  const issues = issuesOf(schema, value)
  if (issues.length > 0) throw new Error(`the ledger refuses what does not fit its schema: ${describe(issues)}`)
}
