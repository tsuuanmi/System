import { activeCoreLines, factsOf, rangeReport, releasesBy, summarize } from '@system/work/contract'
import { handMerges } from './hand-merges.ts'
import { lateChecks } from './late-checks.ts'
import { citationSupport, type TraceStore } from './trace.ts'
import type { Host } from '@system/work'
import { known } from './lookup.ts'
import type { Services } from './operations.ts'

/** The params of `work.report`: one Work by `workId`, or a range by `since`. */
export interface ReportParams {
  workId?: string
  since?: string
  until?: string
  escaped?: number
}

/**
 * `work.report`: the measures of one Work (with the citation support of its `research.citation-check` verdicts), or, for a range,
 * the headline and the measures of effect over the Works admitted in it. Releases are merges of `dev` into `main` seen in each
 * repository the Host knows Items for.
 */
export async function workReport(host: Host, services: Pick<Services, 'artifact' | 'readBytes' | 'operatorRecords'>, p: ReportParams) {
  if ((p.workId === undefined) === (p.since === undefined)) throw new Error('give `workId`, or `since` for a range')
  if (p.workId !== undefined) {
    if (p.until !== undefined || p.escaped !== undefined) throw new Error('`until` and `escaped` go with `since`')
    const record = known(host, p.workId)
    const citations = citationSupport(record, {
      artifact: (id) => services.artifact(id) as ReturnType<TraceStore['artifact']>,
      readBytes: (id) => services.readBytes(id),
    })
    return { ...summarize(record), ...(citations.length ? { citations } : {}) }
  }
  const records = host.view.list()
  const repositories = new Set(records.flatMap((r) => factsOf(r).item?.repository ?? []))
  const releasesByMaker = await Promise.all(
    [...repositories].map((repository) =>
      releasesBy(
        repository,
        services.operatorRecords.all('approval').map((a) => a.commit),
      ),
    ),
  )
  const releases = releasesByMaker.flatMap((r) => r.operator)
  const callerReleases = releasesByMaker.flatMap((r) => r.caller)
  const violations = releasesByMaker.flatMap((r) => r.violations)
  const coreLines = await activeCoreLines([...repositories], p.since!, p.until)
  return rangeReport(records, {
    intents: services.operatorRecords.all('intent'),
    confirmations: services.operatorRecords.all('confirmation'),
    releases,
    callerReleases,
    violations,
    activeCoreLines: coreLines,
    lateChecks: await lateChecks([...repositories]),
    handMerges: await handMerges([...repositories], p.since!, p.until, new Set(records.flatMap((r) => factsOf(r).mergeCommit ?? []))),
    since: p.since!,
    ...(p.until === undefined ? {} : { until: p.until }),
    ...(p.escaped === undefined ? {} : { escaped: p.escaped }),
    defects: services.operatorRecords.all('defect'),
    withdrawals: services.operatorRecords.all('withdrawal'),
  })
}
