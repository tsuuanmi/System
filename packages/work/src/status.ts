/**
 * The status of a project (Item df-3): the Items of a repository's `STATUS.md`
 * and the Works that carry them out, derived from a STATUS.md already read (see gate.ts, which reads it).
 * Nothing here is stored.
 */
import { blockedBy, blockedText, cyclic, type BlockedReason, type Item, type ParsedStatus } from './status-parse.ts'
import type { LiveAttempt } from './live.ts'
import type { Claim, WorkEvent, WorkRecord } from './record.ts'
import { isChangeFailure, outsideFailureCount } from './failures.ts'
import { factsOf, type ItemRef } from './facts.ts'
import type { NewerWork } from './tolerant.ts'

export { parseStatus, type BlockedReason, type Item, type ParsedStatus } from './status-parse.ts'
export { blockedText }

export type { ItemRef }

const admittedAt = (record: WorkRecord): string => factsOf(record).admittedAt
/** A Work's status for people: `admitted, not running` when it was admitted and nothing has been done for it yet (its record is only its admission). */
export const workStatus = (record: WorkRecord): string =>
  record.state.status === 'running' && record.events.length === 1 ? 'admitted, not running' : record.state.status

const isActive = (record: WorkRecord) => record.state.status === 'running' || record.state.status === 'held'

/** The Works for an Item of a repository, oldest admitted first. */
function worksFor(records: WorkRecord[], item: ItemRef): WorkRecord[] {
  return oldestFirst(records.filter((r) => factsOf(r).item?.id === item.id && factsOf(r).item?.repository === item.repository))
}

/** The records, oldest admitted first (a stable sort: equal times keep their order). */
const oldestFirst = (records: WorkRecord[]): WorkRecord[] =>
  records
    .map((record) => ({ record, at: admittedAt(record) }))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .map((x) => x.record)

/** The Works of every Item of a read, grouped once: `(repository, item)` to its Works, oldest admitted first (what `worksFor` finds by a scan of all records). */
type WorksIndex = (item: ItemRef) => WorkRecord[]
const indexKey = (item: ItemRef): string => `${item.repository === undefined ? '' : `r${item.repository}`}\0${item.id}`
export function worksIndex(records: WorkRecord[]): WorksIndex {
  const by = new Map<string, WorkRecord[]>()
  for (const r of records) {
    const item = factsOf(r).item
    if (item) {
      const key = indexKey(item)
      by.set(key, [...(by.get(key) ?? []), r])
    }
  }
  const sorted = new Map([...by].map(([key, list]) => [key, oldestFirst(list)]))
  return (item) => sorted.get(indexKey(item)) ?? []
}

/**
 * What one status read shares between its Items: the Works index and the Items that come after themselves (`cyclic`, computed
 * once per read, on first use, not for every Blocked Item). Built per request, never kept between them.
 */
export interface StatusContext {
  works: WorksIndex
  isCyclic: (id: string) => boolean
  /** The Works a newer release wrote (i-49): their Items are `doing`; this release neither reads nor changes them. */
  newer: NewerWork[]
}
export function statusContext(
  status: Pick<ParsedStatus, 'items'>,
  records: WorkRecord[],
  cyclicOf: (items: Item[]) => Set<string> = cyclic,
  newer: NewerWork[] = [],
): StatusContext {
  let cycles: Set<string> | undefined
  return { works: worksIndex(records), isCyclic: (id) => (cycles ??= cyclicOf(status.items)).has(id), newer }
}

/** A Work for the Item that is running or held, if any. */
export function activeWork(records: WorkRecord[], item: ItemRef): WorkRecord | undefined {
  return worksFor(records, item).find(isActive)
}

/** The Work's current step and the Account (Worker) that has it, as of its last dispatch. */
export function whoHas(record: WorkRecord): { step?: string; account?: string } {
  const last = record.events.findLast((e) => e.type === 'dispatched')
  return last?.type === 'dispatched' ? { step: last.stepId, account: last.selected } : {}
}

const progressText = (attempt: LiveAttempt | undefined): string => {
  if (attempt?.waiting) return `waiting for ${attempt.waiting}${attempt.until ? ` (until ${attempt.until})` : ''}`
  const p = attempt?.progress
  const parts = [
    p?.turns !== undefined ? `turns ${p.turns}` : '',
    p?.lastTool ? `last tool ${p.lastTool}` : '',
    p?.tokens !== undefined ? `${p.tokens} tokens` : '',
    p?.stage ? `stage ${p.stage}` : '',
    attempt?.stalled ? 'stalled' : '',
  ].filter(Boolean)
  return parts.join(', ') || 'no live progress'
}

