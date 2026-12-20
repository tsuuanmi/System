/** The Workflow files distributed with the Host; a Work pins its definition at admission. */
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { workflowSchema, type Workflow } from './record.ts'
import { taskDeclaration } from './task.ts'

/** Refusals name the file; a file declares its Task and only worker or check steps. */
export function parseWorkflow(text: string, file: string): Workflow {
  let data: unknown
  try {
    data = parse(text)
  } catch (error) {
    throw new Error(`the Workflow file ${file} is not valid YAML: ${error instanceof Error ? error.message : String(error)}`)
  }
  const parsed = workflowSchema.safeExtend({ task: taskDeclaration }).safeParse(data)
  if (!parsed.success) throw new Error(`the Workflow file ${file} is not a valid Workflow: ${z.prettifyError(parsed.error)}`)
  if (basename(file) !== `${parsed.data.id}.yml`) throw new Error(`the Workflow file ${file} holds the id ${parsed.data.id}: a file is named <id>.yml`)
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
