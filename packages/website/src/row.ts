/** What every website row shares: its config, and one text Worker per listed Account that answers a step with one website turn. */
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import type { Tier } from '@system/api'
import type { Worker, WorkerResult } from '@system/work'
import { settleAttempt } from '@system/work/processes'
import type { SshMachine } from '@system/work/ssh'
import { asksReport, isNoReport, oneLine } from './answer.ts'
import { websitePrompt } from './prompt.ts'
import { WebsiteError, noAnswer, signedOut } from './errors.ts'
import { ASK_TIMEOUT_MS, machineField, onMachine } from './remote.ts'
import { accountSecrets, cookieSecrets, redact as redactSecrets } from './secrets.ts'
import { z } from 'zod'

export interface Dependencies {
  credentials: { resolve(ref: CredentialRef): Promise<{ value: string } | undefined> }
  /** A transport seam for a localhost stand-in, never a Profile setting. */
  fetch?: typeof fetch
}

/** What a turn has left when it ends, however it ends: the Worker records it on every outcome. */
export interface Kept {
  model: string
  conversation: string
  text: string
  raw: string
  /** Values the turn learned that must never be recorded, such as an access token. */
  secrets: string[]
}

export interface Turn<Account> {
  /** The Attempt's ID, the mark of any process the turn starts. */
  attempt: string
  http: typeof fetch
  /** The Account's credential: a Cookie header. */
  credential: string
  account: Account
  mode: string
  text: string
  /** The step asks for a report, so a short text without a quotation or an address is none. */
  asksReport: boolean
  signal: AbortSignal
  /** The request's own signal: unlike `signal`, the time limit does not abort it. */
  cancel: AbortSignal
  /** When the time limit aborts `signal`, on the clock of `performance.now()`, which nobody sets. */
  endsAt: number
}

export interface RowSpec<Shape extends z.ZodRawShape> {
  name: string
  /** The website's name in a recorded summary, such as `Gemini conversation <id>`. */
  provider: string
  /** The Account field naming its credential. */
  credential: 'cookiesRef'
  mode: z.ZodType<string>
  defaultMode: string
  defaultCapabilities: string[]
  /** What the website reports back: a mode category or a model. */
  reports: 'mode' | 'model'
  /** Account fields beyond those every row has. */
  account?: Shape
  turn(turn: Turn<z.infer<z.ZodObject<Shape>>>, kept: Kept): Promise<void>
  /** `settle` of a row whose turn starts processes. A row without starts none, so its turns can run on another machine. */
  settle?: Worker['settle']
  /** Reads which email the credential is signed in as, without a turn; absent when the website does not say. */
  email?(login: Pick<Turn<z.infer<z.ZodObject<Shape>>>, 'http' | 'credential' | 'account' | 'signal'>): Promise<string | undefined>
}

/** The lines of a log before the raw stream. */
export const logHead = ({ reports }: Pick<RowSpec<{}>, 'reports'>, mode: string, { model, conversation }: Kept) =>
  `requested mode: ${mode}\nreported ${reports}: ${model || 'unknown'}\nconversation: ${conversation}\n`

/** What `fetch` refuses in the value of a header, with an error that may show the character. */
const NOT_IN_A_HEADER = /[^\t\x20-\x7e\x80-\xff]/
interface Account {
  ref: string
  email?: string
  capabilities: string[]
  standby?: string[]
  maxConcurrentAttempts?: number
  models: Partial<Record<Tier, string>>
  machine?: SshMachine
  [field: string]: unknown
}
interface Config {
  maxConcurrentAttempts: number
  accounts: Account[]
  timeoutMinutes: number
}