/** The step the record shows waiting on quota (qw-1) or CPU pressure (psi-1), with the text for it. */
function stepWait(record: WorkRecord): { step: string; text: string } | undefined {
  if (record.state.status !== 'running') return undefined
  const found = Object.entries(record.state.steps).find(([, s]) => s.waiting)
  const w = found?.[1].waiting
  return found && w
    ? { step: found[0], text: w.cause === 'cpu' ? (w.reason ?? 'cpu pressure') : w.resetsAt ? `quota wait until ${w.resetsAt}` : 'quota wait, reset unknown' }
    : undefined
}

function doing(record: WorkRecord, live: ((workId: string) => LiveAttempt[]) | undefined): string {
  const wait = stepWait(record)
  if (wait) return `${record.id} step ${wait.step} since ${admittedAt(record)}; ${wait.text}`
  const waiting = live?.(record.id).find((a) => a.waiting)
  const { step, account } = waiting ? { step: waiting.stepId, account: waiting.worker } : whoHas(record)
  const idle = workStatus(record) === 'admitted, not running'
  const who = step ? `step ${step} on ${account}` : idle ? 'admitted, not running' : 'no step yet'
  const tail =
    record.state.status === 'held'
      ? `held: ${record.state.reason ?? 'no reason recorded'}`
      : live && !idle
        ? progressText(live(record.id).find((a) => a.stepId === step && (!!a.waiting || !waiting)))
        : ''
  return `${record.id} ${who} since ${admittedAt(record)}${tail ? `; ${tail}` : ''}`
}

/** Whether a Work's effects merged its change into `dev`: a `git.publish` the merge queue applied (it merges only into a base in `mergeInto`). */
const wasMerged = (record: WorkRecord): boolean => factsOf(record).merged

/** Whether a Work changed nothing: it did not succeed and a step of it failed on `no change` (a `repo.write` tree equal to its base). */
const changedNothing = (record: WorkRecord): boolean =>
  record.state.status !== 'succeeded' &&
  record.events.some((e) => e.type === 'observed' && e.status === 'failed' && (e.noChange || e.failure?.kind === 'no-change'))

const artifactsOf = (record: WorkRecord): string[] => Object.values(record.state.results)

/** The Artifact a Work finally published or had accepted, or undefined when its record does not say. */
const finalArtifactOf = (record: WorkRecord): string | undefined => {
  const { mergeOperation } = factsOf(record)
  if (mergeOperation) {
    const intent = record.events.findLast((e) => e.type === 'effect-intended' && e.operationId === mergeOperation)
    if (intent?.type === 'effect-intended' && intent.subject) return intent.subject
  } else {
    const pass = record.events.findLast((e) => e.type === 'verified' && e.verdict === 'pass')
    if (pass?.type === 'verified') {
      const outputs = Object.values(record.state.steps)
        .map((s) => s.outputs)
        .find((o) => Object.values(o).includes(pass.subject))
      const slots = outputs ? Object.entries(outputs) : []
      const out = (slots.find(([k]) => k === 'report') ?? slots[0])?.[1]
      if (out) return out
    }
  }
  return artifactsOf(record).at(-1)
}

/** Whether a Work finishes its Item with nothing to release: it ended Satisfied, or succeeded on a spec with no effect step (i-12). */
const finishesWithoutChange = (record: WorkRecord): boolean => factsOf(record).satisfied || factsOf(record).finishedItem

/** Whether an Item is done: ticked by hand (done outside System), a Work for it was merged into `dev`, or one ended Satisfied or succeeded with no effect step. */
export const isDone = (item: Item, works: WorkRecord[]): boolean => item.done || works.some((r) => wasMerged(r) || finishesWithoutChange(r))

/** Whether an Item's last merged Work is known not to be in the running release. */
const isNotYetReleased = (works: WorkRecord[], released?: (mergeCommit: string) => boolean | undefined): boolean => {
  const merged = works.filter(wasMerged)
  return merged.length > 0 && released?.(factsOf(merged.at(-1)!).mergeCommit ?? '') === false
}

/**
 * Why an Item of the repository's STATUS.md that is not done is Blocked (`cycle`, the IDs it comes after that are not done,
 * and/or the IDs it waits to be released that are not done and in the running release), or undefined when it is Ready, done,
 * or has no line. Derived from the records, never stored.
 */
