/**
 * The operator's records, stored as Artifacts beside the Works: one table of kinds, one `add` and one `all`.
 *   - `intent@1`: what the operator settled with a caller session, stored before Items carry it out, so a result traces back to what was wanted.
 *   - `escaped-defect@1` (Item ms-1): a defect that reached `dev` or a release after the Item that carried it was verified and merged. It names the
 *     Item (by ID) or the merge commit (a hex prefix of at least 7 characters), who or what found it, why, and when. A wrong record is corrected by a
 *     new one (Item def-2): an `escaped-defect@1` with `supersedes`, or an `escaped-defect-withdrawal@1`, its own kind because it has no Item or
 *     commit (the exactly-one rule stays). `work report` counts only defects neither superseded nor withdrawn.
 *   - `confirmation@1` (Item ms-2): the operator confirmed a stored Artifact (a dataset, a set of labels); `work report` counts each as an operator act.
 *   - `release-approval@1` (Item rel-2, ADR-0019 decision 3): the Operator approved one commit of `dev` for release; `releasesBy` leaves a caller's release of it out of `releaseViolations`.
 * A new kind is one entry in `RECORDS`.
 */
import { contentIdSchema, type Artifacts } from '@system/artifacts/contract'
import { z } from 'zod'
import { WorkError } from './errors.ts'
import { channelSchema, type Caller } from './record.ts'
import { ITEM_ID } from './status-parse.ts'

type KindId = { kind: string; schemaVersion: number }
type Stored = { id: string; createdAt: string; content: unknown }

const INTENT_KIND = { kind: 'intent', schemaVersion: 1 } as const
const DEFECT_KIND = { kind: 'escaped-defect', schemaVersion: 1 } as const
const WITHDRAWAL_KIND = { kind: 'escaped-defect-withdrawal', schemaVersion: 1 } as const
const CONFIRMATION_KIND = { kind: 'confirmation', schemaVersion: 1 } as const
const RELEASE_APPROVAL_KIND = { kind: 'release-approval', schemaVersion: 1 } as const

const COMMIT_PREFIX = /^[0-9a-f]{7,40}$/
const date = z.string().min(10).max(40)

const intentSchema = z
  .object({
    title: z.string().min(1).max(200),
    /** Markdown: Outcome, Why, Constraints, Out of scope. */
    body: z
      .string()
      .min(1)
      .max(64 * 1024),
    /** The earlier `intent@1` Artifact this one replaces (a changed Intent is a new Intent). */
    supersedes: contentIdSchema.optional(),
    /** Set only when the operator settled this Intent in the caller's session (ms-2): it counts as an operator act; an Intent without it is not counted. */
    settledBy: z.literal('operator').optional(),
  })
  .strict()
export type Intent = z.infer<typeof intentSchema>

const defectSchema = z
  .object({
    /** The Item (its ID in STATUS.md) that carried the defect; exactly one of `item` and `commit`. */
    item: z.string().regex(ITEM_ID).optional(),
    /** The merge commit that carried it (a hex prefix of at least 7 characters). */
    commit: z.string().regex(COMMIT_PREFIX).optional(),
    /** The Work ID that found it, or free text. */
    foundBy: z.string().min(1).max(500),
    reason: z
      .string()
      .min(1)
      .max(8 * 1024),
    /** When it was found (ISO date or timestamp). */
    date,
    /** The Guardrail that now catches this defect (a test path, a check name, or `none: <reason>`). Optional in the stored schema for N-1 compatibility. */
    guardrail: z.string().min(1).max(1000).optional(),
    /** The earlier `escaped-defect@1` Artifact this one replaces. */
    supersedes: contentIdSchema.optional(),
  })
  .strict()
  .refine((d) => (d.item === undefined) !== (d.commit === undefined), 'name exactly one of `item` and `commit`')
export type EscapedDefect = z.infer<typeof defectSchema>
export type StoredDefect = EscapedDefect & { id: string }

const withdrawalSchema = z
  .object({
    /** The `escaped-defect@1` Artifact that was recorded wrongly. */
    withdraws: contentIdSchema,
    reason: z
      .string()
      .min(1)
      .max(8 * 1024),
    date,
  })
  .strict()
