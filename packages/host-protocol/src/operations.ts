/**
 * The Host's operation table (PROP-0004 C4, C8): one row per operation,
 * `method -> { params, handler, authority }`. A row is the only place an
 * operation's name, shape and authority are written; the README's API
 * reference is generated from it. What a row needs from outside the Host core
 * (Artifacts, credentials, Workers) comes in as `Services`.
 */
import { createHash } from 'node:crypto'
import {
  directTask,
  factsOf,
  itemsQuery,
  projectStatus,
  parseWorkflow,
  resolve,
  workStatus,
  CLASSIFICATIONS,
  ITEM_ID,
  itemSchema,
  newItemSchema,
  type ItemFile,
  WorkError,
  WorkflowError,
  contentIdSchema as artifactId,
  z,
  type Capabilities,
  type OperatorRecords,
} from '@system/work/contract'
import type { QuotaReading, Admission, Caller, Host, WorkRecord } from '@system/work'
import { known } from './lookup.ts'
import { traceWork, type TraceStore } from './trace.ts'
import { workReport } from './work-report.ts'
import { workersView } from './workers-view.ts'
import { MAX_FRAME, NOT_ALLOWED, RpcError, fitsFrame, row, type Method, type Methods } from './index.ts'

/** What the operations need besides the Host: the DSH-backed parts, which tests replace. */
export interface Services {
  capabilities: Capabilities
  /** Store bytes as a `file@1` Artifact. */
  putFile(data: Uint8Array, mediaType: string, classification: string, caller: Caller): Promise<{ id: string }>
  /** An Artifact's envelope and occurrences, or its state when it is not stored. */
  artifact(id: string): unknown
  readBytes(id: string): Promise<Uint8Array>
  newTask(
    instructions: string,
    repository: string | undefined,
    ref: string | undefined,
    context: string[],
    caller: Caller,
    item?: string,
    against?: string,
  ): Promise<{ task: string; base?: string; note?: string }>
  /** ckt-8: the Task of the integration Work of milestone branch `branch` (base: `origin/dev`), and the Items merged into the branch since it was cut. */
  milestoneTask(repository: string, branch: string, caller: Caller): Promise<{ task: string; base?: string; items: string[] }>
  /** `item.new` / `item.update`: write `.system/items/<id>.yaml` into the repository's checkout (nothing committed). */
  writeItem(
    repository: string,
    file: Omit<ItemFile, 'id'> & { id?: string },
    mode: 'new' | 'update',
  ): Promise<{ path: string; yaml: string; id: string; warnings: string[] }>
  /** The operator's records: Intents, confirmations, Escaped defects and their withdrawals, release approvals. */
  operatorRecords: OperatorRecords
  /** A Workflow file a Workflow uses: `workflows/<name>` at the base commit of the `input` Task, else beside the Host's own code; undefined when neither has it. */
  workflowFile(name: string, input: string | undefined): string | undefined
  /** The credential store, when its row is mounted: without it the Host serves no `credentials.*` operation (`serveHost`), though the table, which the clients derive from, lists them. */
  credentials?: {
    set(name: string, value: string): Promise<void>
    describe(name: string): Promise<{ configured: boolean; source?: string; writable?: boolean }>
  }
  workers(): Promise<{ registered: string[]; accounts: { ref: string; quota?: QuotaReading }[] }>
  /** The profile's policy for Approvals through `system mcp` (ADR-0036); the defaults without it. */
  approvalPolicy?(): { heldWork: boolean; verifyAgain: boolean; releaseApprove: boolean; accounts: boolean; clients: string[] }
  /** Whether `commit` is in the running release of `repository`: false when it is not, undefined when unknown. */
  releaseHolds?(repository: string, commit: string): Promise<boolean | undefined>
}

/** The policy of `services`, or the defaults of ADR-0036 decision 3 when it gives none. */
const approvalPolicy = (services: Services) =>
  services.approvalPolicy?.() ?? { heldWork: true, verifyAgain: true, releaseApprove: true, accounts: true, clients: ['claude-code'] }

/** The sentence of the summaries that name `dev`, `main`, `m/<name>` and `origin`: written once. */
const BRANCH_DEFAULTS =
  "(`dev`, `main`, `m/<name>` and `origin` here are the defaults of the integration branch, release branch, Batch prefix and remote that the repository's `.system/repository.yaml` may change.)"

/** The shapes of results (ADR-0033 decision 5): loose objects that name what a caller relies on; the MCP tool's `outputSchema` is derived from them. */
const workRecord = z.looseObject({ id: z.string(), events: z.array(z.unknown()), state: z.looseObject({ status: z.string() }) })
const anObject = z.looseObject({})
const artifactResult = (key: string) => z.looseObject({ [key]: z.string() })
const claimResult = z.looseObject({ repository: z.string(), item: z.string(), who: z.string() })
const itemRef = z.looseObject({ id: z.string(), title: z.string(), state: z.enum(['todo', 'doing', 'done']) })
const notes = z.array(z.string())

const commandId = z.string().min(1).optional()
const workId = z.string().min(1)
const date = z.string().refine((d) => !Number.isNaN(Date.parse(d)), 'not a date')
/** Bytes as base64: canonical, so what was sent is what is stored. */
const base64 = z
  .string()
  .max(MAX_FRAME)
  .refine((text) => Buffer.from(text, 'base64').toString('base64') === text, 'not canonical base64')

/** A used Workflow file: the one the caller sent, else the one the Host finds (PROP-0007 decision 7). */
const usedFile =
  (files: Record<string, string>, found: (name: string) => string | undefined) =>
  (name: string): string => {
    const text = Object.hasOwn(files, name) ? files[name] : found(name)
    if (text === undefined)
      throw new WorkflowError([`no Workflow file ${name}: not sent with the Workflow (uses), not in workflows/ of the input's base commit, nor of the Host`])
    return text
  }

/**
 * Start `begin`, then answer as soon as it says its Work is being driven: the
 * run goes on without the caller. A refusal before that point (no such Work,
 * already running) is the answer. A failure after it is the Work's to show.
 */
