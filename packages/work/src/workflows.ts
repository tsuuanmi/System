/** The Workflow files distributed with the Host; a Work pins its definition at admission. */
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { checkStepSchema, workerStepSchema, workflowSchema, type Workflow } from './record.ts'
import { taskDeclaration } from './task.ts'

const fileWorkerStep = workerStepSchema.omit({ provider: true })
/**
 * A pool: its steps once for each lane. A Work has as many lanes as it asks for, or one for each provider that offers the
 * capability of the first step when it is admitted, and at least `lanes`. A lane's steps are named `<pool>-<n>.<step>`, and
 * routing picks the Account of its first step when that starts; a later step that reads the pool reads the last step of
 * every lane left.
 * A lane whose step fails drops out, and the pool goes on while `min` reports, of any provider, can still come.
 */
const poolSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('pool'),
  /** The fewest reports a Work may ask for and the fewest it needs to go on; one by default. */
  min: z.number().int().positive().optional(),
  /** The fewest lanes of a Work that asks for no number, each of another Account; `min` where it is absent or lower. */
  lanes: z.number().int().positive().optional(),
  steps: z.array(fileWorkerStep).min(1),
}).strict()
const fileSchema = z.object({
  id: z.string().min(1),
  version: z.number().int().positive(),
  task: taskDeclaration,
  steps: z.array(z.discriminatedUnion('kind', [fileWorkerStep, checkStepSchema, poolSchema])).min(1),
}).strict()
/** A Workflow as its file declares it, before admission expands its pools. */
export type WorkflowFile = z.infer<typeof fileSchema>

/** The fewest lanes a pool gets when a Work asks for no number. */
const fewest = (pool: z.infer<typeof poolSchema>): number => Math.max(pool.min ?? 1, pool.lanes ?? 1)

/** The Workflow a Work pins: each pool expanded to `lanes` lanes, by default one for each provider among the Accounts `ableOf` names for its capability, and at least the pool's own `lanes`. */
export function expandPools(file: WorkflowFile, ableOf: (capability: string, least: number) => readonly { account: string; provider: string }[], lanes?: number): Workflow {
  const members = new Map<string, string[]>()
  const pools: NonNullable<Workflow['pools']> = []
  const steps = file.steps.flatMap((step) => {
    if (step.kind !== 'pool') return [step.kind === 'worker' && step.reads !== undefined ? { ...step, reads: step.reads.flatMap((read) => members.get(read) ?? [read]) } : step]
    const capability = step.steps[0]!.capability
    const min = step.min ?? 1
    const least = lanes === undefined ? fewest(step) : min
    const able = ableOf(capability, least)
    const accounts = [...new Set(able.map((one) => one.account))].sort()
    if (accounts.length < least) throw new Error(`the pool ${step.id} needs ${least} Account${least === 1 ? '' : 's'} with ${capability}; this Host has ${accounts.length}${accounts.length ? `: ${accounts.join(', ')}` : ''}${min === 1 && accounts.length === 1 ? '; for one report, ask with reports: 1' : ''}`)
    const providers = new Set(able.map((one) => one.provider)).size
    const inner = new Set(step.steps.map((one) => one.id))
    const names = Array.from({ length: lanes ?? Math.max(least, providers) }, (_, index) => `${step.id}-${index + 1}`)
    members.set(step.id, names.map((lane) => `${lane}.${step.steps.at(-1)!.id}`))
    pools.push({ id: step.id, min, members: names.map((lane) => ({ lane, steps: step.steps.map((one) => `${lane}.${one.id}`) })) })
    return names.flatMap((lane) => step.steps.map((one) => ({
      ...one,
      id: `${lane}.${one.id}`,
      ...(one.reads === undefined ? {} : { reads: one.reads.map((read) => (inner.has(read) ? `${lane}.${read}` : read)) }),
    })))
  })
  return workflowSchema.parse({ ...file, steps, ...(pools.length ? { pools } : {}) })
}

/** The file expanded over stand-in Accounts, as many as its largest pool needs: the shape of its steps, whichever Accounts answer. */
export function shapeOf(file: WorkflowFile): Workflow {
  const most = Math.max(1, ...file.steps.map((step) => (step.kind === 'pool' ? fewest(step) : 1)))
  return expandPools(file, () => Array.from({ length: most }, (_, index) => ({ account: `account-${index + 1}`, provider: `provider-${index + 1}` })))
}

/** Refusals name the file; a file declares its Task and worker, check or pool steps, and must hold once its pools are expanded. */
export function parseWorkflow(text: string, file: string): WorkflowFile {
  let data: unknown
  try {
    data = parse(text)
  } catch (error) {
    throw new Error(`the Workflow file ${file} is not valid YAML: ${error instanceof Error ? error.message : String(error)}`)
  }
  const parsed = fileSchema.safeParse(data)
  if (!parsed.success) throw new Error(`the Workflow file ${file} is not a valid Workflow: ${z.prettifyError(parsed.error)}`)
  if (basename(file) !== `${parsed.data.id}.yml`) throw new Error(`the Workflow file ${file} holds the id ${parsed.data.id}: a file is named <id>.yml`)
  try {
    shapeOf(parsed.data)
  } catch (error) {
    throw new Error(`the Workflow file ${file} is not a valid Workflow: ${error instanceof z.ZodError ? z.prettifyError(error) : String(error)}`)
  }
  return parsed.data
}

const directory = join(import.meta.dirname, '..', 'workflows')
export const workflows: Readonly<Record<string, WorkflowFile>> = Object.fromEntries(
  readdirSync(directory).filter(name => name.endsWith('.yml')).sort()
    .map(name => [basename(name, '.yml'), parseWorkflow(readFileSync(join(directory, name), 'utf8'), join(directory, name))]),
)

/** The most reports one Work asks for: a bound on the steps its record pins. */
const MAX_REPORTS = 100
/** Why a Workflow cannot be asked for this many reports, naming the field; undefined when it can. */
export function reportsRefusal(workflow: string, reports: unknown): string | undefined {
  const pool = workflows[workflow]?.steps.find((step) => step.kind === 'pool')
  if (!pool) return `reports: the Workflow ${workflow} has no pool of reports`
  const min = pool.min ?? 1
  if (typeof reports === 'number' && Number.isInteger(reports) && reports >= min && reports <= MAX_REPORTS) return undefined
  return `reports: expected a whole number from ${min} to ${MAX_REPORTS}, how many reports the Work asks for; it needs at least ${min}`
}
