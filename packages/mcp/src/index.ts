/**
 * The MCP route of the client contract: one tool per operation of the table in `@system/api`, and beside the tools only the
 * common skills, in every mode, for a client with the Skills extension, and the events, for one with the Events extension (`events.ts`). In the
 * read-only mode and in the mode of another machine, only the operations that `@system/api` lists for it are served, and to a
 * device that has the notes of a Project those of the notes.
 *
 * No tool is named here but `work_wait`, which can answer later than its call (`wait.ts`). The table gives each tool its name (the operation's, with `.` shown as `_`), its description,
 * its input and output schema and its read-only hint, so this route cannot offer an operation the command line lacks.
 * No tool asks for a confirmation: the Development phase lets a client run each operation directly.
 */
import { McpServer, type ServerContext, type ServerExtension } from '@modelcontextprotocol/server'
import {
  errorLine,
  machineOperations,
  noteOperations,
  operationNames,
  operations,
  readOnlyOperations,
  topical,
  type Operation,
  type OperationName,
} from '@system/api'
import type { z } from 'zod'
import { skillsExtension, type Skills } from './extension.ts'
import { resultOf, waits } from './wait.ts'

/** Carries out one operation on the Host: the result, or a rejection with an `ApiError`. `timeoutMs` is how long to wait for the answer, where the operation bounds it. */
export type CallHost = (name: OperationName, params: unknown, timeoutMs?: number) => Promise<unknown>

/** How to read what System holds: the part of the instructions that every mode shares. */
const reading = `In a Work, candidate is the Worker’s commit, on integration.branch; check.verdict is the Check Verdict for that commit; acceptance "unverified" means no Verifier judged the outcome, so a pass is no verified result; integration "blocked" means the Check failed.
Each change Attempt has a report: status, reason and, for each criterion, met, unmet, blocked or check with evidence. check: the Check answers it, not the Worker. An unmet or blocked one or an invalid report fails the step. It is the Worker’s statement, not a Verdict.
A review Attempt has a reading: the commit read and, with evidence, a criterion verdict (met, not-met, unknown) for each acceptance criterion it names: the reader’s statement, not the Check Verdict; it decides no merge.
A Work that changes no repository has no candidate and no Check; result names the Artifact with its text.
Read an Artifact a Work names (result, task, log, Check output) with artifact_read, a long one by offset.`

/** Which Workflow takes which work, what a Task holds and the steps of a research: what both modes that submit say. */
const choosing = `Choose the Workflow:
- development: a change to a repository the operator approved.
- investigate: a question that the files of an approved repository answer.
- research: a question for sources on the web that no single official page settles.
- operations: whether a running system keeps the limits of a case in an approved repository.
- brainstorm: ideas, or a choice between candidates.
- review: a second reading of the open pull request of an earlier Work.`
const taskShape = `The task of work_submit: development requires title (one line), goal (text) and acceptance (a list of unique lower-case slug id and requirement); research and investigate require title, goal, decides (what the answer would change) and evidence (what counts as an answer: one text, points as (1), (2)); brainstorm requires title and goal. Optional: context (text), constraints (a list of texts). A refusal names every wrong path. workflow, project, item, topic, repository, ref, tier and reports are parameters beside the task. Every Work but a review, a repair and a replay needs an item or a topic.`
const researchSteps = `Steps of a research:
1. research_list with a word in text: use an earlier result.
2. project_list: take the Project and topic that fit; project_add or topic_add only when none does.
3. work_submit: one question a Work, about three points at most; submit several Works together.
4. work_wait for each.
5. research_show: read the answer and which points are missing.
6. Tell the operator what was concluded and what was not found.
7. research_change: mark it, with a note of where that went.`

/** The most characters of the instructions that Claude Code shows. */
const MOST_SHOWN = 4096
/** When a session reads and adds to the notes. */
const keeping =
  'Read the notes with notes_show before work, and when the operator settles something that stays true, keep it with notes_add, in their words, never a secret'

/**
 * What a session of any repository knows of System before it looks for a tool. Claude Code shows only the first 4096
 * characters, so the choice of a Workflow comes first; the longer guidance is the skill in `skills/system`.
 */
export const instructions = `Use System to have a Worker carry a whole task on this machine's Host and keep the record: a change to a repository, a question to answer from sources, a choice to prepare. ${choosing}
A Task of research or brainstorm can go to outside websites: put nothing private or sensitive in it. A Worker of the Host does its own Task and submits no Work. Before the first Work of a session, read the skill named system, with skill_read where you lack it: how to write a Task, prove a result and when to ask the operator.
${keeping}.
Ask the operator with todo_ask; keep the answer with todo_answer: it approves no merge.
${taskShape}
${researchSteps}
Submit a Work once and keep its ID. Without a key, the same request returns the same Work (duplicate: true) only while its ref resolves to the same commit; a moved HEAD or branch or a new key starts a new Work.
When the operator asks how System is doing, call status first: it has all, also what waits for them. unknown there means not known, not that nothing waits.
See a Work again with work_show; never submit again to recover one, unless the error of a late work_submit says so. If a call says "not connected", ask again first, with status: a Host can take over a minute to start. If it still does, tell the operator and stop.
work_wait may become a task: go on, its end comes. Else give it a limit, or run system work wait --work <id> in the background. Ending a wait stops no Work.
${reading}
Every tool is also a command: system <operation>.`

