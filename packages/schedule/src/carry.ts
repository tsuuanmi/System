/**
 * Carrying one Item of `STATUS.md` as a deterministic caller (ADR-0020 decisions 1-3): no model call; fixed rules for
 * skipping, claiming, storing the Task, picking the Workflow, submitting, waiting, and retrying once with the failed
 * Work's verdict.
 */
import { resolve } from 'node:path'
import type { WorkEvent, WorkRecord } from '@system/work'
import { countedFailedWorks, isChangeFailure } from '@system/work/contract'
import type { HostClient } from '@system/host/client'
import { readWorkflowFile } from '@system/work/workflow-files'
import { docsToKeepInStep } from './docs-in-step.ts'
import type { ItemsIo } from './io.ts'
import { sameRepository } from './repository.ts'
import { workflowPathFor } from './workflow-choice.ts'

export interface ItemCarryResult {
  item: string
  repository?: string
  works: string[]
  outcome: string
  reason?: string
  account: string | null
  tokens: number
  cacheReadShare?: number | null
  cost: number | null
}

const isMerged = (record: WorkRecord): boolean =>
  Object.values(record.state.effects ?? {}).some((e) => e.state === 'applied' && e.detail?.merged === 'true')

export const verdictOf = (record: WorkRecord): string | undefined =>
  record.events.findLast((e): e is Extract<WorkEvent, { type: 'verified' }> => e.type === 'verified' && e.verdict !== 'pass' && !!e.verdictId)?.verdictId

export const skipReason = (id: string, failed: WorkRecord[]): string =>
  `Item ${id} already has ${failed.length} failed Works (${failed.map((r) => r.id).join(', ')})`


function summaryOf(records: WorkRecord[]): { account: string | null; tokens: number; cacheReadShare: number | null; cost: number | null } {
  let account: string | null = null
  let tokens = 0
  let cacheReadTokens = 0
  let splitInputTokens = 0
  let cost: number | null = null
  for (const record of records) {
    const dispatched = record.events.findLast((e) => e.type === 'dispatched' && e.executor === 'worker')
    if (dispatched?.type === 'dispatched') account = dispatched.selected
    for (const event of record.events) {
      if (event.type !== 'observed' || event.usage.state !== 'observed') continue
      tokens += event.usage.inputTokens + event.usage.outputTokens
      if (event.usage.cacheReadTokens !== undefined) {
        cacheReadTokens += event.usage.cacheReadTokens
        splitInputTokens += event.usage.inputTokens
      }
      if (event.usage.costUsd !== undefined) cost = (cost ?? 0) + event.usage.costUsd
    }
  }
  return { account, tokens, cacheReadShare: splitInputTokens === 0 ? null : cacheReadTokens / splitInputTokens, cost }
}

/** Resolves the Item's Workflow file and stores its Task: everything a Work needs that does not change the Item's state. */
export async function prepareWork(
  host: HostClient,
  repository: string,
  id: string,
  itemLine: string,
  priorVerdict: string | undefined,
): Promise<() => Promise<string>> {
  const workflow = readWorkflowFile(workflowPathFor(repository, itemLine))
  const instructions = [`Carry out Item ${id} of STATUS.md: ${itemLine}`, ...(await docsToKeepInStep(repository, itemLine))].join('\n')
  const created = await host.call('task.new', {
    instructions,
    repository,
    item: id,
    ...(priorVerdict ? { context: [priorVerdict] } : {}),
  })
  return async () => (await host.call('work.submit', { ...workflow, input: created.task, run: false })).id
}

async function submitWork(
  host: HostClient,
  repository: string,
  id: string,
  itemLine: string,
  priorVerdict: string | undefined,
): Promise<string> {
  return (await prepareWork(host, repository, id, itemLine, priorVerdict))()
}

export async function runAndMaybeRetry(
  host: HostClient,
  repository: string,
  id: string,
  itemLine: string,
  firstWorkId: string,
  firstMode: 'run' | 'wait',
  priorFailedCount: number,
  includeRepository: boolean,
): Promise<ItemCarryResult> {
  const works: string[] = [firstWorkId]
  const ran: WorkRecord[] = []
  let outcome = 'failed'
  let priorVerdict: string | undefined
  let failedCount = priorFailedCount

  let currentId = firstWorkId
  let mode: 'run' | 'wait' = firstMode
  for (;;) {
    const followed = mode === 'wait' ? await host.wait(currentId) : await host.run(currentId)
    if (typeof followed === 'string') {
      outcome = followed
      break
    }
    ran.push(followed)
    if (isMerged(followed)) {
      outcome = 'merged'
      break
    }
    outcome = followed.state.status
    if (followed.state.status !== 'failed') break
    if (!isChangeFailure(followed)) break
    failedCount += 1
    if (failedCount >= 2) break
    priorVerdict = verdictOf(followed)
    currentId = await submitWork(host, repository, id, itemLine, priorVerdict)
    works.push(currentId)
    mode = 'run'
  }

  const { account, tokens, cacheReadShare, cost } = summaryOf(ran)
  return {
    ...(includeRepository ? { repository } : {}),
    item: id,
    works,
    outcome,
    account,
    tokens,
    cacheReadShare,
    cost,
  }
}

/**
 * Carry one Item of `STATUS.md` as a deterministic caller.
 * Prints one JSON record (`item`, `works`, `outcome`, `account`, `tokens`, `cost`) on stdout and
 * returns 0 only when the Item ended merged or held.
 */
export async function carryItem(host: HostClient, id: string, repoPath: string, io: ItemsIo): Promise<number> {
  const repository = resolve(repoPath)
  const entry = (await host.call('status.items', { repository, item: id })).items.find((i) => i.id === id)
  const skip = (reason: string): number => {
    io.err(`skipping ${id}: ${reason}\n`)
    io.out(`${JSON.stringify({ item: id, works: [], outcome: 'skipped', reason, account: null, tokens: 0, cost: null })}\n`)
    return 1
  }
  if (!entry || !entry.listed) return skip(`Item ${id} has no line in STATUS.md`)
  const itemLine = entry.line
  if (entry.state === 'done') return skip(`Item ${id} is already done`)
  if (entry.blocked) return skip(`Item ${id} is ${entry.blocked}`)

  const listed = (await host.call('work.list', {})).filter((w) => w.item === id)
  const records = (await Promise.all(listed.map((w) => host.call('work.show', { workId: w.id })))).filter((r) => sameRepository(r, repository))
  const active = records.find((r) => r.state.status === 'running' || r.state.status === 'held')
  if (active) return skip(`Item ${id} has a ${active.state.status} Work (${active.id})`)
  if (entry.state === 'doing' && entry.workId) return skip(`Item ${id} has a running or held Work`)
  const failed = countedFailedWorks(records, Date.now())
  if (failed.length >= 2) return skip(skipReason(id, failed))

  await host.call('item.claim', { repository, item: id })
  const firstWorkId = await submitWork(host, repository, id, itemLine, failed.length ? verdictOf(failed.at(-1)!) : undefined)
  const result = await runAndMaybeRetry(host, repository, id, itemLine, firstWorkId, 'run', failed.length, false)
  const { cacheReadShare: _share, ...json } = result
  io.out(`${JSON.stringify(json)}\n`)
  return result.outcome === 'merged' || result.outcome === 'held' ? 0 : 1
}
