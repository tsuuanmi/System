/**
 * `factsOf(record)`: the questions every reader asks of a folded Work record, answered once. Pure and read-only: it reads the
 * events and the `state` they fold to and changes neither (the fold stays the controller's, so replay is untouched). A reader
 * that needs one of these facts calls it instead of searching the events itself; failure classification stays in failures.ts
 * (`classify`, `isChangeFailure`), which reads the same record.
 */
import type { UsageObserved, WorkEvent, WorkRecord, WorkState } from './record.ts'
import { cacheReadShare } from './usage.ts'

type Admitted = Extract<WorkEvent, { type: 'admitted' }>
/** The Item of a repository's STATUS.md the Work was admitted for. */
export type ItemRef = NonNullable<Admitted['item']>

/** Token and cost totals over a Work's observed attempts; an attempt that reported no usage is only in `unknownAttempts`, never counted as zero. */
export interface WorkUsage {
  /** The total; `freshInputTokens` counts only attempts that split their cache use. */
  inputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  freshInputTokens: number
  outputTokens: number
  /** The input tokens of the attempts that split their cache use: what `cacheReadTokens` is a share of, for a total over several Works. */
  splitInputTokens: number
  /** Cache-read tokens over input tokens, over the attempts that split their cache use; `unknown` when none did. */
  cacheReadShare: number | 'unknown'
  observedAttempts: number
  unsplitAttempts: number
  unknownAttempts: number
  /** The client-side API-equivalent cost over the attempts that report one; absent when none does. */
  costUsd?: number
  /** Whether every observed attempt reported a cost (a Work with no attempt counts as known): when false, `costUsd` is not the Work's whole cost. */
  costKnown: boolean
}

export interface WorkFacts {
  id: string
  status: WorkState['status']
  /** The Item the Work was admitted for, if its Task names one. */
  item?: ItemRef
  admittedAt: string
  /** The time of the record's last event: where a Work that ended or is held stopped. */
  lastEventAt: string
  /** A `git.publish` effect the merge queue applied: the change is in `dev`. */
  merged: boolean
  /** The commit on `dev` a merged Work made, when its merge effect recorded it. */
  mergeCommit?: string
  /** The operation ID of the merge effect. */
  mergeOperation?: string
  /**
   * The Work ended succeeded, no effect of it was ever intended and no step was skipped: it merges nothing, so it finishes its Item
   * by itself (i-12). A skipped step may be an effect step (`develop` skips its publish when Satisfied), so such a Work does not count.
   * Read from the events and not from a key of its own: a key the previous release does not know stops it reading the store after a revert.
   */
  finishedItem: boolean
  /** The Work ended Satisfied: the Item already held at the base (nothing published). */
  satisfied: boolean
  /** The Account of the Work's last Worker dispatch (verifier dispatches excluded). */
  account?: string
  /** Every Account a Worker was dispatched to, once each, in the order first dispatched. */
  accounts: string[]
  /** The Artifact ID of the last verdict that did not pass; a retry hands it to the next attempt. */
  failedVerdict?: string
  usage: WorkUsage
}

export function factsOf(record: WorkRecord): WorkFacts {
  const { events, state } = record
  const first = events[0]!
  const merge = Object.entries(state.effects).find(([, e]) => e.state === 'applied' && e.detail?.merged === 'true')
  const accounts: string[] = []
  let account: string | undefined
  let failedVerdict: string | undefined
  const usage: WorkUsage = {
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    freshInputTokens: 0,
    outputTokens: 0,
    cacheReadShare: 'unknown',
    splitInputTokens: 0,
    observedAttempts: 0,
    unsplitAttempts: 0,
    unknownAttempts: 0,
    costKnown: true,
  }
  const add = (u: UsageObserved) => {
    usage.inputTokens += u.inputTokens
    usage.outputTokens += u.outputTokens
    usage.observedAttempts += 1
    if (u.costUsd === undefined) usage.costKnown = false
    else usage.costUsd = (usage.costUsd ?? 0) + u.costUsd
    if (u.cacheReadTokens === undefined) {
      usage.unsplitAttempts += 1
      return
    }
    const write = u.cacheWriteTokens ?? 0
    usage.cacheReadTokens += u.cacheReadTokens
    usage.cacheWriteTokens += write
    usage.freshInputTokens += u.inputTokens - u.cacheReadTokens - write
    usage.splitInputTokens += u.inputTokens
  }
  for (const e of events) {
    if (e.type === 'dispatched' && e.executor === 'worker') {
      account = e.selected
      if (!accounts.includes(e.selected)) accounts.push(e.selected)
    }
    if (e.type === 'verified' && e.verdict !== 'pass' && e.verdictId) failedVerdict = e.verdictId
    if (e.type !== 'observed') continue
    if (e.usage.state === 'observed') add(e.usage)
    else {
      usage.unknownAttempts += 1
      usage.costKnown = false
    }
  }
  usage.cacheReadShare = cacheReadShare(usage.cacheReadTokens, usage.splitInputTokens)
  return {
    id: record.id,
    status: state.status,
    ...(first.type === 'admitted' && first.item ? { item: first.item } : {}),
    admittedAt: first.at,
    lastEventAt: events.at(-1)!.at,
    merged: !!merge,
    ...(merge?.[1].detail?.mergeCommit ? { mergeCommit: merge[1].detail.mergeCommit } : {}),
    ...(merge ? { mergeOperation: merge[0] } : {}),
    finishedItem:
      state.status === 'succeeded' &&
      state.result !== 'satisfied' &&
      Object.keys(state.effects).length === 0 &&
      Object.values(state.steps).every((step) => step.state !== 'skipped'),
    satisfied: state.result === 'satisfied',
    ...(account ? { account } : {}),
    accounts,
    ...(failedVerdict ? { failedVerdict } : {}),
    usage,
  }
}
