/** The chatgpt-website Profile row: one text Worker per explicitly listed website Account. */
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import type { WorkerPort, WorkerResult } from '@system/work'
import { websitePrompt } from './prompt.ts'
import { WebsiteError } from './http.ts'
import { chatgptTurn } from './chatgpt-http.ts'
import { emptyChatAnswer } from './chatgpt-protocol.ts'
import { accountSecrets, cookieSecrets, redact as redactSecrets } from './secrets.ts'
import { z } from 'zod'

export const name = 'chatgpt-website'
export const inject = ['work', 'credentials']

// `auto`, or a Chat model's slug with the website's thinking effort after a colon (High is `gpt-6-thinking:extended`).
// A Work-mode model (`-wm`) spends the Account's Codex quota, so it is refused.
const EFFORTS = ['min', 'standard', 'extended', 'xhigh', 'max', 'ultra']
// The website's picker never pairs an effort with `auto`, so `auto:<effort>` is refused too.
const mode = z.string().regex(new RegExp(`^(auto|(?!auto(:|$))[a-z0-9][a-z0-9.-]*(?<!-wm)(:(${EFFORTS.join('|')}))?)$`),
  `a mode is auto, or a Chat model slug, not a Work one (-wm), with an optional :effort (${EFFORTS.join(', ')})`)
const accountSchema = z.object({
  ref: z.string().regex(/^chatgpt-website\/[1-9][0-9]*$/, 'an Account is named chatgpt-website/<number>'),
  cookiesRef: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'a credential name is a shell identifier'),
  userAgent: z.string().min(1, 'an Account needs the browser User-Agent its cf_clearance is bound to'),
  capabilities: z.array(z.string().min(1)).min(1).default(['brainstorm.idea']),
  maxConcurrentAttempts: z.number().int().min(1).optional(),
  models: z.object({ economy: mode.optional(), standard: mode.optional(), frontier: mode.optional() }).strict().default({ standard: 'auto' }),
}).strict()
const configSchema = z.object({
  maxConcurrentAttempts: z.number().int().min(1).default(1),
  accounts: z.array(accountSchema).default([]),
  timeoutMinutes: z.number().positive().max(Math.floor((2 ** 31 - 1) / 60_000)).default(15),
}).strict()
export type ChatgptConfig = z.input<typeof configSchema>

interface Dependencies {
  credentials: { resolve(ref: CredentialRef): Promise<{ value: string } | undefined> }
  /** A transport seam for a localhost stand-in, never a Profile setting. */
  fetch?: typeof fetch
}

export function chatgptWorkers(input: unknown, deps: Dependencies): WorkerPort[] {
  const parsed = configSchema.safeParse(input ?? {})
  if (!parsed.success) throw new Error(`the config of the chatgpt-website row is not valid: ${z.prettifyError(parsed.error)}`)
  const config = parsed.data
  const refs = config.accounts.map(a => a.ref)
  const twice = refs.find((ref, i) => refs.indexOf(ref) !== i)
  if (twice !== undefined) throw new Error(`the config of the chatgpt-website row lists the Account ${twice} twice`)
  return config.accounts.map(account => {
    const limit = account.maxConcurrentAttempts ?? config.maxConcurrentAttempts
    let running = 0
    const cookie = async () => (await deps.credentials.resolve(credentialRef(account.cookiesRef)))?.value?.trim()
    return {
      ref: account.ref,
      runtime: name,
      login: account.cookiesRef,
      concurrency: limit,
      capabilities: [...account.capabilities, ...Object.keys(account.models).map(tier => `tier.${tier}`)],
      settle: async () => true,
      secrets: () => accountSecrets(cookie),
      async run(request): Promise<WorkerResult> {
        if (request.produces !== 'text' || request.base !== undefined)
          return { status: 'failed', reason: 'a website Worker writes text only, without a repository base' }
        if (request.signal.aborted) return { status: 'cancelled', reason: 'cancelled before sending' }
        if (running >= limit) return { status: 'failed', reason: 'this website Account is already running an Attempt' }
        running++
        const started = performance.now()
        const timeout = AbortSignal.timeout(Math.ceil(config.timeoutMinutes * 60_000))
        const signal = AbortSignal.any([request.signal, timeout])
        let text = websitePrompt(request)
        let cookieValue = ''
        const requested = account.models[request.tier ?? 'standard'] ?? 'auto'
        const http = deps.fetch ?? fetch
        // The turn adds the secrets it learns, such as the access token, to `kept.secrets`.
        const kept = { answer: emptyChatAnswer(), raw: '', secrets: [] as string[] }
        const redact = (value: string) => redactSecrets(value, cookieValue ? cookieSecrets(cookieValue, ...kept.secrets) : kept.secrets)
        try {
          const value = await cookie()
          if (!value) return { status: 'failed', reason: 'the Account has no website Cookie credential; a person must sign in again', unavailable: 'signed-out' }
          cookieValue = value
          text = redact(text)
          const [model, effort] = requested.split(':')
          await chatgptTurn({ http, cookie: value, userAgent: account.userAgent, text, model: model!, ...(effort ? { effort } : {}), signal }, kept)
          return { ...record(), status: 'succeeded', text: redact(kept.answer.text) }
        } catch (error) {
          if (request.signal.aborted) return { ...record(), status: 'cancelled', reason: 'cancelled; the website request was stopped' }
          if (timeout.aborted) return { ...record(), status: 'failed', reason: 'the website request timed out; the request was not repeated' }
          return { ...record(), status: 'failed', reason: redact(error instanceof WebsiteError ? error.message : requestFailure(error)),
            ...(error instanceof WebsiteError && error.unavailable ? { unavailable: error.unavailable } : {}) }
        } finally {
          running--
        }
        function record() {
          const answer = kept.answer
          return { model: redact(answer.model || requested),
            usage: { durationMs: Math.round(performance.now() - started) },
            ...(answer.conversationId ? { summary: redact(`ChatGPT conversation ${answer.conversationId}`) } : {}),
            log: redact(`requested mode: ${requested}\nreported model: ${answer.model || 'unknown'}\nconversation: ${answer.conversationId}\n${kept.raw}`),
            prompt: text }
        }
      },
    }
  })
}

export function apply(ctx: Context, config: unknown): void {
  for (const worker of chatgptWorkers(config, { credentials: ctx.credentials })) ctx.effect(() => ctx.work.registerWorker(worker))
}

function requestFailure(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined
  const code = cause && typeof cause === 'object' && 'code' in cause ? ` (${String(cause.code)})` : ''
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return `the website request failed: ${detail}${code}; the request was not repeated`
}
