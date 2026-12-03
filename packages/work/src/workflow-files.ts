/** Workflow files as a caller sends them: the file or bundled name, and the Sub-workflow files it uses. */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { bundledWorkflowPath, isWorkflowName } from '@system/workflows'
import { parseWorkflow } from './contract.ts'

/** The Workflow files `text` uses (Sub-workflows), and the ones they use, read from `dir` once each, by name; one not beside it is left to the Host (`workflows/` at the input's base commit, else the Host's own). A file that does not parse is sent as it is: the Host says why. */
export function usedFiles(text: string, dir: string, found: Record<string, string> = {}): Record<string, string> {
  let names: string[]
  try {
    names = parseWorkflow(text).steps.flatMap((s) => ('uses' in s ? [s.uses] : []))
  } catch {
    return found
  }
  for (const name of names) {
    if (Object.hasOwn(found, name)) continue
    let content: string
    try {
      content = readFileSync(join(dir, name), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    found[name] = content
    usedFiles(content, dir, found)
  }
  return found
}

/** The Workflow at `path` (`~` expanded) or, for a bare name, the bundled Workflow of that name, as the CLI sends it: its contents and the Sub-workflow files beside it. */
export function readWorkflowFile(path: string): { workflow: string; uses: Record<string, string> } {
  const expanded = isWorkflowName(path) ? bundledWorkflowPath(path) : path === '~' || path.startsWith('~/') ? join(homedir(), path.slice(1)) : path
  const workflow = readFileSync(expanded, 'utf8')
  return { workflow, uses: usedFiles(workflow, dirname(expanded)) }
}