export function itemBlockedBy(
  status: Pick<ParsedStatus, 'items'>,
  repository: string | undefined,
  records: WorkRecord[],
  id: string,
  released?: (mergeCommit: string) => boolean | undefined,
  context: StatusContext = statusContext(status, records),
): BlockedReason | undefined {
  const worksOf = (other: string) => context.works({ id: other, repository })
  const done = (other: string) => {
    const i = status.items.find((x) => x.id === other)
    return !!i && isDone(i, worksOf(other))
  }
  const inRelease = (other: string) => {
    const i = status.items.find((x) => x.id === other)
    if (!i) return false
    const works = worksOf(other)
    // A release holds only what was merged: an Item ticked by hand with no merged Work has no commit to look for, so it
    // is not taken as released (an Item Satisfied with no change has nothing to release).
    if (!works.some(wasMerged)) return works.some(finishesWithoutChange)
    return isDone(i, works) && !isNotYetReleased(works, released)
  }
  const item = status.items.find((i) => i.id === id)
  return item && !done(id) ? blockedBy(status.items, item, done, inRelease, context.isCyclic) : undefined
}

/**
 * When an Item is Idle (GLOSSARY): claimed with no active Work, or an active Work that is not held and has no live entry (no
 * attempt, no quota or check-slot wait). Its claim time or the Work's last event time; undefined when it is not idle. Report only.
 */
function idleSince(active: WorkRecord[], claim: Claim | undefined, live: ((workId: string) => LiveAttempt[]) | undefined): string | undefined {
  if (!active.length) return claim?.at
  if (!live) return undefined
  const idle = active.filter((r) => r.state.status !== 'held' && !stepWait(r) && live(r.id).length === 0)
  return idle.length === active.length
    ? idle
        .map((r) => factsOf(r).lastEventAt)
        .sort()
        .at(-1)
    : undefined
}

/**
 * One line per Item, as `[x] <id> <title> - <state>`: `done` (ticked in
 * STATUS.md, or a Work for it was merged into `dev` or ended Satisfied; with the last merged or
 * succeeded Work and its final Artifact, when there is one), `doing` (each Work
 * running or held: which step, on which Account, since when, and the progress
 * the Host holds for it, or why it is held; or a session's claim: who, since when) or `todo: nobody`; a `todo` Item that comes after Items not done (`(after: id, id)` in STATUS.md) reads `todo (blocked by <ids>)`, or `todo (blocked: cycle)`. An Item only
 * the Works name is shown as not in STATUS.md. A `doing` Item claimed with no active Work, or whose active Work is not held and neither runs nor waits (needs `live`), ends `; idle since <time>` (claim time, or the Work's last event). Without `live`, no progress. A done Item whose last merged Work's merge commit `released` says is not in the running release reads `done, not yet released`.
 */
export function itemLines(
  status: Pick<ParsedStatus, 'items'>,
  repository: string | undefined,
  records: WorkRecord[],
  live?: (workId: string) => LiveAttempt[],
  filter: { state?: 'todo' | 'doing' | 'done'; item?: string } = {},
  claims: Claim[] = [],
  released?: (mergeCommit: string) => boolean | undefined,
): string[] {
  return itemStates(status, repository, records, live, filter, claims, released).map((i) => i.line)
}

/**
 * One Item as data, the same facts as its `itemLines` line (which is its `line`): readers decide from these fields, never by reading the line.
 * `blocked` is the reason text of a todo Item that is Blocked (`blocked by <ids>`, `blocked: cycle`...), absent when it is Ready.
 * A `doing` Item has `workId` and `since` of its first active Work, or only `claimedBy` and `since` when it is claimed with no active Work. An Item whose only Work a newer release wrote (i-49) is `doing` with that Work's ID as `workId` and no `since`; its line ends `<work> needs a newer release`.
 */
export interface ItemState {
  id: string
  /** In STATUS.md; false for an Item only the Works or Claims name. */
  listed: boolean
  title: string
  state: 'todo' | 'doing' | 'done'
  line: string
  blocked?: string
  claimedBy?: string
  workId?: string
  since?: string
  idleSince?: string
  /** A `todo` Item with an Anchor that no longer holds at the integration tip (GLOSSARY: Stale), and the Anchor problems. Set by `projectStatus`. */
  stale?: true
  staleReason?: string[]
  /** A Claim with no Work for `claimIdleDays` (the repository's config). Set by `projectStatus`. */
  idleClaim?: true
}

/** `; outside failures: <n>` over the Works of a done Item, or nothing. */
const outsideNote = (works: WorkRecord[]): string => {
  const n = works.reduce((sum, r) => sum + outsideFailureCount(r), 0)
  return n ? `; outside failures: ${n}` : ''
}