export function websiteRow<Shape extends z.ZodRawShape>(spec: RowSpec<Shape>) {
  const accountSchema = z
    .object({
      ref: z.string().regex(new RegExp(`^${spec.name}/[1-9][0-9]*$`), `an Account is named ${spec.name}/<number>`),
      [spec.credential]: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'a credential name is a shell identifier'),
      // The email the operator signs this Account in with, so a duplicate or a wrong sign-in can be told.
      email: z.email().optional(),
      capabilities: z.array(z.string().min(1)).min(1).default(spec.defaultCapabilities),
      standby: z.array(z.string().min(1)).min(1).optional(),
      maxConcurrentAttempts: z.number().int().min(1).optional(),
      models: z
        .object({ economy: spec.mode.optional(), standard: spec.mode.optional(), frontier: spec.mode.optional() })
        .strict()
        .default({ standard: spec.defaultMode }),
      ...(spec.settle ? {} : machineField),
      ...spec.account,
    })
    .strict()
  const schema = z
    .object({
      maxConcurrentAttempts: z.number().int().min(1).default(1),
      accounts: z.array(accountSchema).default([]),
      timeoutMinutes: z
        .number()
        .positive()
        .max(Math.floor((2 ** 31 - 1) / 60_000))
        .default(15),
    })
    .strict()

  const providerOf = (account: Account) => (account.machine ? onMachine(account.machine, spec.name, Object.keys(spec.account ?? {})) : spec)

  function workers(input: unknown, deps: Dependencies): Worker[] {
    const parsed = schema.safeParse(input ?? {})
    if (!parsed.success) throw new Error(`the config of the ${spec.name} row is not valid: ${z.prettifyError(parsed.error)}`)
    const config = parsed.data as Config
    const refs = config.accounts.map((a) => a.ref)
    const twice = refs.find((ref, i) => refs.indexOf(ref) !== i)
    if (twice !== undefined) throw new Error(`the config of the ${spec.name} row lists the Account ${twice} twice`)
    for (const { ref, capabilities, standby } of config.accounts) {
      const both = standby?.find((capability) => capabilities.includes(capability))
      if (both !== undefined) throw new Error(`the config of the ${spec.name} row: the Account ${ref} names ${both} in both capabilities and standby`)
    }
    return config.accounts.map((account) => {
      const limit = account.maxConcurrentAttempts ?? config.maxConcurrentAttempts
      const login = account[spec.credential] as string
      const models = account.models
      let running = 0
      const provider = providerOf(account)
      const read = async () => (await deps.credentials.resolve(credentialRef(login)))?.value?.trim()
      return {
        ref: account.ref,
        runtime: spec.name,
        login,
        concurrency: limit,
        capabilities: [...account.capabilities, ...Object.keys(models).map((tier) => `tier.${tier}`)],
        account: {
          ...(account.email === undefined ? {} : { email: account.email }),
          ...(spec.email === undefined ? {} : { ask: (signal: AbortSignal) => ask(account, provider.email!, deps.fetch ?? fetch, read, signal) }),
        },
        ...(account.standby === undefined ? {} : { standby: account.standby }),
        // The `ssh` of a turn on another machine carries the mark of the Attempt. The Account may have named that machine only then.
        settle: spec.settle ?? ((attempt) => settleAttempt(attempt)),
        secrets: () => accountSecrets(read),
        async run(request): Promise<WorkerResult> {
          if (request.produces !== 'text' || request.base !== undefined)
            return { status: 'failed', reason: 'a website Worker writes text only, without a repository base' }
          if (request.signal.aborted) return { status: 'cancelled', reason: 'cancelled before sending' }
          if (running >= limit) return { status: 'failed', reason: 'this website Account is already running an Attempt' }
          running++
          const started = performance.now()
          const limitMs = Math.ceil(config.timeoutMinutes * 60_000)
          const endsAt = performance.now() + limitMs
          const timeout = AbortSignal.timeout(limitMs)
          const signal = AbortSignal.any([request.signal, timeout])
          const mode = models[request.tier ?? 'standard'] ?? spec.defaultMode
          let text = websitePrompt(request)
          let credential = ''
          const kept: Kept = { model: '', conversation: '', text: '', raw: '', secrets: [] }
          const redact = (value: string) => redactSecrets(value, credential ? cookieSecrets(credential, ...kept.secrets) : kept.secrets)
          try {
            const value = await read()
            if (!value)
              return {
                status: 'failed',
                reason: 'the Account has no website Cookie credential; a person must sign in again',
                unavailable: 'signed-out',
              }
            if (NOT_IN_A_HEADER.test(value))
              return {
                status: 'failed',
                reason: "the Account's stored Cookie credential holds a character that no request can carry; a person must sign in again",
                unavailable: 'signed-out',
              }
            credential = value
            text = redact(text)
            const reporting = asksReport(request)
            await provider.turn(
              {
                attempt: request.attempt,
                http: deps.fetch ?? fetch,
                credential,
                account: account as never,
                mode,
                text,
                asksReport: reporting,
                signal,
                cancel: request.signal,
                endsAt,
              },
              kept,
            )
            if (!kept.text.trim()) throw noAnswer('the website completed the turn without text')
            if (reporting && isNoReport(kept.text)) throw noAnswer(`the website gave no report, only: "${oneLine(kept.text)}"; the request was not repeated`)
            return { ...record(), status: 'succeeded', text: redact(kept.text) }
          } catch (error) {
            if (request.signal.aborted) return { ...record(), status: 'cancelled', reason: 'cancelled; the website request was stopped' }
            // A timeout or a connection that failed is the service's, not the Task's: another Worker may take the step.
            if (timeout.aborted)
              return { ...record(), status: 'failed', reason: 'the website request timed out; the request was not repeated', unavailable: 'overloaded' }
            if (!(error instanceof WebsiteError))
              return {
                ...record(),
                status: 'failed',
                reason: redact(requestFailure(error)),
                ...(connectionFailed(error) ? { unavailable: 'overloaded' as const } : {}),
              }
            // Cut after the redaction: a cut before it could leave a part of a credential.
            return {
              ...record(),
              status: 'failed',
              reason: redact(error.message).slice(0, 1_000),
              ...(error.unavailable ? { unavailable: error.unavailable } : {}),
              ...(error.blocked ? { blocked: true } : {}),
            }
          } finally {
            running--
          }
          function record() {
            return {
              model: redact(kept.model || mode),
              usage: { durationMs: Math.round(performance.now() - started) },
              ...(kept.conversation ? { summary: redact(`${spec.provider} conversation ${kept.conversation}`) } : {}),
              log: redact(`${logHead(spec, mode, kept)}${kept.raw}`),
              prompt: text,
            }
          }
        },
      }
    })
  }

  async function ask(
    account: Account,
    email: NonNullable<RowSpec<Shape>['email']>,
    http: typeof fetch,
    read: () => Promise<string | undefined>,
    signal: AbortSignal,
  ): Promise<{ email?: string; signedOut?: boolean }> {
    try {
      const credential = await read()
      if (!credential) return { signedOut: true }
      const found = await emailOf(account, email, http, credential, signal)
      return found ? { email: found } : {}
    } catch (error) {
      return error instanceof WebsiteError && error.unavailable === 'signed-out' ? { signedOut: true } : {}
    }
  }

  /** The email that a website says a login is of; it throws as the provider does. */
  async function emailOf(account: Account, email: NonNullable<RowSpec<Shape>['email']>, http: typeof fetch, credential: string, signal: AbortSignal) {
    if (NOT_IN_A_HEADER.test(credential)) throw signedOut()
    return email({ http, credential, account: account as never, signal: AbortSignal.any([signal, AbortSignal.timeout(ASK_TIMEOUT_MS)]) })
  }

  /** The same for a login that is not stored, of an Account as the settings have it, asked where its turns run. */
  function askLogin(input: unknown, credential: string, signal: AbortSignal, http: typeof fetch = fetch): Promise<string | undefined> {
    const [account] = schema.parse({ accounts: [input] }).accounts as unknown as [Account]
    return emailOf(account, providerOf(account).email!, http, credential, signal)
  }

  /** The Workers a config gives, without registering them; it throws when the row refuses the config. */
  const rowWorkers = (ctx: Context, config: unknown) => workers(config, { credentials: ctx.credentials })

  return {
    /** What the program on another machine runs. */
    spec,
    schema,
    workers,
    rowWorkers,
    askLogin,
    apply(ctx: Context, config: unknown): void {
      for (const worker of rowWorkers(ctx, config)) ctx.effect(() => ctx.work.registerWorker(worker))
    },
  }
}

/**
 * Node's fetch reports a connection that failed (refused, reset, DNS, TLS) as a TypeError whose cause names it,
 * `fetch failed` before the response and `terminated` while its body is read.
 */
function connectionFailed(error: unknown): boolean {
  return error instanceof TypeError && /^(fetch failed|terminated)\b/.test(error.message)
}

function requestFailure(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined
  const code = cause && typeof cause === 'object' && 'code' in cause ? ` (${String(cause.code)})` : ''
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return `the website request failed: ${detail}${code}; the request was not repeated`
}