export type DefectWithdrawal = z.infer<typeof withdrawalSchema>

const confirmationSchema = z
  .object({
    /** The Artifact the operator confirmed. */
    subject: contentIdSchema,
    by: z.literal('operator'),
    /** When it was confirmed (ISO date or timestamp). */
    date,
    note: z
      .string()
      .min(1)
      .max(8 * 1024),
  })
  .strict()
type Confirmation = z.infer<typeof confirmationSchema>

const releaseApprovalSchema = z
  .object({
    /** The approved commit of `dev`: 7 to 40 lowercase hex characters, as typed at the confirmation. */
    commit: z.string().regex(COMMIT_PREFIX),
    operator: z.string().min(1),
    at: date,
    /** How the Operator approved (ADR-0036 decision 4); a record stored before has none and counts as `terminal`. */
    channel: channelSchema.optional(),
  })
  .strict()
type ReleaseApproval = z.infer<typeof releaseApprovalSchema>

/** What a CLI or MCP caller gives for a defect: the subject as an Item ID or a commit, the date optional (now). */
export interface DefectInput {
  subject: string
  foundBy: string
  reason: string
  guardrail?: string
  date?: string
  supersedes?: string
}
export interface ConfirmationInput {
  subject: string
  note: string
  date?: string
}

/** One kind: what it is stored as, how an input becomes its content, the key its `add` answers under, and how a stored one is read back. */
function record<In, Row, Result extends string>(def: {
  stored: KindId
  schema: z.ZodType
  result: Result
  /** The content to store for `input` (validated, referenced Artifacts checked); a `supersedes` in it is also put in the Artifact's lineage. */
  prepare(input: In, ctx: { artifacts: Artifacts; operator: string; channel?: Caller['channel']; now: string }): object
  row(stored: Stored): Row
}) {
  return def
}

/** The subject of a defect read as an Item ID or a commit prefix. */
function defectSubject(subject: string): { item: string } | { commit: string } {
  if (ITEM_ID.test(subject)) return { item: subject }
  if (COMMIT_PREFIX.test(subject)) return { commit: subject }
  throw new WorkError(`${subject} is neither an Item ID nor a merge commit (7 to 40 lower-case hex characters)`)
}

/** `id` must be a stored Artifact of `kind`@1; `what` names its role in the message. */
function requireStored(artifacts: Artifacts, id: string, kind: KindId, what: string): void {
  const read = artifacts.get(id)
  if (read.state !== 'stored') throw new WorkError(`${what} ${id} is not a stored Artifact`)
  if (read.envelope.kind !== kind.kind || read.envelope.schemaVersion !== kind.schemaVersion)
    throw new WorkError(`${what} ${id} is not an ${kind.kind}@${kind.schemaVersion} Artifact`)
}