/** The Items `itemLines` prints, as data. */
export function itemStates(
  status: Pick<ParsedStatus, 'items'>,
  repository: string | undefined,
  records: WorkRecord[],
  live?: (workId: string) => LiveAttempt[],
  filter: { state?: 'todo' | 'doing' | 'done'; item?: string } = {},
  claims: Claim[] = [],
  released?: (mergeCommit: string) => boolean | undefined,
  context: StatusContext = statusContext(status, records),
): ItemState[] {
  const listed = new Set(status.items.map((i) => i.id))
  const frozenOf = (id: string) => context.newer.filter((w) => w.item?.id === id && w.item.repository === repository)
  const named = [
    ...context.newer.flatMap((w) => (w.item && w.item.repository === repository ? [w.item.id] : [])),
    ...records.flatMap((r) => (factsOf(r).item?.repository === repository && isActive(r) ? [factsOf(r).item!.id] : [])),
    ...claims.filter((c) => c.repository === repository).map((c) => c.item),
  ]
  const unlisted = [...new Set([...named, ...(filter.item ? [filter.item] : [])])].filter((id) => !listed.has(id))
  const lines: ItemState[] = []
  for (const item of [...status.items.map((i) => ({ ...i, listed: true })), ...unlisted.map((id) => ({ id, title: '', done: false, listed: false }))]) {
    if (filter.item && item.id !== filter.item) continue
    const works = context.works({ id: item.id, repository })
    const active = works.filter(isActive)
    // Done is derived: ticked by hand (done outside System) or a Work for the Item was merged into `dev`.
    const merged = works.filter(wasMerged)
    // Or a Work for it ended Satisfied: a test showed it already holds at the base (ro-15).
    const satisfied = works.filter((r) => factsOf(r).satisfied)
    const answered = works.filter(finishesWithoutChange)
    const claim = claims.find((c) => c.item === item.id && c.repository === repository)
    const frozen = frozenOf(item.id)
    const state = isDone(item, works) ? 'done' : active.length || claim || frozen.length ? 'doing' : 'todo'
    if (filter.state && filter.state !== state) continue
    const idle = state === 'doing' ? idleSince(active, claim, live) : undefined
    const blocked = state === 'todo' ? itemBlockedBy(status, repository, records, item.id, released, context) : undefined
    const last = merged.at(-1) ?? answered.at(-1) ?? works.findLast((r) => r.state.status === 'succeeded')
    const text =
      state === 'done'
        ? `done${satisfied.length && !merged.length ? ', satisfied' : ''}${isNotYetReleased(works, released) ? ', not yet released' : ''}${last ? `; last ${[last.id, finalArtifactOf(last)].filter(Boolean).join(', ')}` : ''}${outsideNote(works)}`
        : state === 'doing'
          ? `doing: ${[...active.map((r) => doing(r, live)), ...(claim ? [`claimed by ${claim.who} since ${claim.at}`] : []), ...frozen.map((w) => `${w.id} needs a newer release`)].join(' | ')}${idle ? `; idle since ${idle}` : ''}`
          : blocked
            ? `todo (${blockedText(blocked)})`
            : 'todo: nobody'
    const markers = `${'intent' in item && item.intent ? ` (intent: ${item.intent})` : ''}${'workflow' in item && item.workflow ? ` (workflow: ${item.workflow})` : ''}${'branch' in item && item.branch ? ` (branch: ${item.branch})` : ''}`
    const line = `${item.listed ? `[${state === 'done' ? 'x' : ' '}] ${item.id} ${item.title}${markers}` : `${item.id} (not in STATUS.md)`} - ${text}`
    lines.push({
      id: item.id,
      listed: item.listed,
      title: item.title,
      state,
      line,
      ...(blocked ? { blocked: blockedText(blocked) } : {}),
      ...(state === 'doing' && !active.length && claim ? { claimedBy: claim.who, since: claim.at } : {}),
      ...(state === 'doing' && active.length ? { workId: active[0]!.id, since: admittedAt(active[0]!) } : {}),
      ...(state === 'doing' && !active.length && frozen.length ? { workId: frozen[0]!.id } : {}),
      ...(idle ? { idleSince: idle } : {}),
    })
  }
  return lines
}

/** The window in which a failed Work counts toward the two-failed-Works rule (ADR-0020 decision 4). */
const FAILED_WORKS_WINDOW_MS = 7 * 86_400_000

