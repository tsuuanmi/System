/** Held Works of the repositories (awaiting approval or a decision) and how a Pass or `--check` words them. */
import { basename } from 'node:path'
import type { HostClient } from '@system/host-protocol/client'
import { factsOf } from '@system/work/contract'
import { sameRepository } from './repository.ts'

/** A hold older than this is a finding of `--check` (ADR-0020 decision 5): the Operator has had time to answer it. */
export const HELD_FINDING_MS = 12 * 3_600_000

export interface HeldWork {
  id: string
  item: string
  repository: string
  since: string
}

/** Every Work of the repositories that is held (awaiting approval or a decision), with the time of its last event. */
export async function heldWorks(host: HostClient, repositories: string[]): Promise<HeldWork[]> {
  const held: HeldWork[] = []
  for (const listed of await host.call('work.list', {})) {
    if (listed.status !== 'held') continue
    const record = await host.call('work.show', { workId: listed.id })
    const repository = repositories.find((r) => sameRepository(record, r))
    if (!repository || record.state.status !== 'held') continue
    held.push({ id: record.id, item: listed.item ?? '-', repository, since: factsOf(record).lastEventAt })
  }
  return held
}

export const heldLine = (w: HeldWork): string =>
  `${w.item} (${basename(w.repository) || w.repository}): Work ${w.id} held since ${w.since || 'unknown'}; run \`system approve ${w.id}\``
