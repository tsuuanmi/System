/** The Workflow files distributed with the Host are expanded before admission; a Work pins only worker and check steps. */
import { readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { workflowSchema, type Workflow } from './record.ts'
import { taskDeclaration } from './task.ts'

/** A file can use another Workflow; the shape pinned in a Work cannot. */
const workflowFileSchema = z.object({
  ...workflowSchema.shape,
  task: taskDeclaration,
  steps: z.array(z.union([
    workflowSchema.shape.steps.element,
    z.object({ id: z.string().min(1), kind: z.literal('workflow'), uses: z.string().min(1) }).strict(),
  ])).min(1),
}).strict().superRefine((workflow, ctx) => {
  if (new Set(workflow.steps.map(step => step.id)).size !== workflow.steps.length) ctx.addIssue({ code: 'custom', path: ['steps'], message: 'step IDs must be distinct' })
  workflow.steps.forEach((step, index) => {
    if (step.id.includes('.')) ctx.addIssue({ code: 'custom', path: ['steps', index, 'id'], message: 'a file step ID must hold no dot' })
  })
})
type WorkflowFile = z.infer<typeof workflowFileSchema>

function readWorkflowFile(text: string, file: string): WorkflowFile {
  let data: unknown
  try {
    data = parse(text)
  } catch (error) {
    throw new Error(`the Workflow file ${file} is not valid YAML: ${error instanceof Error ? error.message : String(error)}`)
  }
  const parsed = workflowFileSchema.safeParse(data)
  if (!parsed.success) throw new Error(`the Workflow file ${file} is not a valid Workflow file: ${z.prettifyError(parsed.error)}`)
  if (basename(file) !== `${parsed.data.id}.yml`) throw new Error(`the Workflow file ${file} holds the id ${parsed.data.id}: a file is named <id>.yml`)
  return parsed.data
}

/** Expand a file against the distributed files, then enforce the rules of the pinned Workflow. Refusals name the file. */
export function parseWorkflow(text: string, file: string, files: Readonly<Record<string, string>> = workflowTexts): Workflow {
  const definition = readWorkflowFile(text, file)
  const refuse = (reason: string): never => { throw new Error(`the Workflow file ${file} is not a valid Workflow: ${reason}`) }
  const outputs = new Map<string, Workflow['steps'][number]>()
  const steps = definition.steps.flatMap((step): Workflow['steps'] => {
    if (step.kind !== 'workflow') return [step]
    if (!Object.hasOwn(files, step.uses)) return refuse(`unknown distributed Workflow ${step.uses}`)
    const used = readWorkflowFile(files[step.uses]!, join(dirname(file), `${step.uses}.yml`))
    if (used.steps.some(inner => inner.kind === 'workflow')) return refuse(`used Workflow ${step.uses} holds a workflow step`)
    for (const [name, field] of Object.entries(used.task)) {
      if (field.required && (definition.task[name]?.required !== true || definition.task[name]?.kind !== field.kind)) {
        return refuse(`field ${name} must be required and of kind ${field.kind}, as required by ${used.id}`)
      }
    }
    // Check the used file as a standalone Workflow too, before prefixing its steps.
    const parsed = workflowSchema.safeParse(used)
    if (!parsed.success) return refuse(`used Workflow ${used.id}: ${z.prettifyError(parsed.error)}`)
    const expanded = parsed.data.steps.map(inner => ({ ...inner, id: `${step.id}.${inner.id}`, ...(inner.kind === 'worker' && inner.reads !== undefined ? { reads: inner.reads.map(read => `${step.id}.${read}`) } : {}) }))
    outputs.set(step.id, expanded.at(-1)!)
    return expanded
  })
  const expanded = steps.map(step => {
    if (step.kind !== 'worker' || step.reads === undefined) return step
    return { ...step, reads: step.reads.map(read => {
      const output = outputs.get(read)
      if (!output) return read
      if (output.kind !== 'worker' || output.produces !== 'text') return refuse(`reads ${read}: its last step must produce a text`)
      return output.id
    }) }
  })
  const parsed = workflowSchema.safeParse({ ...definition, steps: expanded })
  if (!parsed.success) return refuse(z.prettifyError(parsed.error))
  return parsed.data
}

const directory = join(import.meta.dirname, '..', 'workflows')
const workflowTexts: Readonly<Record<string, string>> = Object.fromEntries(
  readdirSync(directory).filter(name => name.endsWith('.yml')).sort()
    .map(name => [basename(name, '.yml'), readFileSync(join(directory, name), 'utf8')]),
)
export const workflows: Readonly<Record<string, Workflow>> = Object.fromEntries(
  Object.entries(workflowTexts).map(([id, text]) => [id, parseWorkflow(text, join(directory, `${id}.yml`))]),
)
