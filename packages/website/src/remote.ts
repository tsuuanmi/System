/**
 * The turns and email questions of an Account that names a machine: the Host calls the program there
 * (`bin/website-machine.ts`) through `@system/work/ssh`, and the program runs the code of the provider. One call lasts as
 * long as what it asks for and is made once: whatever happens to it, the text is not sent again.
 *
 * The two sides are updated apart, so `PROTOCOL` is raised in the change that alters a request or an answer, or what one
 * means. The Host then sends no turn to a machine until its checkout is moved.
 */
import { quota } from '@system/api'
import { callMachine, sshMachineSchema, type SshMachine } from '@system/work/ssh'
import { z } from 'zod'
import { WebsiteError, noAnswer } from './errors.ts'
import type { Kept, Turn } from './row.ts'

const PROTOCOL = 1
/** The longest answer taken. The program sends of the stream only what a stored log keeps, so this stops a program that misbehaves, or an older one that sends a whole stream longer than this. */
export const ANSWER_BYTES = 64 * 1024 * 1024
/** How long the call before a turn may take. */
const HELLO_MS = 30_000
/** What an email question may take, in the Host too. */
export const ASK_TIMEOUT_MS = 20_000
/** What a turn that reached its time limit there may still take to delete its chat and answer. */
export const PARTING_MS = 15_000

const login = {
  row: z.string(),
  /** The Account's own fields of its row, such as a User-Agent. */
  account: z.record(z.string(), z.unknown()),
  credential: z.string(),
  /** After this long the program ends what was asked, also when nothing tells it that the connection is gone. */
  limitMs: z.number().int().positive(),
}
export const requestSchema = z.discriminatedUnion('request', [
  z.object({ request: z.literal('hello') }).strict(),
  z.object({ request: z.literal('turn'), ...login, mode: z.string(), text: z.string(), asksReport: z.boolean() }).strict(),
  z.object({ request: z.literal('email'), ...login }).strict(),
])

/** An error of the provider's code, with what the row reads of it. */
const fault = z
  .object({
    name: z.string(),
    message: z.string(),
    /** The code of its cause, such as `ECONNREFUSED`. */
    code: z.string().optional(),
    /** Set for a `WebsiteError` alone. */
    website: z
      .object({ unavailable: z.enum(['signed-out', 'quota', 'overloaded', 'too-long']).optional(), quota: quota.optional() })
      .strict()
      .optional(),
  })
  .strict()
const answers = {
  hello: z.object({ protocol: z.literal(PROTOCOL) }).strict(),
  turn: z
    .object({
      kept: z.object({ model: z.string(), conversation: z.string(), text: z.string(), raw: z.string(), secrets: z.array(z.string()) }).strict(),
      fault: fault.optional(),
    })
    .strict(),
  email: z.object({ email: z.string().optional(), fault: fault.optional() }).strict(),
}
export type Answer = { [Name in keyof typeof answers]: z.infer<(typeof answers)[Name]> }
export const hello: Answer['hello'] = { protocol: PROTOCOL }

export function faultOf(error: unknown): z.infer<typeof fault> {
  if (!(error instanceof Error)) return { name: 'Error', message: String(error) }
  const { name, message, cause } = error
  if (error instanceof WebsiteError) return { name, message, website: { unavailable: error.unavailable, quota: error.quota } }
  return { name, message, ...(cause && typeof cause === 'object' && 'code' in cause ? { code: String(cause.code) } : {}) }
}

function errorOf({ name, message, code, website }: z.infer<typeof fault>): Error {
  if (website) return new WebsiteError(message, website.unavailable, website.quota)
  // The limit there can come a moment before the Host's own.
  if (name === 'TimeoutError') return noAnswer('the website request timed out; the request was not repeated')
  const options = code === undefined ? {} : { cause: { code } }
  return name === 'TypeError' ? new TypeError(message, options) : Object.assign(new Error(message, options), { name })
}

export const machineField = { machine: sshMachineSchema.optional() }

/** What a row asks of a provider, asked of its code on `machine`. `fields` names the Account's fields that the code reads. */
export function onMachine(machine: SshMachine, row: string, fields: string[]) {
  const program = { label: 'website', program: 'packages/website/bin/website-machine.ts', version: PROTOCOL, answers, answerBytes: ANSWER_BYTES }
  /** A machine that does not do what it is asked is at fault itself, so another Account may take the step. */
  const failed =
    (what: string) =>
    (error: unknown): never => {
      throw noAnswer(`the machine ${machine.name}: ${error instanceof Error ? error.message : String(error)}; ${what}`)
    }
  const greet = (options: { signal: AbortSignal; attempt?: string }) =>
    callMachine(machine, program, { request: 'hello' }, { ...options, timeoutMs: HELLO_MS }).catch(failed('the turn was not sent'))
  const loginOf = ({ account, credential }: { account: unknown; credential: string }) => ({
    row,
    account: Object.fromEntries(fields.map((field) => [field, (account as Record<string, unknown>)[field]])),
    credential,
  })

  return {
    async turn({ attempt, mode, text, asksReport, signal, cancel, endsAt, ...account }: Turn<unknown>, kept: Kept): Promise<void> {
      await greet({ signal, attempt })
      const limitMs = Math.max(1, Math.ceil(endsAt - performance.now()))
      const request = { request: 'turn' as const, ...loginOf(account), limitMs, mode, text, asksReport }
      // The time limit is kept there, so the answer says how far the turn came. A machine that is silent then is not waited for much longer.
      const answer = await callMachine(machine, program, request, { signal: cancel, attempt, timeoutMs: limitMs + PARTING_MS }).catch(
        failed('the request was not repeated'),
      )
      Object.assign(kept, answer.kept)
      if (answer.fault) throw errorOf(answer.fault)
    },
    async email({ signal, ...account }: Pick<Turn<unknown>, 'credential' | 'account' | 'signal'>): Promise<string | undefined> {
      await greet({ signal })
      const request = { request: 'email' as const, ...loginOf(account), limitMs: ASK_TIMEOUT_MS }
      const answer = await callMachine(machine, program, request, { signal, timeoutMs: ASK_TIMEOUT_MS })
      if (answer.fault) throw errorOf(answer.fault)
      return answer.email
    },
  }
}