const RECORDS = {
  intent: record<Intent, { at: string; settledBy?: 'operator' }, 'intent'>({
    stored: INTENT_KIND,
    schema: intentSchema,
    result: 'intent',
    prepare(intent, { artifacts }) {
      if (intent.supersedes) requireStored(artifacts, intent.supersedes, INTENT_KIND, 'supersedes')
      return intent
    },
    row: ({ createdAt, content }) => ({ at: createdAt, ...((content as Intent).settledBy ? { settledBy: (content as Intent).settledBy! } : {}) }),
  }),
  defect: record<DefectInput, StoredDefect, 'defect'>({
    stored: DEFECT_KIND,
    schema: defectSchema,
    result: 'defect',
    prepare(input, { artifacts, now }) {
      const content = defectSchema.parse({
        ...defectSubject(input.subject),
        foundBy: input.foundBy,
        reason: input.reason,
        ...(input.guardrail !== undefined ? { guardrail: input.guardrail } : {}),
        date: input.date ?? now,
        ...(input.supersedes ? { supersedes: input.supersedes } : {}),
      })
      if (content.supersedes) requireStored(artifacts, content.supersedes, DEFECT_KIND, 'supersedes')
      return content
    },
    row: ({ id, content }) => ({ ...(content as EscapedDefect), id }),
  }),
  withdrawal: record<{ withdraws: string; reason: string; date?: string }, DefectWithdrawal, 'withdrawal'>({
    stored: WITHDRAWAL_KIND,
    schema: withdrawalSchema,
    result: 'withdrawal',
    prepare(input, { artifacts, now }) {
      const content = withdrawalSchema.parse({ withdraws: input.withdraws, reason: input.reason, date: input.date ?? now })
      requireStored(artifacts, content.withdraws, DEFECT_KIND, 'withdraws')
      return content
    },
    row: ({ content }) => content as DefectWithdrawal,
  }),
  confirmation: record<ConfirmationInput, Confirmation, 'confirmation'>({
    stored: CONFIRMATION_KIND,
    schema: confirmationSchema,
    result: 'confirmation',
    prepare(input, { artifacts, now }) {
      const content = confirmationSchema.parse({ subject: input.subject, by: 'operator', date: input.date ?? now, note: input.note })
      if (artifacts.get(content.subject).state !== 'stored') throw new WorkError(`${content.subject} is not a stored Artifact`)
      return content
    },
    row: ({ content }) => content as Confirmation,
  }),
  approval: record<{ commit: string }, ReleaseApproval, 'approval'>({
    stored: RELEASE_APPROVAL_KIND,
    schema: releaseApprovalSchema,
    result: 'approval',
    prepare: (input, { operator, channel, now }) =>
      releaseApprovalSchema.parse({ commit: input.commit.toLowerCase(), operator, at: now, ...(channel ? { channel } : {}) }),
    row: ({ content }) => content as ReleaseApproval,
  }),
}
type Records = typeof RECORDS
export type RecordKind = keyof Records
type InputOf<K extends RecordKind> = Parameters<Records[K]['prepare']>[0]
type RowOf<K extends RecordKind> = ReturnType<Records[K]['row']>
type ResultOf<K extends RecordKind> = { [R in Records[K]['result']]: string }

/** Register the record kinds with the Artifact store; returns what unregisters them. */
export function registerRecordKinds(artifacts: Artifacts): (() => void)[] {
  return Object.values(RECORDS).map((r) => artifacts.registerKind({ ...r.stored, content: r.schema }))
}

/** The Artifact kind of a record, for a reader that looks one up by ID prefix (an Item's `intent:`). */
export const recordKind = (kind: RecordKind): KindId => RECORDS[kind].stored

export class OperatorRecords {
  private readonly artifacts: Artifacts
  private readonly now: () => string

  constructor(artifacts: Artifacts, now: () => string = () => new Date().toISOString()) {
    this.artifacts = artifacts
    this.now = now
  }

  /** Store a record of `kind` as the operator of `caller`; answers `{ <intent|defect|withdrawal|confirmation|approval>: <Artifact ID> }`. */
  async add<K extends RecordKind>(kind: K, input: InputOf<K>, caller: Pick<Caller, 'operatorId' | 'channel'>): Promise<ResultOf<K>> {
    const def = RECORDS[kind] as unknown as Records['defect']
    const content = def.prepare(input as never, { artifacts: this.artifacts, operator: caller.operatorId, channel: caller.channel, now: this.now() }) as {
      supersedes?: string
    }
    const envelope = await this.artifacts.put({
      ...def.stored,
      content,
      ...(content.supersedes ? { supersedes: [content.supersedes] } : {}),
      classification: 'local-private',
      producer: { type: 'operator', ref: caller.operatorId },
    })
    return { [def.result]: envelope.id } as ResultOf<K>
  }

  /** Every stored record of `kind`. */
  all<K extends RecordKind>(kind: K): RowOf<K>[] {
    const def = RECORDS[kind]
    const found: RowOf<K>[] = []
    for (const id of this.artifacts.idsByPrefix(def.stored.kind, '')) {
      const read = this.artifacts.get(id)
      if (read.state === 'stored') found.push(def.row({ id, createdAt: read.envelope.createdAt, content: read.envelope.content }) as RowOf<K>)
    }
    return found
  }
}
