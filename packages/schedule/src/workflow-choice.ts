/** Which Workflow an Item's line names, and which Accounts can run the Worker steps of those Workflows. */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseWorkflow } from '@system/work/contract'
import { bundledWorkflowPath } from '@system/workflows'

/** What a Pass reads of `workers.list`: the room and the Accounts' capabilities and sign-in (the CLI's `system workers` prints the rest). */
export interface WorkersView {
  registered: string[]
  room?: { accounts: number; free: number; unknown: string[]; ready: { repository: string; count?: number; error?: string }[] }
  accounts: { ref: string; available: boolean; reason: string; credentialExpiresAt?: string; capabilities?: string[] }[]
}

export function workflowPathFor(repository: string, itemLine: string): string {
  const head = itemLine.split(' - ', 1)[0] ?? ''
  const match = /\(workflow:\s*([a-z0-9][a-z0-9-]*)\)/.exec(head)
  const file = `${match?.[1] ?? 'develop'}.yaml`
  const repoFile = join(repository, 'workflows', file)
  return existsSync(repoFile) ? repoFile : bundledWorkflowPath(match?.[1] ?? 'develop')
}

/** The capabilities of each Worker step of the Workflow an Item names; undefined when the Workflow cannot be read (then nothing is known and every Account counts). */
function workerStepNeeds(repository: string, itemLine: string): string[][] | undefined {
  try {
    return parseWorkflow(readFileSync(workflowPathFor(repository, itemLine), 'utf8')).steps.flatMap((s) => ('capabilities' in s ? [s.capabilities] : []))
  } catch {
    return undefined
  }
}

/** Accounts whose `capabilities` cover every Worker step of one of `items`' Workflows; undefined when some Account's capabilities or some Workflow is unknown. */
export function capableAccounts<A extends { capabilities?: string[] }>(accounts: A[], items: { repository: string; itemLine: string }[]): A[] | undefined {
  if (accounts.length === 0 || accounts.some((a) => a.capabilities === undefined)) return undefined
  const needs = items.map((i) => workerStepNeeds(i.repository, i.itemLine))
  if (needs.length === 0 || needs.some((n) => n === undefined)) return undefined
  return accounts.filter((a) => needs.some((steps) => steps!.every((caps) => caps.every((c) => a.capabilities!.includes(c)))))
}
