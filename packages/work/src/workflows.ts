/**
 * The Workflows distributed with the Host: the files of `../workflows`, one Workflow each, named `<id>.yml`. A Workflow is
 * data. It is written in YAML, of which JSON is a part, and checked against the one schema a Work pins; a Work pins the
 * definition it was admitted with, so a change of a file reaches only Works admitted afterwards.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { workflowSchema, type Workflow } from './record.ts'

/** The Workflow a file holds. A field the schema lacks, a key written twice or a wrong type refuses the file, by name. */
export function parseWorkflow(text: string, file: string): Workflow {
  let data: unknown
  try {
    data = parse(text)
  } catch (error) {
    throw new Error(`the Workflow file ${file} is not valid YAML: ${error instanceof Error ? error.message : String(error)}`)
  }
  const parsed = workflowSchema.safeParse(data)
  if (!parsed.success) throw new Error(`the Workflow file ${file} is not a valid Workflow: ${z.prettifyError(parsed.error)}`)
  if (!parsed.data.task) throw new Error(`the Workflow file ${file} is missing task`)
  if (basename(file) !== `${parsed.data.id}.yml`) throw new Error(`the Workflow file ${file} holds the id ${parsed.data.id}: a file is named <id>.yml`)
  return parsed.data
}

const directory = join(import.meta.dirname, '..', 'workflows')

export const workflows: Readonly<Record<string, Workflow>> = Object.fromEntries(
  readdirSync(directory)
    .filter((name) => name.endsWith('.yml'))
    .sort()
    .map((name) => parseWorkflow(readFileSync(join(directory, name), 'utf8'), join(directory, name)))
    .map((workflow) => [workflow.id, workflow]),
)
