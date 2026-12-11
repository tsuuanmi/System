/**
 * `plan.items-check`: verify the `items` output of `plan.yaml` (ADR-0033 decision 6, Item itemf-8; YAML only since Item i-28).
 *
 * At admission, requires a Task whose base commit tracks `.system/items/` (even when it holds only `.gitkeep`) and pins
 * `format: 'item-files'` and the first 12 hex digits of any `intent@1` Artifact in the Task's context; a missing Task, base
 * or directory refuses. At verification, checks that the `items` file Artifact parses in the pinned format: a YAML stream of
 * `itemSchema` documents, with no duplicate IDs, no dependency cycles, and every Item carrying the Intent's 12 hex when one
 * was pinned. Criteria pinned `status-lines` by version 1 still verify their stored subject, through `pinned-item-lines.ts`.
 */
import { describeIssues, type Artifacts } from '@system/artifacts/contract'
import { git } from '@system/git'
import type { VerifyResult } from '@system/work'
import { GIT_TREE_KIND, TASK_KIND, itemSchema, type ItemFile, type VerifierPort } from '@system/work/contract'
import { parseAllDocuments } from 'yaml'
import { z } from 'zod'
import { decodePinnedItemLines } from './pinned-item-lines.ts'

export const PLAN_ITEMS_CRITERIA = 'plan-items-v1'

export const PLAN_ITEMS_CRITERIA_KIND = { kind: 'plan-items-criteria', schemaVersion: 1 } as const
export const planItemsCriteriaSchema = z
  .object({
    name: z.string(),
    format: z.enum(['item-files', 'status-lines']),
    intent: z
      .string()
      .regex(/^[0-9a-f]{12}$/)
      .optional(),
  })
  .strict()
type PlanItemsCriteria = z.infer<typeof planItemsCriteriaSchema>

export const PLAN_ITEMS_CHECK_KIND = { kind: 'plan-items-check', schemaVersion: 1 } as const
export const planItemsCheckSchema = z
  .object({
    format: z.enum(['item-files', 'status-lines']),
    items: z.array(z.string()),
    problems: z.array(z.string()),
  })
  .strict()

async function hasItemsDirectory(repository: string, commit: string): Promise<boolean> {
  const out = await git(repository, ['ls-tree', '-z', commit, '--', '.system/items'])
  return out
    .split('\0')
    .filter(Boolean)
    .some((entry) => entry.slice(0, entry.indexOf('\t')).split(' ')[1] === 'tree')
}

function itemCycles(items: readonly ItemFile[]): string[][] {
  const by = new Map(items.map((i) => [i.id, i]))
  const deps = (item: ItemFile | undefined): string[] => (item ? [...new Set([...(item.after ?? []), ...(item.released ?? [])])] : [])
  const found: string[][] = []
  const seen = new Set<string>()
  const walk = (id: string, path: string[]): void => {
    const at = path.indexOf(id)
    if (at >= 0) {
      found.push([...path.slice(at), id])
      return
    }
    if (seen.has(id)) return
    seen.add(id)
    for (const next of deps(by.get(id))) if (by.has(next)) walk(next, [...path, id])
  }
  for (const item of items) walk(item.id, [])
  return found
}

/** Parse and validate a YAML stream of `item@1` documents. */
export function checkItemStream(text: string, intent?: string): { items: string[]; problems: string[] } {
  const items: string[] = []
  const problems: string[] = []
  const parsedItems: ItemFile[] = []
  const seen = new Set<string>()
  const docs = parseAllDocuments(text, { uniqueKeys: true })
  for (const [index, doc] of docs.entries()) {
    const label = `document ${index + 1}`
    if (doc.errors.length) {
      for (const err of doc.errors) problems.push(`${label}: ${err.message}`)
      continue
    }
    if (doc.contents === null) continue
    let raw: unknown
    try {
      raw = doc.toJS()
    } catch (error) {
      problems.push(`${label}: ${(error as Error).message}`)
      continue
    }
    if (raw === null || raw === undefined) continue
    const checked = itemSchema.safeParse(raw)
    if (!checked.success) {
      problems.push(describeIssues(checked.error, label))
      continue
    }
    const item = checked.data
    if (seen.has(item.id)) {
      problems.push(`${label}: duplicate Item id ${item.id}`)
      continue
    }
    seen.add(item.id)
    if (intent && item.intent !== intent) problems.push(`Item ${item.id}: intent must be ${intent} (got ${item.intent ?? 'none'})`)
    items.push(item.id)
    parsedItems.push(item)
  }
  for (const cycle of itemCycles(parsedItems)) problems.push(`cycle: ${cycle.join(' -> ')}`)
  if (!items.length && !problems.length) problems.push('no Items proposed')
  return { items, problems }
}