async function started(host: Host, id: string, begin: (started: () => void) => Promise<unknown>): Promise<WorkRecord> {
  let go!: () => void
  const ready = new Promise<void>((resolve) => {
    go = resolve
  })
  const done = begin(go)
  done.catch(() => {})
  await Promise.race([ready, done])
  return known(host, id)
}

/** What `work.submit` and `milestone.merge` ask: the Workflow (contents and the files it uses) or a single Task by capability, and what to do with the Work. */
interface SubmitParams {
  workflow?: string
  uses: Record<string, string>
  capabilities?: string[]
  input?: string
  worker?: string
  force?: boolean
  run: boolean
  commandId?: string
}

export function operations(services: Services) {
  /** An mcp-channel call (ADR-0036) is refused when that kind's switch is off or the client is not in the profile's list; other channels are not asked. */
  const mcpAllowed = (op: string, kind: 'heldWork' | 'verifyAgain' | 'releaseApprove' | 'accounts', caller: Caller) => {
    if (caller.channel?.type !== 'mcp') return
    const policy = approvalPolicy(services)
    if (!policy[kind]) throw new RpcError(NOT_ALLOWED, `${op}: this operation through MCP is switched off in the profile (@system/work approval.${kind})`)
    if (!policy.clients.includes(caller.channel.client.name))
      throw new RpcError(NOT_ALLOWED, `${op}: the MCP client ${caller.channel.client.name} is not in the profile's approval.clients`)
  }
  /** One function for the life of the Host, so the answers `projectStatus` remembers per process stay keyed to it. */
  const releaseHolds = services.releaseHolds?.bind(services)
  /** What `status` and `status.items` both print: the Items of the repository's `.system/items/` files as data, and the notes on reading it. */
  const statusData = async (host: Host, p: { repository: string; state?: 'todo' | 'doing' | 'done'; item?: string }) => {
    const status = await projectStatus(p.repository, {
      records: host.view.list(),
      claims: host.view.claims(),
      releaseHolds,
      filter: { state: p.state, item: p.item },
      live: (workId) => host.view.live(workId),
      newer: host.view.newer(),
    })
    return { items: status.items, notes: status.notes, ...(status.missing ? { missing: true as const } : {}) }
  }
  /** Admit a Work and, unless `run` is false, start it: `work.submit`, and the integration Work of `milestone.merge`. */
  const submit = (host: Host, p: SubmitParams, caller: Caller) => {
    const available = services.capabilities.available()
    const parsed = (text: string) => {
      try {
        return parseWorkflow(text)
      } catch (error) {
        if (error instanceof WorkflowError && error.message.includes('expected object, received'))
          throw new Error('workflow is neither the path of a readable .yaml file nor the contents of a Workflow file')
        throw error
      }
    }
    const admission: Admission = p.workflow
      ? {
          spec: resolve(
            parsed(p.workflow),
            available,
            usedFile(p.uses, (name) => services.workflowFile(name, p.input)),
          ),
          input: p.input,
          worker: p.worker,
          force: p.force,
          caller,
          source: { kind: 'workflow-file', fileHash: `sha256:${createHash('sha256').update(p.workflow).digest('hex')}` },
        }
      : {
          spec: directTask(p.capabilities!, p.input !== undefined, available),
          input: p.input,
          worker: p.worker,
          force: p.force,
          caller,
          source: { kind: 'direct-task' },
        }
    return host
      .submit(admission, { commandId: p.commandId })
      .then((work) => (p.run ? started(host, work.id, (go) => host.run(work.id, { commandId: p.commandId && `${p.commandId}:run`, started: go })) : work))
  }
  return {
    'work.submit': row({
      authority: 'caller',
      result: workRecord,
      summary:
        "Admit a Work and run it (unless `run` is false), from the contents of a Workflow file (through MCP, `system mcp`, `workflow` may instead be a bundled Workflow's name (`develop`) or the path of a Workflow .yaml file on this machine, `~` expanded, and the Sub-workflows beside it are read too; the Host's own call takes contents only), or a single Task by capability, and return its record; with `run` false it only admits, and `work.run` starts it later. `uses` may hold the contents of the Workflow files it uses (Sub-workflows), by file name; a file not sent is read from `workflows/` at the input Task's base commit, else beside the Host's code. They are joined into the pinned spec now. With `worker`, only that Worker may take the Worker steps of the Work; it is refused when that Worker is not registered or lacks the capabilities of a step. Without `worker`, it is refused when no registered Account provides all capabilities of a Worker step. When the input Task names an Item that already has a running or held Work, or is Blocked (it comes after Items not done: `blocked by ...`), it is refused, naming the Work and its Account or what blocks it, unless `force` is true.",
      params: z
        .object({
          workflow: z.string().min(1).optional(),
          uses: z.record(z.string(), z.string()).default({}),
          capabilities: z.array(z.string().min(1)).min(1).optional(),
          input: artifactId.optional(),
          worker: z.string().min(1).optional(),
          force: z.boolean().optional(),
          run: z.boolean().default(true),
          commandId,
        })
        .strict()
        .refine((p) => Boolean(p.workflow) !== Boolean(p.capabilities), 'give exactly one of workflow and capabilities'),
      handler: submit,
    }),
    'work.run': row({
      authority: 'caller',
      result: workRecord,
      summary: 'Start admitted or interrupted Work and return its record once it is running; follow it with `work.events`.',
      params: z.object({ workId, commandId }).strict(),
      handler: (host, p) => started(host, p.workId, (go) => host.run(p.workId, { commandId: p.commandId, started: go })),
    }),
    'work.retry': row({
      authority: 'caller',
      result: workRecord,
      summary:
        'Run a step of failed, cancelled or held Work again as a new attempt, and return its record once it is running; the steps after it are reset. A verify step is refused here, whatever the caller type: it is asked again with `work.verifyAgain`, served only on the operator socket.',
      params: z
        .object({
          workId,
          step: z.string().min(1).optional(),
          worker: z.string().min(1).optional(),
          reason: z.string().default('retried by the operator'),
          commandId,
        })
        .strict(),
      handler: (host, p, caller) =>
        started(host, p.workId, (go) =>
          host.retry(p.workId, { step: p.step, worker: p.worker, reason: p.reason, caller, commandId: p.commandId, started: go }),
        ),
    }),
    'work.verifyAgain': row({
      authority: 'operator',
      result: workRecord,
      summary:
        "Ask a verify step of failed, cancelled or held Work again as a new attempt on the same subject with the same pinned criteria, and return its record once it is running; its earlier verdict stays recorded and no longer counts, the steps after it are reset. Only a human caller, on the operator socket; the CLI sends it as `system work retry <work> --step <verify step>` after its terminal confirmation, and `system mcp` as a tool (channel `mcp`) when the profile's `approval.verifyAgain` is on and the client is in `approval.clients`.",
      params: z.object({ workId, step: z.string().min(1), reason: z.string().default('retried by the operator'), commandId }).strict(),
      handler(host, p, caller) {
        mcpAllowed('work.verifyAgain', 'verifyAgain', caller)
        return started(host, p.workId, (go) =>
          host.retry(p.workId, { step: p.step, reason: p.reason, caller, verifyAgain: true, commandId: p.commandId, started: go }),
        )
      },
    }),
    'work.cancel': row({
      destructive: true,
      authority: 'caller',
      result: z.union([workRecord, z.literal('requested')]),
      summary: 'Stop Work: its record once cancelled, or `"requested"` while a run is stopping its attempt.',
      params: z.object({ workId, reason: z.string().default('cancelled by the operator'), commandId }).strict(),
      handler: (host, p, caller) => host.cancel(p.workId, { reason: p.reason, caller, commandId: p.commandId }),
    }),
    'work.show': row({
      read: true,
      authority: 'caller',
      result: workRecord,
      summary:
        'The Work record: events and state; while Worker attempts run, also `live`: per attempt its step, Worker, start, last activity, elapsed and quiet seconds, whether it is stalled, and the `progress` its Runtime last reported (turns, last tool, tokens, stage). `live` is an observation of the moment, never part of the record.',
      params: z.object({ workId }).strict(),
      handler(host, p) {
        const record = known(host, p.workId)
        const live = host.view.live(p.workId)
        return live.length ? { ...record, live } : record
      },
    }),
    'work.list': row({
      read: true,
      authority: 'caller',
      result: z.array(z.looseObject({ id: z.string(), status: z.string(), specId: z.string(), events: z.number() })),
      summary:
        'Every Work as `{ id, status, specId, events, item?, repository?, hold?, awaiting? }`; `events` is how many events its log holds (the log only grows, so the same count means the same record); `status` is `admitted, not running` for a Work admitted and never run; `item` is the Item (ID) its Task names, absent for a Work whose Task names none; `repository` is the repository of that Item, and a held Work also has `hold` (`approval` or `inconclusive`, why it is held) and `awaiting` (the step it awaits). With `since` (a date or timestamp, inclusive): only the Works admitted at or after it.',
      params: z.object({ since: date.optional() }).strict(),
      handler(host, p) {
        const from = p.since === undefined ? undefined : Date.parse(p.since)
        return host.view
          .list()
          .filter((r) => from === undefined || Date.parse(factsOf(r).admittedAt) >= from)
          .map((r) => {
            const { id: item, repository } = factsOf(r).item ?? {}
            const held = r.state.status === 'held'
            const hold = held ? r.events.findLast((e) => e.type === 'terminal')?.hold : undefined
            // An inconclusive hold is on the step of the verdict that was inconclusive last (an approval hold names its step).
            const verdict = held && hold === 'inconclusive' ? r.events.findLast((e) => e.type === 'verified') : undefined
            const awaiting = held
              ? ((verdict?.type === 'verified' && verdict.verdict === 'inconclusive' ? verdict.stepId : undefined) ?? r.state.awaiting)
              : undefined
            return {
              id: r.id,
              status: workStatus(r),
              specId: r.state.specId,
              events: r.events.length,
              ...(item ? { item } : {}),
              ...(repository ? { repository } : {}),
              ...(hold ? { hold } : {}),
              ...(awaiting ? { awaiting } : {}),
            }
          })
      },
    }),
    'work.replay': row({
      read: true,
      authority: 'caller',
      result: z.looseObject({ state: z.unknown(), matches: z.boolean() }),
      summary: 'Fold the recorded events again: `{ state, matches }`. Runs nothing.',
      params: z.object({ workId }).strict(),
      handler: (host, p) => (known(host, p.workId), host.view.replay(p.workId)),
    }),
    'work.trace': row({
      read: true,
      authority: 'caller',
      result: anObject,
      summary:
        'What happened to a Work, in order, from stored Artifacts and events: per Attempt its step, Account, model, start, duration, usage and parsed Attempt log (commands run, files read and written, final statement; or the log ID and size only when it has no such events), each verdict with failed `check-run` output tails, each `reopened` event, each effect, and the terminal outcome. Through MCP, results over 32 KiB are cut with a marker.',
      params: z.object({ workId }).strict(),
      handler(host, p) {
        const record = known(host, p.workId)
        return traceWork(record, {
          artifact: (id) => services.artifact(id) as ReturnType<TraceStore['artifact']>,
          readBytes: (id) => services.readBytes(id),
        })
      },
    }),
    'work.report': row({
      read: true,
      authority: 'caller',
      result: anObject,
      summary:
        "With `workId`: duration, attempts, time waited for a slot, rate-limited attempts, operator touches and usage of a Work, from its events, and for each `research.citation-check` verdict `citations`: the sources confirmed, not confirmed and unreadable and the confirmed ratio against the criteria's minimum. With `since` (a date or timestamp, read as UTC when it has no zone; `until` excludes, `escaped` replaces the recorded Escaped defects with a count the report labels as an override): the headline measure (Items merged per operator act, `headline`: Intents the operator settled, confirmations, releases (merges of `dev` into `main`) and human touches) and the five measures of effect over every Work admitted in the range, each with its counts; Escaped defects are the recorded `escaped-defect@1` Artifacts (`defect.add`) whose Item was merged in the range and that no later defect supersedes and no withdrawal names: Verified Success Rate, Recurring Failure Rate, Escaped Defect Rate, Cost per Verified Work, Time to Verified Resolution, `activeCoreLines` (the active core lines on `dev` at the start and end of the range, from git, a trend; `unknown` without git), `recurringClasses` (classes seen twice or more, each with `count`, `example`, `first` and `last` admission times, and `parts`: its failures grouped by the failure's `check` and `cause` fields, with counts and an example Work), `needsOperator` (the failures only the operator can end, from their first one: one `{ cause, count, example, last }` per cause among `signed-out`, `toolchain` and `locked`, latest first), and the attempts' tool-seconds per second (`toolSecondsPerSecond`; not a share: parallel tool calls overlap, so it can pass 1), `usage` (token totals, cache-read share, priced cost and attempts by usage outcome, in total and by Runtime, Account and local day of admission), `spend` (the same attempts in `failed`, `redone`, `unaccepted` and `accepted`, each shaped like `usage.total`), and `reopenRounds` (reopened steps per Work and in total, median and p90 over succeeded Works, `failedAfterCap`: failed Works the Workflow's `retry` had reopened).",
      params: z.object({ workId: workId.optional(), since: date.optional(), until: date.optional(), escaped: z.number().int().min(0).optional() }).strict(),
      handler: (host, p) => workReport(host, services, p),
    }),
    'work.events': row({
      read: true,
      authority: 'caller',
      result: z.looseObject({ events: z.array(z.unknown()), status: z.string() }),
      summary: 'The events with `seq` above `after` (all when omitted) and the current status: `{ events, status }`. Poll it to follow a Work.',
      params: z.object({ workId, after: z.number().int().min(-1).optional() }).strict(),
      handler(host, p) {
        const record = known(host, p.workId)
        return { events: record.events.filter((e) => e.seq > (p.after ?? -1)), status: record.state.status }
      },
    }),
    'approval.decide': row({
      authority: 'operator',
      summary:
        "Record a human's decision on what held Work awaits, and continue it. Only a human caller; the CLI sends it after its terminal confirmation, and `system mcp` as the tool `approval.decide` (channel `mcp`) when the profile's `approval.heldWork` is on and the client is in `approval.clients`.",
      params: z.object({ workId, decision: z.enum(['approved', 'denied']), reason: z.string().min(1), commandId }).strict(),
      handler(host, p, caller) {
        if (caller.type !== 'human') throw new RpcError(NOT_ALLOWED, 'approval.decide: needs a human caller')
        mcpAllowed('approval.decide', 'heldWork', caller)
        return started(host, p.workId, (go) => host.decide(p.workId, { decision: p.decision, reason: p.reason, caller, commandId: p.commandId, started: go }))
      },
    }),
    'approval.policy': row({
      read: true,
      authority: 'caller',
      result: z.looseObject({
        heldWork: z.boolean(),
        verifyAgain: z.boolean(),
        releaseApprove: z.boolean(),
        accounts: z.boolean(),
        clients: z.array(z.string()),
      }),
      summary:
        "The profile's policy for Approvals given through `system mcp` (ADR-0036): `{ heldWork, verifyAgain, releaseApprove, accounts, clients }`, the switch of each kind and the names of the clients that see the tools. `system mcp` reads it to decide what it lists; it is not an MCP tool.",
      params: z.object({}).strict(),
      handler: () => approvalPolicy(services),
    }),
    'release.approve': row({
      authority: 'operator',
      result: z.looseObject({ approval: z.string() }),
      summary:
        "Store a `release-approval@1` Artifact: the Operator approves the commit of `dev` (7 to 40 hex characters) for release: `{ approval }`, the Artifact ID. A caller session may then release that commit also when it touches what is not delegated; `work.report` does not list it in `releaseViolations`. Only a human caller, on the operator socket; the CLI sends it as `system release approve <commit>` after its terminal confirmation, and `system mcp` as a tool (channel `mcp`) when the profile's `approval.releaseApprove` is on and the client is in `approval.clients`.",
      params: z.object({ commit: z.string().regex(/^[0-9a-fA-F]{7,40}$/), commandId }).strict(),
      handler(_host, p, caller) {
        if (caller.type !== 'human') throw new RpcError(NOT_ALLOWED, 'release.approve: needs a human caller')
        mcpAllowed('release.approve', 'releaseApprove', caller)
        return services.operatorRecords.add('approval', { commit: p.commit.toLowerCase() }, caller)
      },
    }),
    'task.new': row({
      authority: 'caller',
      result: z.looseObject({ task: z.string(), base: z.string().optional(), note: z.string().optional() }),
      summary:
        'Store a `task@1` Artifact (and, with `repository`, the exact base commit): `{ task, base? }`. ' +
        BRANCH_DEFAULTS +
        ' With `against`, the base is a change from that commit of `repository`, so a verifier selects checks by the files that differ between the two. With `item`, the Task names that Item of the repository (`.system/items/<id>.yaml`, see `status`); for a file Item it stores the file as an `item@1` Artifact (at the commit it was read at), adds it to `context` beside any Intent, and writes instructions that name the Item and give its YAML; it is refused when the repository has neither, when its `dev` has no Item of that ID, and when a succeeded Work of the same Item and repository merged (the refusal names it; a follow-up needs `force`), and when the Item breaks the Anchor rule (ADR-0029: an Anchor is a backticked path followed by `: "excerpt"` or an entry of `anchors[]` that holds at the commit it was read at; every other non-`new` path exists; the refusal names each problem, `force` does not lift it, and a Pass skips the Item as "needs Anchors"), and when the Item is Blocked (it comes after Items not done: `(after: id, id)`, or waits for a release: `(released: id, id)`; the refusal says "blocked by ..." or "blocked until released: ...") unless `force` is true. When the Item has `(branch: m/<name>)`, the Task records that milestone branch and its base is the tip of `origin/<branch>`, created from `origin/dev` when the origin has none (a branch name other than `m/<name>` is refused); its Work merges into that branch. For each Item it comes after directly (`after`, in that order) that a succeeded Work on a Workflow with no effect step finished, the Artifacts of that Work\'s result (the last such Work) are added to `context`, and the instructions get one line for it: its ID, its title and each result as `<step>.<output>: <Artifact ID>` (an Item done by a merge, by Satisfied or by hand adds nothing). When the Item has `(intent: <12 hex>)`, that `intent@1` Artifact is added to the Task\'s `context` (refused unless the prefix is exactly one stored `intent@1`). A `ref` that names a local branch with an `origin/<branch>` counterpart is fetched first (`origin <branch>`, bounded); it is refused, naming both commits, when the origin has commits the branch lacks (use `origin/<branch>`), and when the fetch fails the Task is stored and the result\'s `note` says so. An explicit `origin/...` ref or a commit is not checked. With `item`, no `ref` and no Batch branch, the base is the tip of the integration branch the Item was read from (`origin/dev`, fetched anew for this Task, never reused from an earlier read; the result\'s `note` says how, and how old the ref is when the fetch failed), not the checkout\'s `HEAD`; a Task without an Item and without `ref` starts the same way from the tip of the repository\'s remote integration branch, fetched anew (the checkout\'s `HEAD` when the repository has no such ref). An absent `ref` is left to that rule; `HEAD` given explicitly is the checkout\'s `HEAD`.',
      params: z
        .object({
          instructions: z.string().min(1),
          repository: z.string().min(1).optional(),
          ref: z.string().min(1).optional(),
          context: z.array(artifactId).default([]),
          item: z.string().regex(ITEM_ID).optional(),
          against: z.string().min(1).optional(),
          force: z.boolean().optional(),
          commandId,
        })
        .strict(),
      async handler(host, p, caller) {
        await host.gate.checkTask(p.item, p.repository, p.force)
        return services.newTask(p.instructions, p.repository, p.repository ? p.ref : undefined, p.context, caller, p.item, p.repository ? p.against : undefined)
      },
    }),
    'milestone.merge': row({
      authority: 'caller',
      result: z.looseObject({ items: notes, work: workRecord }),
      summary:
        "Submit the integration Work of Batch branch `branch` (`m/<name>`) of `repository` (ckt-8): store a Task whose base is the tip of `origin/dev` (fetched now) and whose instructions name the branch and the Items merged into it since it was cut, then admit and, unless `run` is false, run the Workflow `workflow` on it (its contents; through MCP, `system mcp`, omitted, a name or a path it is read as `work.submit`'s is and omitted means the bundled `merge`, whose Worker merges the branch into the base tree and resolves conflicts, whose checks run as the `merge_group` event, and whose publish merges into `dev` only when they pass). Returns `{ items, work }`: the Items merged into the branch (what to look at when the checks fail) and the Work's record. Refused when the branch is not `m/<name>` or `origin` has none.",
      params: z
        .object({
          repository: z.string().min(1),
          branch: z.string().min(1),
          workflow: z.string().min(1).optional(),
          uses: z.record(z.string(), z.string()).default({}),
          worker: z.string().min(1).optional(),
          run: z.boolean().default(true),
          commandId,
        })
        .strict(),
      async handler(host, p, caller) {
        if (!p.workflow)
          throw new Error('milestone.merge needs the contents of the integration Workflow (`merge`); `system mcp` and the CLI send the bundled one')
        const made = await services.milestoneTask(p.repository, p.branch, caller)
        const work = await submit(host, { workflow: p.workflow, uses: p.uses, input: made.task, worker: p.worker, run: p.run, commandId: p.commandId }, caller)
        return { items: made.items, work }
      },
    }),
    'intent.new': row({
      authority: 'caller',
      result: artifactResult('intent'),
      summary:
        'Store an `intent@1` Artifact, what the operator settled with a caller session before Items carry it out: `{ intent }`, the Artifact ID. `body` is Markdown (Outcome, Why, Constraints, Out of scope). With `supersedes`, the Intent replaces an earlier one, which must be a stored `intent@1` Artifact; a changed Intent is a new Intent. Set `settledByOperator: true` only when the operator settled this Intent in this session: it counts as an operator act in `work.report`; without it the Intent is not counted.',
      params: z
        .object({
          title: z.string().min(1).max(200),
          body: z.string().min(1),
          supersedes: artifactId.optional(),
          settledByOperator: z.boolean().optional(),
          commandId,
        })
        .strict(),
      handler: (_host, { settledByOperator, commandId: _id, ...intent }, caller) =>
        services.operatorRecords.add('intent', { ...intent, ...(settledByOperator ? { settledBy: 'operator' as const } : {}) }, caller),
    }),
    'artifact.confirm': row({
      authority: 'caller',
      result: artifactResult('confirmation'),
      summary:
        'Store a `confirmation@1` Artifact: the operator confirmed the stored Artifact `subject` (a dataset, a set of labels): `{ confirmation }`, the Artifact ID. `note` says what was confirmed; `date` (default now) is when. Call it only when the operator confirmed it in this session: `work.report` counts each as an operator act.',
      params: z
        .object({
          subject: artifactId,
          note: z
            .string()
            .min(1)
            .max(8 * 1024),
          date: z.string().min(10).max(40).optional(),
          commandId,
        })
        .strict(),
      handler: (_host, { commandId: _id, ...p }, caller) => services.operatorRecords.add('confirmation', p, caller),
    }),
    'defect.add': row({
      authority: 'caller',
      result: artifactResult('defect'),
      summary:
        'Store an `escaped-defect@1` Artifact: a defect that escaped the Item (an Item ID) or the merge commit (7 to 40 hex characters) named by `subject`: `{ defect }`, the Artifact ID. `foundBy` is the Work ID that found it or text; `reason` says what was wrong; `guardrail` names the test path, check name, or `none: <reason>` that now catches it (a superseding record may add it to an old defect); `date` (default now) is when it was found. `work.report` counts the recorded defects whose Item was merged in its range and lists counted defects without a Guardrail in `defectsWithoutGuardrail`. With `supersedes`, the defect replaces an earlier one, which must be a stored `escaped-defect@1` Artifact and is no longer counted; a wrong record is corrected, not edited.',
      params: z
        .object({
          subject: z.string().min(1),
          foundBy: z.string().min(1).max(500),
          reason: z
            .string()
            .min(1)
            .max(8 * 1024),
          guardrail: z.string().min(1).max(1000),
          date: z.string().min(10).max(40).optional(),
          supersedes: artifactId.optional(),
          commandId,
        })
        .strict(),
      handler: (_host, { commandId: _id, ...p }, caller) => services.operatorRecords.add('defect', p, caller),
    }),
    'defect.list': row({
      read: true,
      authority: 'caller',
      result: z.looseObject({ defects: z.array(z.unknown()), withdrawals: z.array(z.unknown()) }),
      summary:
        'The recorded Escaped defects and withdrawals: `{ defects, withdrawals }` as stored (a defect that another supersedes or a withdrawal names is still listed; the reader leaves it out as `work.report` does). `system release prepare` reads it.',
      params: z.object({}).strict(),
      handler: () => ({ defects: services.operatorRecords.all('defect'), withdrawals: services.operatorRecords.all('withdrawal') }),
    }),
    'defect.withdraw': row({
      authority: 'caller',
      result: artifactResult('withdrawal'),
      summary:
        'Store an `escaped-defect-withdrawal@1` Artifact: the `escaped-defect@1` Artifact `withdraws` was recorded wrongly and is no longer counted by `work.report`: `{ withdrawal }`, the Artifact ID. `reason` says why; `date` (default now) is when. `withdraws` must be a stored `escaped-defect@1` Artifact.',
      params: z
        .object({
          withdraws: artifactId,
          reason: z
            .string()
            .min(1)
            .max(8 * 1024),
          date: z.string().min(10).max(40).optional(),
          commandId,
        })
        .strict(),
      handler: (_host, { commandId: _id, ...p }, caller) => services.operatorRecords.add('withdrawal', p, caller),
    }),
    status: row({
      read: true,
      authority: 'caller',
      result: notes,
      summary:
        'The status of a project ' +
        BRANCH_DEFAULTS +
        ": one line per Item file of the repository's `.system/items/` on its `origin/dev` tip (else `dev`), as `[x] <id> <title> - <state>`. `done`: a Work for the Item was merged into `dev` (read from the Host's store), or marked done by hand for work done outside System (with the last merged Work and its final Artifact, the merged change or the report, when known; `work show` lists every Artifact); `doing`: a Work whose Task names the Item is running or held (its ID, step, Account, since when, and its live progress, or why it is held); `todo`: nobody, or `todo (blocked by <ids>)` / `todo (blocked until released: <ids>)` / `todo (blocked: cycle)` for a Blocked Item (it comes after Items not done, by `(after: id, id)`, or waits for Items not yet in the running release, by `(released: id, id)`, at the end of its line; derived, never stored). An Item with `(intent: <12 hex>)` shows it after its title. A `done` Item whose merge commit is not in the running release says `done, not yet released`. `state` and `item` narrow it; Item files that could not be read follow as `note:` lines, after one that names the ref read, whether `origin dev` was fetched for it (it is fetched when the last fetch is more than 3 minutes old; a failed fetch is named) and how old the ref is. A `doing` Item whose Work a newer release wrote shows `doing: <work> needs a newer release`, with that Work in `workId` and one `note:` line `<work> needs a newer release` (a Work whose Item cannot be read is only a note); the Host neither drives nor cancels it, and `status` keeps its shape for a reader of the previous release. Read the Work by ID for details.",
      params: z
        .object({ repository: z.string().min(1), state: z.enum(['todo', 'doing', 'done']).optional(), item: z.string().regex(ITEM_ID).optional() })
        .strict(),
      async handler(host, p) {
        const { items, notes } = await statusData(host, p)
        return [...items.map((i) => i.line), ...notes.map((problem) => `note: ${problem}`)]
      },
    }),
    'status.items': row({
      read: true,
      authority: 'caller',
      result: z.looseObject({ items: z.array(itemRef.extend({ line: z.string() })), notes, missing: z.boolean().optional() }),
      summary:
        "The data behind `status`: `{ items, notes, missing? }`. `missing` is true when the repository's `dev` has no Item files. `items` is one `{ id, listed, title, state, line, blocked?, claimedBy?, workId?, since?, idleSince? }` per line `status` prints (same params, same order), where `state` is `todo`, `doing` or `done`, `line` is that human line, `blocked` is the reason of a Blocked `todo` Item (absent when it is Ready), `claimedBy` and `since` name a session that claimed an Item with no active Work, and `workId` and `since` the first running or held Work of a `doing` Item. `notes` are the `note:` lines without the prefix. Callers decide from these fields, not from `line`. A Work a newer release wrote shows its Item as `doing` with its ID in `workId` and the `line` ending `<work> needs a newer release`, and one note names it: no key and no `state` value is new, so a reader of the previous release reads the same shape.",
      params: z
        .object({ repository: z.string().min(1), state: z.enum(['todo', 'doing', 'done']).optional(), item: z.string().regex(ITEM_ID).optional() })
        .strict(),
      handler: (host, p) => statusData(host, p),
    }),
    'items.query': row({
      read: true,
      authority: 'caller',
      result: z.looseObject({
        repository: z.string(),
        items: z.array(itemRef.extend({ works: z.array(z.looseObject({ id: z.string(), status: z.string() })) })),
        totals: anObject,
        notes,
        missing: z.boolean().optional(),
      }),
      summary:
        'Query the Items of a repository (ADR-0033): `{ repository, intent?, state?, since? }` gives `{ repository, items, totals, notes, missing? }`. Each of `items` is `{ id, title, state, works, stale?, staleReason?, idleClaim?, claimedBy?, intent? }` with `state` as `status` derives it and `works` the `{ id, status, admittedAt }` of its Works, oldest first. `stale` marks a `todo` Item with an Anchor that no longer holds at the tip of the integration branch (`staleReason` names it); `idleClaim` a Claim with no Work for `claimIdleDays` of `.system/repository.yaml` (default 7). `totals` are `items` `{ done, doing, todo, stale }` and `works` `{ ended, accepted, successRate, costUsd, worksWithUnknownCost, duration }`, the definitions `work.report` uses (`successRate` is `unknown` with no ended Work). `intent` (12 hex) keeps the Items that carry it, `state` those in that state, `since` the Works admitted at or after it. Nothing is changed or deleted.',
      params: z
        .object({
          repository: z.string().min(1),
          intent: z
            .string()
            .regex(/^[0-9a-f]{12}$/)
            .optional(),
          state: z.enum(['todo', 'doing', 'done']).optional(),
          since: date.optional(),
        })
        .strict(),
      handler: (host, p) =>
        itemsQuery(p.repository, {
          records: host.view.list(),
          claims: host.view.claims(),
          releaseHolds,
          live: (workId) => host.view.live(workId),
          ...(p.intent ? { intent: p.intent } : {}),
          ...(p.state ? { state: p.state } : {}),
          ...(p.since ? { since: p.since } : {}),
        }),
    }),
    'item.claim': row({
      authority: 'caller',
      result: claimResult,
      summary:
        "Claim an Item of the repository's `.system/items/` before submitting a Work for it: `{ repository, item, who, at }`, with `who` the caller's operator ID, or the optional `who` of the form `scheduled/<name>` (a Pass claims as its Schedule; any other value is refused). `status` then shows the Item as `doing`, claimed by `who` since `at`; a Work submitted for the Item takes the claim over. Refused when the Items cannot be read, the Item is not among them, the Item has a running or held Work, or is claimed by another caller, unless `force` is true.",
      params: z
        .object({
          repository: z.string().min(1),
          item: z.string().regex(ITEM_ID),
          force: z.boolean().optional(),
          who: z
            .string()
            .regex(/^scheduled\/[A-Za-z0-9._-]+$/, 'who must be scheduled/<name>')
            .optional(),
          commandId,
        })
        .strict(),
      async handler(host, p, caller) {
        return host.claim(p.repository, p.item, caller, p.force, { commandId: p.commandId }, p.who)
      },
    }),
    'item.release': row({
      authority: 'caller',
      result: claimResult,
      summary:
        "End the Claim on an Item (`item.claim`): `{ repository, item, who, at }` of the Claim deleted. `status` then shows the Item as `todo` again. Refused when the Item has no Claim, or the Claim's `who` is not the caller's (or the optional `who`, as `item.claim` reads it), unless `force` is true.",
      params: z
        .object({
          repository: z.string().min(1),
          item: z.string().regex(ITEM_ID),
          force: z.boolean().optional(),
          who: z
            .string()
            .regex(/^scheduled\/[A-Za-z0-9._-]+$/, 'who must be scheduled/<name>')
            .optional(),
          commandId,
        })
        .strict(),
      async handler(host, p, caller) {
        return host.release(p.repository, p.item, caller, p.force, { commandId: p.commandId }, p.who)
      },
    }),
    'item.new': row({
      authority: 'caller',
      result: z.looseObject({ path: z.string(), yaml: z.string(), id: z.string(), warnings: z.array(z.string()) }),
      summary:
        "Write a new Item file `.system/items/<id>.yaml` (ADR-0033, ADR-0041) into the repository's checkout: `item` is checked against `item@1` (a refusal names each field) and its Anchors at the tip of the integration branch (fetched now). Leave `id` out: the Host gives the Item `i-<n>`, one more than the highest the repository has had, and never gives one twice. Returns `{ path, yaml, id, warnings }`. `warnings` is an array of strings, empty when there is nothing to say: one for each other Item that is not done, names a path that `item.files` also names, and is not before or after this one through `after`; it names that Item's ID and the shared paths. It never refuses and adds no `after`. An `id` you give is kept; it is refused when it exists (as a file), and a hand-picked `i-<n>` raises the count to at least `n`. It commits and pushes nothing: the caller commits it, and the repository check checks it.",
      params: z.object({ repository: z.string().min(1), item: newItemSchema, commandId }).strict(),
      handler: (_host, p) => services.writeItem(p.repository, p.item, 'new'),
    }),
    'item.update': row({
      authority: 'caller',
      result: z.looseObject({ path: z.string(), yaml: z.string(), id: z.string(), warnings: z.array(z.string()) }),
      summary:
        "Replace the file `.system/items/<id>.yaml` of an existing Item with `item`, checked as `item.new` checks it. Returns `{ path, yaml, id, warnings }`. `warnings` is an array of strings, empty when there is nothing to say: one for each other Item that is not done, names a path that `item.files` also names, and is not before or after this one through `after`; it names that Item's ID and the shared paths. It never refuses and adds no `after`. `item` needs its `id`. Refused when the Item has no file. It commits and pushes nothing.",
      params: z.object({ repository: z.string().min(1), item: itemSchema, commandId }).strict(),
      handler: (_host, p) => services.writeItem(p.repository, p.item, 'update'),
    }),
    'artifact.put': row({
      authority: 'caller',
      result: anObject,
      summary: 'Store bytes (base64, within the frame limit) as a `file@1` Artifact: its envelope.',
      params: z
        .object({
          data: base64,
          mediaType: z.string().min(1).default('application/octet-stream'),
          classification: z.enum(CLASSIFICATIONS).default('local-private'),
          commandId,
        })
        .strict(),
      handler: (_host, p, caller) => services.putFile(Buffer.from(p.data, 'base64'), p.mediaType, p.classification, caller),
    }),
    'artifact.show': row({
      read: true,
      authority: 'caller',
      result: z.unknown(),
      summary: "An Artifact's envelope and occurrences, or why it is not stored.",
      params: z.object({ id: artifactId }).strict(),
      handler: (_host, p) => services.artifact(p.id),
    }),
    'artifact.cat': row({
      read: true,
      authority: 'caller',
      result: z.looseObject({ data: z.string(), offset: z.number(), size: z.number() }),
      summary:
        "The bytes of a blob Artifact as `{ data, offset, size }`, `data` in base64: from `offset` (default 0), at most `maxBytes` (default all of them); `size` is the whole Artifact's byte count, so a caller reads a large one in parts. Refused when the part does not fit a frame. Through MCP, `maxBytes` defaults to what fits the result bound.",
      params: z.object({ id: artifactId, offset: z.number().int().min(0).optional(), maxBytes: z.number().int().min(1).optional() }).strict(),
      async handler(_host, p) {
        const all = await services.readBytes(p.id)
        const offset = p.offset ?? 0
        const data = Buffer.from(all.subarray(offset, p.maxBytes === undefined ? undefined : offset + p.maxBytes)).toString('base64')
        if (!fitsFrame(data))
          throw new WorkError(`${p.id} is too large for one reply (${data.length} bytes in base64); read it in parts with offset and maxBytes`)
        return { data, offset, size: all.byteLength }
      },
    }),
    'workers.list': row({
      read: true,
      authority: 'caller',
      result: anObject,
      summary:
        'The registered Workers, and each configured agent account with why it is or is not available, its label, provider account ID (never a token), a note when the profile still sets `priority` (ignored), and its last quota reading (5-hour and weekly share used, reset time, when read) or why it is unreadable. `busy` lists each Worker attempt running now or holding a slot across every repository, as `{ account, work, repository?, item?, step, since }` (plus `uncertain: true` for an attempt lost at start whose slot is still held; verifier check runs are not listed). `room` says how many Accounts could take one more parallel Work now: `accounts` registered, `free` of them with a free slot (running attempts under `maxConcurrentAttempts`) and Headroom under their Ceiling (as routing reads them), `unknown` the refs among those whose quota is unreadable (counted free when they have a slot), and with `repository` (a path, or several) `ready`: per repository, the number of Ready Items of its `.system/items/` (todo, nobody on them, not Blocked), or an `error`. Information for the caller only: the Host never picks an Item.',
      params: z.object({ repository: z.union([z.string().min(1), z.array(z.string().min(1))]).optional() }).strict(),
      handler: (host, p) => workersView(host, services, releaseHolds, p),
    }),
    'workers.login': row({
      authority: 'operator',
      summary:
        'Sign a browser Account (`web/<site>/<name>`) in: import the contents of a cookie file, or without one open a visible window where the Host has a display. Returns whether it is signed in; no cookie value is returned.',
      params: z.object({ ref: z.string().min(1), cookies: z.string().max(MAX_FRAME).optional() }).strict(),
      handler: (_host, p) => services.capabilities.operateOn(p.ref, 'sign-in', (w) => w.signIn?.({ step: 'login', cookies: p.cookies })),
    }),
    'workers.loginRemote': row({
      authority: 'operator',
      result: z.looseObject({ url: z.string(), port: z.number(), ssh: z.string(), expiresAt: z.number() }),
      summary:
        "Start a remote sign-in of a browser Account: its profile opens headed on a private display and a viewer is served on 127.0.0.1 behind a random token. Returns `{ url, port, ssh, expiresAt }`; the operator tunnels to the port over SSH. Follow with `workers.loginWait`. `system mcp` offers it as a tool (channel `mcp`) when the profile's `approval.accounts` is on and the client is in `approval.clients`.",
      params: z.object({ ref: z.string().min(1) }).strict(),
      handler(_host, p, caller) {
        mcpAllowed('workers.loginRemote', 'accounts', caller)
        return services.capabilities.operateOn(p.ref, 'sign-in', (w) => w.signIn?.({ step: 'remote' }))
      },
    }),
    'workers.loginWait': row({
      authority: 'caller',
      result: z.looseObject({ signedIn: z.boolean(), detail: z.string() }),
      summary:
        'Wait until the remote sign-in of an Account ends (Save, Cancel in the viewer, or its 15 minutes), or with `cancel` end it now. Returns whether the profile is signed in.',
      params: z.object({ ref: z.string().min(1), cancel: z.boolean().optional() }).strict(),
      handler: (_host, p) => services.capabilities.operateOn(p.ref, 'sign-in', (w) => w.signIn?.({ step: 'wait', cancel: p.cancel === true })),
    }),
    'workers.recheck': row({
      authority: 'operator',
      result: z.looseObject({ ready: z.boolean(), state: z.string(), detail: z.string() }),
      summary:
        "Recheck a browser Account that is quarantined or cooling down: its profile opens headed on a private display and the sign-in, Chat mode and temporary chat are checked; nothing is sent. Returns `{ ready, state, detail }`; the Account is `ready` again only when the check passes, and this is the only way out of `needs-sign-in` and `challenged`. For a CLI Account the provider locked (failure kind `locked`) it removes the stored lock, with nothing sent to the provider and no CLI spawned (the detail says when the lock was recorded), and for one not locked it changes nothing: the operator vouches for the account, and if the provider still refuses the next attempt locks it again; it is the only way out of a lock. The CLI sends it as `system workers recheck`, and `system mcp` as a tool (channel `mcp`) when the profile's `approval.accounts` is on and the client is in `approval.clients`.",
      params: z.object({ ref: z.string().min(1) }).strict(),
      handler(_host, p, caller) {
        mcpAllowed('workers.recheck', 'accounts', caller)
        return services.capabilities.operateOn(p.ref, 'recheck', (w) => w.recheck?.())
      },
    }),
    'credentials.status': row({
      read: true,
      authority: 'caller',
      result: z.array(z.looseObject({ name: z.string(), configured: z.boolean() })),
      summary: 'Whether each name is configured, and from where: `{ name, configured, source? }` per name. Values never leave the Host.',
      params: z.object({ names: z.array(z.string().min(1)).min(1) }).strict(),
      // A whitelist: describe() also returns `masked` (the ends of the secret), and a new field of it must not reach a caller (ADR-0038 decision 2).
      handler: async (_host, p) =>
        Promise.all(
          p.names.map(async (name: string) => {
            const { configured, source, writable } = await services.credentials!.describe(name)
            return { name, configured, ...(source === undefined ? {} : { source }), ...(writable === undefined ? {} : { writable }) }
          }),
        ),
    }),
    'credentials.set': row({
      destructive: true,
      authority: 'operator',
      summary: 'Store a value under a name in the DSH credential store. Nothing returns it.',
      params: z.object({ name: z.string().min(1), value: z.string().min(1), commandId }).strict(),
      async handler(_host, p) {
        await services.credentials!.set(p.name, p.value)
        return { stored: p.name }
      },
    }),
  } satisfies Methods
}
