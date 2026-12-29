/**
 * What cleaning may remove: a pure choice over the records. Only three kinds of Artifact are ever chosen: the log and the
 * prompt of an Attempt, and the separate report of a website. An Artifact that several Works or Attempts produced is
 * chosen only when each of them lets it go, and one this file has no rule for stays.
 */
import type { ArtifactRecord } from '@system/artifacts'
import type { Facts } from '@system/work'
import { reportSteps } from './results.ts'

type Work = Facts['works'][number]

/** Days, each counted from the end of the Work but `reports`, which counts from the mark that the result was handled. */
export interface Limits {
  websiteLogs: number
  logs: number
  reports: number
}
export interface Rule {
  rule: string
  days: number
}

const DAY_MS = 86_400_000
const isWebsite = (worker: string | undefined) => /^[a-z]+-website\//.test(worker ?? '')

export const endedAt = ({ events }: Work) => events.findLast(({ type }) => type === 'terminal')?.at

/** The rule under which `work` lets go of what its Attempt `attempt` produced, and the time its days count from. */
function letsGo(
  work: Work,
  kind: string,
  id: string,
  attempt: string | undefined,
  handledAt: string | undefined,
  limits: Limits,
): (Rule & { from: string }) | undefined {
  const ended = endedAt(work)
  const step = work.view.steps.find(({ attempts }) => attempts.some((one) => one.id === attempt))
  const made = step?.attempts.find((one) => one.id === attempt)
  if (ended === undefined || work.publishing || step === undefined || made === undefined) return undefined
  const website = isWebsite(made.worker)
  if (website && made.status === 'succeeded' && (kind === 'worker-log' || kind === 'worker-prompt'))
    return { rule: 'log or prompt of a website turn that succeeded', days: limits.websiteLogs, from: ended }
  if (kind === 'worker-log') return { rule: 'log of any other Attempt', days: limits.logs, from: ended }
  if (kind === 'worker-output' && website && reportSteps(work, 'research.investigate').has(step.id) && id !== work.view.result && handledAt !== undefined) {
    return { rule: 'separate report of a website, its result handled', days: limits.reports, from: handledAt }
  }
  return undefined
}

export interface Chosen extends Rule {
  artifact: ArtifactRecord
  works: string[]
}

/** The Artifacts that every Work which produced them lets go by now, whatever the state of a pull request. */
export function choose(
  works: readonly Work[],
  artifacts: readonly ArtifactRecord[],
  handledAt: (work: string) => string | undefined,
  limits: Limits,
  now: number,
): Chosen[] {
  const byId = new Map(works.map((work) => [work.view.id, work]))
  return artifacts.flatMap((artifact) => {
    const rules = artifact.occurrences.map(({ work: id, attempt }) => {
      const work = id === undefined ? undefined : byId.get(id)
      const rule = work && letsGo(work, artifact.kind, artifact.id, attempt, handledAt(work.view.id), limits)
      return rule && now - Date.parse(rule.from) >= rule.days * DAY_MS ? rule : undefined
    })
    if (rules.length === 0 || rules.includes(undefined)) return []
    // The one that kept it longest.
    const { rule, days } = rules.map((one) => one!).toSorted((a, b) => Date.parse(b.from) + b.days * DAY_MS - Date.parse(a.from) - a.days * DAY_MS)[0]!
    return [{ rule, days, artifact, works: [...new Set(artifact.occurrences.map(({ work }) => work!))] }]
  })
}