export function planItemsCheck(artifacts: Artifacts): VerifierPort {
  const producer = { type: 'verifier' as const, ref: 'plan.items-check' }
  return {
    ref: 'plan.items-check',
    version: '2',
    capabilities: ['plan.items-check'],
    accepts: ['file'],
    async criteria({ name, input }) {
      if (name !== PLAN_ITEMS_CRITERIA) throw new Error(`unknown criteria ${name} for plan.items-check; known: ${PLAN_ITEMS_CRITERIA}`)
      const refuse = (why: string): never => {
        throw new Error(`plan needs a Task whose base tracks .system/items/ with Item files: ${why}`)
      }
      const taskRead = input ? artifacts.get(input) : undefined
      if (!taskRead || taskRead.state !== 'stored' || taskRead.envelope.kind !== TASK_KIND.kind) return refuse('no Task was given')
      const task = taskRead.envelope.content as { base?: string; context?: string[] }
      if (!task.base) return refuse('the Task has no base repository (give --repo and --ref)')
      const baseRead = artifacts.get(task.base)
      if (baseRead.state !== 'stored' || baseRead.envelope.kind !== GIT_TREE_KIND.kind) return refuse('the Task base is not a stored git tree')
      const base = baseRead.envelope.content as { repository: string; commit: string }
      if (!(await hasItemsDirectory(base.repository, base.commit)))
        return refuse(`the directory .system/items/ is missing at ${base.commit.slice(0, 12)} of ${base.repository}; track it (a .gitkeep is enough)`)
      const format: PlanItemsCriteria['format'] = 'item-files'
      let intent: string | undefined
      for (const id of task.context ?? []) {
        const ctxRead = artifacts.get(id)
        if (ctxRead.state === 'stored' && ctxRead.envelope.kind === 'intent') {
          intent = id.slice('sha256:'.length, 'sha256:'.length + 12)
          break
        }
      }
      return (
        await artifacts.put({
          ...PLAN_ITEMS_CRITERIA_KIND,
          content: { name, format, ...(intent ? { intent } : {}) },
          classification: 'public',
          producer,
        })
      ).id
    },
    async verify(request): Promise<VerifyResult> {
      const criteriaRead = artifacts.get(request.criteria)
      const criteria = criteriaRead.state === 'stored' ? planItemsCriteriaSchema.parse(criteriaRead.envelope.content) : undefined
      if (!criteria)
        return { verdict: 'error', reason: 'the pinned criteria are not stored', subject: request.subject, criteria: request.criteria, evidence: [] }
      if (criteria.name !== PLAN_ITEMS_CRITERIA)
        return {
          verdict: 'error',
          reason: `unknown criteria ${criteria.name} for plan.items-check; known: ${PLAN_ITEMS_CRITERIA}`,
          subject: request.subject,
          criteria: request.criteria,
          evidence: [],
        }
      const text = Buffer.from(await artifacts.readBytes(request.subject)).toString('utf8')
      let items: string[]
      let problems: string[]
      if (criteria.format === 'item-files') {
        ;({ items, problems } = checkItemStream(text, criteria.intent))
      } else {
        const parsed = decodePinnedItemLines(text)
        items = parsed.items.map((i) => i.id)
        problems = [...parsed.problems]
        if (criteria.intent) {
          for (const item of parsed.items) {
            if (item.intent !== criteria.intent) problems.push(`Item ${item.id}: intent must be ${criteria.intent} (got ${item.intent ?? 'none'})`)
          }
        }
      }
      const evidence = (
        await artifacts.put({
          ...PLAN_ITEMS_CHECK_KIND,
          content: { format: criteria.format, items, problems },
          inputs: [request.subject, request.criteria],
          classification: 'local-private',
          producer,
          workId: request.workId,
          attemptId: request.attemptId,
        })
      ).id
      if (problems.length) {
        return {
          verdict: 'fail',
          reason: problems.join('; '),
          subject: request.subject,
          criteria: request.criteria,
          evidence: [evidence],
          failure: { kind: 'check', check: 'plan.items-check' },
        }
      }
      return {
        verdict: 'pass',
        reason: `${items.length} proposed Item${items.length === 1 ? '' : 's'} (${criteria.format})`,
        subject: request.subject,
        criteria: request.criteria,
        evidence: [evidence],
      }
    },
  }
}
