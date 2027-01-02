/** The Workflow's Task declaration, admission validation and Worker presentation. */
import { z } from 'zod'
import type { CriterionReport } from '@system/api'

export const taskDeclaration = z.record(
  z.string().min(1),
  z.object({ kind: z.enum(['line', 'text', 'list', 'criteria']), required: z.boolean().optional() }).strict(),
)
export type TaskDeclaration = z.infer<typeof taskDeclaration>
export interface Criterion {
  id: string
  requirement: string
}
export type Task = Record<string, string | string[] | Criterion[]>
const map = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)

/** All errors at once, with paths a Coordinator can correct without another request. */
export function taskErrors(value: Record<string, unknown>, declaration: TaskDeclaration): string[] {
  const errors: string[] = []
  const wrong = (path: string, why: string) => {
    errors.push(`${path}: ${why}`)
  }
  const text = (value: unknown, path: string, line = false) => {
    if (typeof value !== 'string') wrong(path, 'not a text')
    else if (!value.trim()) wrong(path, 'empty')
    else if (line && /[\r\n]/.test(value)) wrong(path, 'not one line')
  }
  for (const key of Object.keys(value)) if (!Object.hasOwn(declaration, key)) wrong(key, 'not a field of this Workflow')
  for (const [key, field] of Object.entries(declaration)) {
    const member = value[key]
    if (!Object.hasOwn(value, key)) {
      if (field.required) wrong(key, 'missing')
      continue
    }
    if (field.kind === 'line' || field.kind === 'text') {
      text(member, key, field.kind === 'line')
      continue
    }
    if (!Array.isArray(member)) {
      wrong(key, 'not a list')
      continue
    }
    if (!member.length) wrong(key, 'empty')
    const ids = new Set<string>()
    member.forEach((entry: unknown, index) => {
      const path = `${key}[${index}]`
      if (field.kind === 'list') {
        text(entry, path)
        return
      }
      if (!map(entry)) {
        wrong(path, 'not an acceptance criterion')
        return
      }
      for (const extra of Object.keys(entry)) if (extra !== 'id' && extra !== 'requirement') wrong(`${path}.${extra}`, 'not a field of an acceptance criterion')
      for (const name of ['id', 'requirement']) {
        if (!Object.hasOwn(entry, name)) wrong(`${path}.${name}`, 'missing')
        else text(entry[name], `${path}.${name}`)
      }
      if (typeof entry.id === 'string') {
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id)) wrong(`${path}.id`, 'not a slug')
        if (ids.has(entry.id)) wrong(`${path}.id`, `repeated ID ${entry.id}`)
        ids.add(entry.id)
      }
    })
  }
  if (Object.hasOwn(declaration, 'branch') && Object.hasOwn(value, 'branch')) {
    const branch = value.branch
    if (
      typeof branch !== 'string' ||
      !/^(feat|fix|docs|research|chore|release)\/[a-z0-9]+(?:[-.][a-z0-9]+)*$/.test(branch) ||
      branch.slice(branch.indexOf('/') + 1).length > 50
    ) {
      wrong(
        'branch',
        'expected <type>/<description>: type is feat, fix, docs, research, chore or release; description is 1–50 lowercase letters or digits with single hyphens or dots between them',
      )
    }
    if (Object.hasOwn(value, 'repairs')) wrong('branch', 'cannot be given with repairs; the branch belongs to the original Work')
  }
  if (Object.hasOwn(declaration, 'review') && Object.hasOwn(value, 'review')) {
    if (!['none', 'one', 'two'].includes(value.review as string)) wrong('review', 'expected none, one or two, how many reviews the change gets')
    if (Object.hasOwn(value, 'repairs')) wrong('review', 'cannot be given with repairs; the level belongs to the Work that opened the pull request')
  }
  return errors
}

export function taskCriteria(task: Task, declaration: TaskDeclaration): Criterion[] {
  const field = Object.entries(declaration).find(([, field]) => field.kind === 'criteria')?.[0]
  return field === undefined ? [] : ((task[field] ?? []) as Criterion[])
}

export function taskInstructions(task: Task, declaration: TaskDeclaration): string {
  return Object.entries(declaration)
    .flatMap(([key, field]) => {
      if (!Object.hasOwn(task, key)) return []
      const value = task[key]!
      const body =
        field.kind === 'criteria'
          ? (value as Criterion[]).map((c) => `- ${c.id}: ${c.requirement}`).join('\n')
          : Array.isArray(value)
            ? (value as string[]).map((s) => `- ${s}`).join('\n')
            : value
      return [`${key}:`, body, '']
    })
    .join('\n')
}

/** Structural matching only: the Host does not judge evidence or requirements. */
export function reportErrors(report: readonly CriterionReport[] | undefined, criteria: readonly Criterion[]): string[] {
  const errors: string[] = []
  const expected = new Set(criteria.map((c) => c.id))
  const seen = new Set<string>()
  if (!report) errors.push(`criteria: missing report for ${[...expected].join(', ')}`)
  else
    for (const { id } of report) {
      if (!expected.has(id)) errors.push(`${id}: unknown ID`)
      if (seen.has(id)) errors.push(`${id}: repeated ID`)
      seen.add(id)
    }
  for (const id of expected) if (!seen.has(id)) errors.push(`${id}: missing ID`)
  return errors
}

/** The criteria that end the step. One that is left to the Check does not: the Check decides it. */
export function unmetCriteria(report: readonly CriterionReport[]): string[] {
  return report.filter((c) => c.status === 'unmet' || c.status === 'blocked').map((c) => c.id)
}

/** The status of a criterion as a reader of the report is shown it. `check` is the Verdict of the Check on the commit that the report is about, when there is one. */
export function shownStatus(status: CriterionReport['status'], check?: { verdict: string }): string {
  return status === 'check' ? `check (answered by the Check, not by the Worker; Verdict of the Check: ${check?.verdict ?? 'not known'})` : status
}