/**
 * The two-failed-Works rule, the one copy: the Works admitted in the last 7 days (at `now`) that failed for a cause of the change
 * itself. Two or more of one Item, and a Pass skips the Item; `readyCount` leaves it out too.
 */
export const countedFailedWorks = (works: WorkRecord[], now: number = Date.now()): WorkRecord[] =>
  works.filter((r) => now - Date.parse(admittedAt(r)) <= FAILED_WORKS_WINDOW_MS && isChangeFailure(r))

/** Whether a Pass skips the Item by the two-failed-Works rule. */
const skippedByFailures = (works: WorkRecord[], now?: number): boolean => countedFailedWorks(works, now).length >= 2

/**
 * How many Items of the repository's STATUS.md are Ready: todo, with nobody on them, not Blocked (the `todo: nobody` lines of
 * `itemLines`) and not skipped by the two-failed-Works rule. A Claim of a Scheduled session (`scheduled/<name>`) is the Pass's own, so its Item is Ready.
 */
export const readyCount = (
  status: Pick<ParsedStatus, 'items'>,
  repository: string | undefined,
  records: WorkRecord[],
  claims: Claim[] = [],
  released?: (mergeCommit: string) => boolean | undefined,
  context: StatusContext = statusContext(status, records),
): number =>
  itemStates(
    status,
    repository,
    records,
    undefined,
    { state: 'todo' },
    claims.filter((c) => !c.who.startsWith('scheduled/')),
    released,
    context,
  )
    .filter((i) => !i.blocked)
    .filter((i) => !i.listed || !skippedByFailures(context.works({ id: i.id, repository }))).length

/** The most recent earlier Works a Worker is told of in detail. */
const MAX_EARLIER = 3

/** One earlier Work as text with IDs: end status and reason, its Task, its changes and commits, and each failed verdict in full. */
function earlierText(r: WorkRecord, commitOf: ((id: string) => string | undefined) | undefined): string[] {
  const reason =
    r.state.status === 'running' ? `at step ${whoHas(r).step ?? 'none yet'}` : r.state.status === 'succeeded' ? artifactsOf(r).join(', ') : r.state.reason
  const lines = [`- ${r.id} ${r.state.status}${reason ? `: ${reason}` : ''}`]
  if (changedNothing(r)) lines.push('  changed nothing: no change to start from; its Task is the only thing to learn from')
  if (r.state.input) lines.push(`  Task (read its instructions by this ID): ${r.state.input}`)
  const changes = new Map<string, string>()
  for (const id of [...Object.values(r.state.results), ...Object.values(r.state.steps).flatMap((s) => Object.values(s.outputs))]) {
    const commit = commitOf?.(id)
    if (commit) changes.set(id, commit)
  }
  for (const [id, commit] of changes) lines.push(`  change: Artifact ${id}, commit ${commit}`)
  const last = new Map<string, Extract<WorkEvent, { type: 'verified' }>>()
  for (const e of r.events) if (e.type === 'verified') last.set(e.stepId, e)
  for (const e of last.values()) {
    if (e.verdict === 'pass') continue
    lines.push(`  verify step ${e.stepId} ${e.verdict} (subject ${e.subject}): ${e.reason}`)
    if (e.evidence?.length) lines.push(`  evidence: ${e.evidence.join(', ')}`)
  }
  return lines
}

/** What a Worker is told of an Item beyond its Task: the Item's line, and what each of the last earlier Works did and why it ended. */
export function itemNote(
  item: ItemRef,
  records: WorkRecord[],
  commitOf: ((id: string) => string | undefined) | undefined,
  status: Pick<ParsedStatus, 'items'> | undefined,
  released?: (mergeCommit: string) => boolean | undefined,
): string {
  const earlier = worksFor(records, item)
    .slice(-MAX_EARLIER)
    .reverse()
    .flatMap((r) => earlierText(r, commitOf))
  return [
    itemLines(status ?? { items: [] }, item.repository, records, undefined, { item: item.id }, [], released)[0]!,
    `(Item ${item.id}${item.repository ? ` of ${item.repository}` : ''}, from STATUS.md on dev; done once a Work for it is merged into dev, ended Satisfied or succeeded on a Workflow with no effect step; a Work never ticks or edits its Item line in STATUS.md.)`,
    '',
    ...(earlier.length
      ? [
          'Earlier Works for this Item, newest first (at most 3). Read a Task or Artifact by its ID for the details. If an earlier Work left a change, you may start from its commit instead of from scratch, and fix what its failed check names:',
          ...earlier,
        ]
      : ['No earlier Work for this Item.']),
    '',
  ].join('\n')
}
