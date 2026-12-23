/**
 * The MCP route of the client contract: one tool per operation of the table in `@system/api`, and nothing else. In the
 * read-only mode, only the operations the table marks `read` are served, less those in `WITHHELD`.
 *
 * No tool is named here. The table gives each tool its name (the operation's, with `.` shown as `_`), its description,
 * its input and output schema and its read-only hint, so this route cannot offer an operation the command line lacks.
 * No tool asks for a confirmation: the Development phase lets a client run each operation directly.
 */
import { McpServer } from '@modelcontextprotocol/server'
import { errorLine, operationNames, operations, type Operation, type OperationName } from '@system/api'
import type { z } from 'zod'

/** Carries out one operation on the Host: the result, or a rejection with an `ApiError`. */
export type CallHost = (name: OperationName, params: unknown) => Promise<unknown>

/** How to read what System holds: the part of the instructions that both modes share. */
const reading = `Read a Work this way: candidate is the commit the Worker produced and integration.branch is where it sits; check.verdict is the Check Verdict for that exact commit (pass or fail); acceptance "unverified" means no Verifier judged the outcome, so a pass is not a verified result; integration "blocked" means the Check failed and nothing was integrated.
Each change Attempt has a report with status, reason and criteria: id, status (met, unmet, blocked) and evidence. Any criterion not met blocks the step; an invalid report fails it. The report is the Worker’s statement, not a Verdict; the Host matches IDs and presence without judging evidence. A Task Artifact holds canonical JSON text.
A Work of a Workflow that changes no repository has no candidate and no Check; result names the Artifact holding its text, read with artifact_read.
Artifacts named by a Work (the task, the Worker log, the Check output) are read with artifact_read; use offset for a long one.`

/**
 * What a session of any repository knows of System before it looks for a tool. Claude Code shows only the first 4096
 * characters, so the choice of a Workflow comes first; the longer guidance is the skill in `skills/system`.
 */
export const instructions = `Use System to have a Worker carry a whole task on this machine's Host and keep the record: a change to a repository, a question to answer from sources, a report to check, a choice to prepare. Choose the Workflow by the kind of work:
- development: a change to a repository the operator approved.
- investigate: a question that the files of an approved repository answer.
- research: a question for sources on the web.
- engineering: whether a running system keeps the limits of a case in an approved repository.
- attest: a report written elsewhere, to be checked against the sources it cites.
- sort: research results to merge into findings and compare with the known ones, from the Task's text alone.
- brainstorm: ideas, or a choice between candidates.
- review: a second reading of the open pull request of an earlier Work.
A Task of research, attest, sort or brainstorm can go to outside websites: put nothing private or sensitive in it. A Worker started by the Host does its own Task and submits no Work. Before the first Work of a session, read the skill named system if you have it: how to write a Task, prove a result and when to ask the operator.

System holds durable Works. For a Workflow that changes a repository, a Worker runs in a worktree and the Check runs on the exact result.
Give work_submit a task object matching its Workflow: development requires title (one line), goal (text), acceptance (a list of unique lower-case slug id and requirement); context (text) and constraints (a list of texts) are optional. Brainstorm requires title and goal, allows context and constraints, and declares no acceptance. A refusal names every wrong path and the declared fields. The tier, Workflow, repository, ref, Project and the number of reports of a research (reports) are submission parameters, not Task fields. Memory stays separate.
Submit a Work once with work_submit and keep the Work ID. Without an explicit key, the same request returns the same Work (duplicate: true) only while its ref resolves to the same commit; a moved HEAD or branch starts a new Work, as does a new key.
When the operator asks how System is doing, call status first: one answer has the Host, the Works, the failures, the Accounts, the open pull requests and what waits for the operator. unknown there means not known, never that nothing waits.
To see a Work again, use work_show with its ID; never submit again to recover one, unless the error of a late work_submit says to send the same request. If a call says "not connected", the Host is not running: say so and stop.
Use work_wait to wait briefly for an outcome; call it again if running, or use system work wait --work <id> for a longer wait.
${reading}
Every tool is also a command: system <operation>, for example system work show --work <id>.`

/** The instructions of the read-only mode, whose session has no tool that starts, publishes or changes anything. */
const readOnlyInstructions = `This session can read System but cannot submit: no tool here starts, publishes or changes a Work, and none lists Accounts. If the operator wants work done, tell them that this session cannot submit it.

System holds durable Works, each carried by Workers on the operator's Host. Find a Work with work_list and see it with work_show. work_wait waits briefly for one that is running; call it again if it still runs.
When the operator asks how System is doing, call status first: one answer has the Host, the Works, the failures, the open pull requests and what waits for the operator. unknown there means not known, never that nothing waits.
If a call says "not connected", the Host is not running or cannot be reached: say so and stop.
${reading}`

/** The name an MCP client sees: `work.submit` is `work_submit`. */
const toolName = (name: string): string => name.replaceAll('.', '_')

/** The command line's line for the same failure, and its code at `_meta['system/errorCode']`. */
function failure(error: unknown) {
  const { code, line } = errorLine(error)
  const text = code === 'not_connected' ? `${line}\nThe Host is not running or cannot be reached. Submit no new Work to recover an old one; tell the operator the Host is not connected.` : line
  return { isError: true as const, content: [{ type: 'text' as const, text }], _meta: { 'system/errorCode': code } }
}

/**
 * The schema a tool advertises, which lets every value through: the Host is the one that validates, so parameters that do
 * not fit are refused as `invalid_params` in the words the command line gets, not in the SDK's own.
 */
function advertised(params: z.ZodObject) {
  return { '~standard': { ...params['~standard'], validate: (value: unknown) => ({ value }) } }
}

/** Operations that change nothing and that the read-only mode still leaves out: `account.list` shows the emails of Accounts. */
const WITHHELD: readonly OperationName[] = ['account.list']

export function createServer(callHost: CallHost, { readOnly = false } = {}): McpServer {
  const server = new McpServer({ name: 'system', version: '0.0.0' }, { instructions: readOnly ? readOnlyInstructions : instructions })
  for (const name of operationNames) {
    const operation: Operation = operations[name]
    if (readOnly && (!operation.read || WITHHELD.includes(name))) continue
    server.registerTool(
      toolName(name),
      {
        title: name,
        description: operation.summary,
        inputSchema: advertised(operation.params as z.ZodObject),
        outputSchema: operation.result as z.ZodObject,
        annotations: { readOnlyHint: operation.read, openWorldHint: false },
      },
      async (args: unknown) => {
        try {
          const result = await callHost(name, args)
          return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }], structuredContent: result as Record<string, unknown> }
        } catch (error) {
          return failure(error)
        }
      },
    )
  }
  return server
}