/** The instructions of the read-only mode, whose session has no tool that starts, publishes or changes anything. */
const readOnlyInstructions = `This session can read System but cannot submit: no tool here starts, publishes or changes a Work. If the operator wants work done, tell them that this session cannot submit it.
Before you read the first Work, read the skill named system, with skill_read where you lack it; skill_read also gives each page that a skill names.

System holds durable Works, each carried by Workers on the operator's Host. Find a Work with work_list and see it with work_show. Wait for one that runs with work_wait: if your client makes the call a task, go on, and the end comes by itself; else give it a limit in seconds, or call it again while it says running. Ending the wait does not stop the Work.
When the operator asks how System is doing, call status first: one answer has the Host, the Works, the failures, the open pull requests and what waits for the operator. unknown there means not known, never that nothing waits.
Answer in the operator's language, what waits for them first, then whether the Host is well, what runs and what failed, in at most about 120 words unless they ask for more. A failure group whose lastAt is before host.servingSince last happened before the Host started: tell it as that, not as a present fault, and not as repaired, which status cannot know. operator.asked is always empty here: questions to the operator are not told to this session, so it does not mean that nothing waits. The title, when, waiting, doing or done someone wrote for an item of todo is a note that the live state can contradict: tell it as a note, and where the two differ go by the live state. The state of an item follows from its Works, its pull requests and whether the list says that a merge does not finish it (more), except where because rests on those written words.
If a call says "not connected", ask again first, with status: a Host that just started can take a minute or longer to listen. If it still says so, tell the operator and stop.
${reading}`

/** The instructions of the mode of another machine, which has the notes of the Projects `notes`, with as many of the names as a client shows. */
function submitInstructions(notes: readonly string[]): string {
  const whole = submitText(notes.join(', '))
  if (whole.length <= MOST_SHOWN) return whole
  const more = (left: number) => `and ${left} more that do not fit here`
  let room = MOST_SHOWN - submitText(more(notes.length)).length
  const shown = notes.filter((name) => {
    if (name.length + 2 > room) return false
    room -= name.length + 2
    return true
  })
  return submitText([...shown, more(notes.length - shown.length)].join(', '))
}
const submitText = (
  projects: string,
) => `This session is on another device than the Host. Call status first: it has the running Works, each Project's work list (todo) with the item ids, and what waits for the operator. operator.asked has the questions only of the Projects that the settings give this device: an empty list does not mean that nothing waits, nor does unknown. A failure group whose lastAt is before host.servingSince last happened before the Host started: tell it so, not as a present fault, and not as repaired, which status cannot know.${projects === '' ? '' : `\n${keeping}; this device has the notes of these Projects and of no other: ${projects}.`}
You can read, submit a Work (work_submit), keep the work list (todo_add, todo_change), add a Project or a topic (project_add, topic_add) and mark a research result (research_change). You cannot publish or cancel a Work, clean raw text, see Accounts, change settings, ask the operator through the work list or record their answer. Merging and releasing are done on the Host's machine: tell the operator which pull request is ready.

Before the first Work, read the skill named system, with skill_read where you lack it.
Give each work_submit as item the id of the item it is for in its Project's list, or for ${topical} a topic. A brainstorm names its project too. A new id, also a mistyped one, adds the item: see itemAdded in the receipt. Give a key of your own, such as <item>/<n>, another if it is taken. After a lost answer send exactly the same request again, key included: it returns the same Work.
Only a few Works of this device may be unfinished; the refusal names them. work_wait may become a task: go on, its end comes. Else give it a limit. Ending a wait stops no Work. If the Host does not list this machine, say so and stop.
A repository is an absolute path on the Host's machine, as work_list shows; the Worker starts from ref and sees no file of this device.

${choosing}
A Task of research or brainstorm can go to outside websites: put nothing private in it.
${taskShape}
${researchSteps}
candidate is the Worker's commit; check.verdict is its Check Verdict, and a pass is no verified result. A report is the Worker's statement. A review's reading has a criterion verdict (met, not-met, unknown) for each acceptance criterion it names: the reader's statement, not the Check Verdict; it decides no merge. Read a result, Task or log with artifact_read.`

/** The name an MCP client sees: `work.submit` is `work_submit`. */
const toolName = (name: string): string => name.replaceAll('.', '_')

/** The command line's line for the same failure, and its code at `_meta['system/errorCode']`. */
function failure(error: unknown) {
  const { code, line } = errorLine(error)
  const text =
    code === 'not_connected'
      ? `${line}\nAsk again first, with status, which changes nothing. Submit no new Work to recover an old one; if it still does not answer, tell the operator the Host is not connected.`
      : line
  return { isError: true as const, content: [{ type: 'text' as const, text }], _meta: { 'system/errorCode': code } }
}

/**
 * The schema a tool advertises, which lets every value through: the Host is the one that validates, so parameters that do
 * not fit are refused as `invalid_params` in the words the command line gets, not in the SDK's own.
 */
