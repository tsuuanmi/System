/** The Workflow files distributed with the Host; a Work pins its definition at admission. */
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { checkStepSchema, workerStepSchema, workflowSchema, type Workflow } from './record.ts'
import { taskDeclaration } from './task.ts'

const fileWorkerStep = workerStepSchema.omit({ provider: true })
/**
 * A pool: its steps once for each provider that offers the capability of its first step when a Work is admitted.
 * A member's steps are named `<provider>.<step>` and its first step goes to that provider only; a later step that
 * reads the pool reads the last step of every member left. A member whose step fails drops out, and the pool goes on
 * while `min` members are left.
 */
const poolSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('pool'),
  /** The fewest providers a Work is admitted with and goes on with; one by default. */
  min: z.number().int().positive().optional(),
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

/** The Workflow a Work pins: each pool expanded over the providers `providersOf` names for its capability, in name order. */
export function expandPools(file: WorkflowFile, providersOf: (capability: string, min: number) => readonly string[]): Workflow {
  const members = new Map<string, string[]>()
  const pools: NonNullable<Workflow['pools']> = []
  const steps = file.steps.flatMap((step) => {
    if (step.kind !== 'pool') return [step.kind === 'worker' && step.reads !== undefined ? { ...step, reads: step.reads.flatMap((read) => members.get(read) ?? [read]) } : step]
    const capability = step.steps[0]!.capability
    const min = step.min ?? 1
    const providers = [...new Set(providersOf(capability, min))].sort()
    if (providers.length < min) throw new Error(`the pool ${step.id} needs ${min} providers with ${capability}; this Host has ${providers.length}${providers.length ? `: ${providers.join(', ')}` : ''}`)
    const inner = new Set(step.steps.map((one) => one.id))
    members.set(step.id, providers.map((provider) => `${provider}.${step.steps.at(-1)!.id}`))
    pools.push({ id: step.id, min, members: providers.map((provider) => ({ provider, steps: step.steps.map((one) => `${provider}.${one.id}`) })) })
    return providers.flatMap((provider) => step.steps.map((one, index) => ({
      ...one,
      id: `${provider}.${one.id}`,
      ...(one.reads === undefined ? {} : { reads: one.reads.map((read) => (inner.has(read) ? `${provider}.${read}` : read)) }),
      ...(index === 0 ? { provider } : {}),
    })))
  })
  return workflowSchema.parse({ ...file, steps, ...(pools.length ? { pools } : {}) })
}

/** The file expanded over stand-in providers, as many as its largest pool needs: the shape of its steps, whichever providers answer. */
export function shapeOf(file: WorkflowFile): Workflow {
  const most = Math.max(1, ...file.steps.map((step) => (step.kind === 'pool' ? step.min ?? 1 : 1)))
  return expandPools(file, () => Array.from({ length: most }, (_, index) => `provider-${index + 1}`))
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
const workflowTexts: Readonly<Record<string, string>> = Object.fromEntries(
  readdirSync(directory).filter(name => name.endsWith('.yml')).sort()
    .map(name => [basename(name, '.yml'), readFileSync(join(directory, name), 'utf8')]),
)
export const workflows: Readonly<Record<string, WorkflowFile>> = Object.fromEntries(
  Object.entries(workflowTexts).map(([id, text]) => [id, parseWorkflow(text, join(directory, `${id}.yml`))]),
)