export function advertised(params: z.ZodObject) {
  return { '~standard': { ...params['~standard'], validate: (value: unknown) => ({ value }) } }
}

/**
 * The schema of a tool's answers, open at every depth to fields it does not name and, in a field of fixed texts, to a
 * text it does not know. A session keeps this server while the Host is updated, and a newer Host, which has checked the
 * answer against its own contract, may add both. The rest of the schema holds: a missing field or a wrong type is refused.
 */
function answered(result: z.ZodObject) {
  const standard = result['~standard']
  const open = ({ jsonSchema }: { jsonSchema: { additionalProperties?: unknown; type?: unknown; enum?: unknown; const?: unknown } }) => {
    if (jsonSchema.additionalProperties === false) delete jsonSchema.additionalProperties
    if (jsonSchema.type !== 'string') return
    delete jsonSchema.enum
    delete jsonSchema.const
  }
  /** Whether a newer Host may have added what the issue is about. `true` as the only value of a field stays the only one. */
  const added = (issue: z.core.$ZodIssue) =>
    issue.code === 'unrecognized_keys' ||
    (issue.code === 'invalid_value' && typeof issue.input === 'string' && issue.values.some((known) => typeof known === 'string'))
  return {
    '~standard': {
      ...standard,
      validate: (value: unknown) => {
        // The server sends the answer itself, not this value, so what was added stays in it.
        const issues = result.safeParse(value, { reportInput: true }).error?.issues.filter((issue) => !added(issue)) ?? []
        return issues.length > 0 ? { issues } : { value }
      },
      jsonSchema: {
        ...standard.jsonSchema,
        output: (options: Parameters<typeof standard.jsonSchema.output>[0]) => standard.jsonSchema.output({ ...options, libraryOptions: { override: open } }),
      },
    },
  }
}

/** What the server serves: everything, what a session on another device may read, or what a machine the settings name may ask. */
export type Mode = 'all' | 'read-only' | 'submit'
/** What a mode serves and tells. The Host decides which notes a device gets: the list here only spares its client a refusal. */
function offered(mode: Mode, notes: readonly string[]): { served: readonly OperationName[]; instructions: string } {
  if (mode === 'all') return { served: operationNames, instructions }
  if (mode === 'read-only') return { served: readOnlyOperations, instructions: readOnlyInstructions }
  return { served: notes.length === 0 ? machineOperations : [...machineOperations, ...noteOperations], instructions: submitInstructions(notes) }
}

/** What a session takes of `packages/api/src/index.ts` of a release, its own or another. */
export type Contract = Pick<typeof import('@system/api'), 'operations' | 'readOnlyOperations' | 'machineOperations'>
/** Gives a server the tools of `release`, and throws before it changes one when they cannot be made. Without `skills` it keeps those it has. */
export type Replace = (release: Contract, skills?: Skills) => void

/**
 * `skills` are served in every mode. `events` is the extension that `eventsOf` made for the same `callHost`, one for all servers
 * of it. `notes` has the Projects whose notes the settings give the device, for the mode
 * `submit`. `called` runs after each call and can replace the tools and the skills, of which the client is told once.
 */
export function createServer(
  callHost: CallHost,
  skills: Skills,
  events: ServerExtension,
  mode: Mode = 'all',
  notes: readonly string[] = [],
  called?: (replace: Replace) => void,
): McpServer {
  const { served, instructions: told } = offered(mode, notes)
  const { extension: tasks, wait } = waits(callHost)
  const server = new McpServer(
    { name: 'system', version: '0.0.0' },
    {
      instructions: told,
      debouncedNotificationMethods: ['notifications/tools/list_changed'],
      extensions: [skillsExtension(() => skills), tasks, events],
    },
  )
  const tool = (name: OperationName, operation: Operation) =>
    [
      toolName(name),
      {
        title: name,
        description: operation.summary,
        inputSchema: advertised(operation.params as z.ZodObject),
        outputSchema: answered(operation.result as z.ZodObject),
        annotations: { readOnlyHint: operation.read, openWorldHint: false },
      },
      async (args: unknown, ctx: ServerContext) => {
        try {
          return name === 'work.wait' ? await wait(operation.params, args, ctx) : resultOf(await callHost(name, args))
        } catch (error) {
          return failure(error)
        } finally {
          called?.(replace)
        }
      },
    ] as const
  const replace: Replace = (release, given = skills) => {
    // A mode that withholds something gives a session no operation that it did not have at its start.
    const names =
      mode === 'all'
        ? (Object.keys(release.operations) as OperationName[])
        : (mode === 'read-only' ? release.readOnlyOperations : release.machineOperations).filter((name) => served.includes(name))
    const made = names.map((name) => tool(name, release.operations[name]))
    for (const one of tools) one.remove()
    tools = made.map((one) => server.registerTool(...one))
    const changed = JSON.stringify(given.entries) !== JSON.stringify(skills.entries)
    skills = given
    if (changed) server.sendResourceListChanged()
  }
  let tools = served.map((name) => server.registerTool(...tool(name, operations[name])))
  return server
}
