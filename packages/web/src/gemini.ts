/** The gemini-web Profile row: one text Worker per explicitly listed website Account. */
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import type { WorkerPort, WorkerResult } from '@system/work'
import { websitePrompt } from './prompt.ts'
import { emptyAnswer, MODES, type Mode } from './protocol.ts'
import { chatHttp, WebsiteError } from './http.ts'
import { z } from 'zod'

export const name = 'gemini-web'
export const inject = ['work', 'credentials']

const mode = z.enum(Object.keys(MODES) as Mode[])
const accountSchema = z.object({
  ref: z.string().regex(/^gemini-web\/[1-9][0-9]*$/, 'an Account is named gemini-web/<number>'),
  cookiesRef: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'a credential name is a shell identifier'),
  capabilities: z.array(z.string().min(1)).min(1).default(['brainstorm.idea', 'brainstorm.synthesis']),
  models: z.object({ economy: mode.optional(), standard: mode.optional(), frontier: mode.optional() }).strict().default({ standard: 'auto' }),
}).strict()
const configSchema = z.object({
  accounts: z.array(accountSchema).default([]),
  timeoutMinutes: z.number().positive().max(Math.floor((2 ** 31 - 1) / 60_000)).default(15),
}).strict()
export type GeminiConfig = z.input<typeof configSchema>

interface Dependencies {
  credentials: { resolve(ref: CredentialRef): Promise<{ value: string } | undefined> }
  /** A transport seam for a localhost stand-in, never a Profile setting. */
  fetch?: typeof fetch
}

export function geminiWorkers(input: unknown, deps: Dependencies): WorkerPort[] {
  const parsed = configSchema.safeParse(input ?? {})
  if (!parsed.success) throw new Error(`the config of the gemini-web row is not valid: ${z.prettifyError(parsed.error)}`)
  const config = parsed.data
  const refs = config.accounts.map(a => a.ref)
  const twice = refs.find((ref, i) => refs.indexOf(ref) !== i)
  if (twice !== undefined) throw new Error(`the config of the gemini-web row lists the Account ${twice} twice`)
  return config.accounts.map(account => {
    let running = false
    return {
      ref: account.ref,
      runtime: name,
      login: account.cookiesRef,
      capabilities: [...account.capabilities, ...Object.keys(account.models).map(tier => `tier.${tier}`)],
      settle: async () => true,
      async run(request): Promise<WorkerResult> {
        if (request.produces !== 'text' || request.base !== undefined)
          return { status: 'failed', reason: 'a website Worker writes text only, without a repository base' }
        if (request.signal.aborted) return { status: 'cancelled', reason: 'cancelled before sending' }
        if (running) return { status: 'failed', reason: 'this website Account is already running an Attempt' }
        running = true
        const timeout = AbortSignal.timeout(Math.ceil(config.timeoutMinutes * 60_000))
        const signal = AbortSignal.any([request.signal, timeout])
        let text = websitePrompt(request)
        let secrets: string[] = []
        const redact = (value: string) => secrets.reduce((clean, secret) => clean.split(secret).join('[redacted]'), value)
        const mode = account.models[request.tier ?? 'standard'] ?? 'auto'
        const http = deps.fetch ?? fetch
        const kept = { answer: emptyAnswer(), raw: '' }
        try {
          const cookie = (await deps.credentials.resolve(credentialRef(account.cookiesRef)))?.value?.trim()
          if (!cookie) return { status: 'failed', reason: 'the Account has no website Cookie credential; a person must sign in again', unavailable: 'signed-out' }
          secrets = [cookie, ...cookie.split(';').map(pair => pair.slice(pair.indexOf('=') + 1).trim()).filter(Boolean)].sort((a, b) => b.length - a.length)
          text = redact(text)
          await chatHttp({ http, cookie, text, mode, signal }, kept)
          if (mode !== 'auto' && kept.answer.model !== MODES[mode][0])
            throw new WebsiteError(`requested mode ${mode} (${MODES[mode][0]}) but the website reported ${kept.answer.model || 'unknown'}; the request was not repeated`)
          return { ...record(), status: 'succeeded', text: redact(kept.answer.text) }
        } catch (error) {
          if (request.signal.aborted) return { ...record(), status: 'cancelled', reason: 'cancelled; the website request was stopped' }
          if (timeout.aborted) return { ...record(), status: 'failed', reason: 'the website request timed out; the request was not repeated' }
          return { ...record(), status: 'failed', reason: redact(error instanceof WebsiteError ? error.message : requestFailure(error)),
            ...(error instanceof WebsiteError && error.unavailable ? { unavailable: error.unavailable } : {}) }
        } finally {
          running = false
        }
        function record() {
          const answer = kept.answer
          return { model: redact(answer.model || mode),
            ...(answer.conversationId ? { summary: redact(`Gemini conversation ${answer.conversationId}`) } : {}),
            log: redact(`requested mode: ${mode}\nreported mode: ${answer.model || 'unknown'}\nconversation: ${answer.conversationId}\n${kept.raw}`),
            prompt: text }
        }
      },
    }
  })
}

export function apply(ctx: Context, config: unknown): void {
  for (const worker of geminiWorkers(config, { credentials: ctx.credentials })) ctx.effect(() => ctx.work.registerWorker(worker))
}

function requestFailure(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined
  const code = cause && typeof cause === 'object' && 'code' in cause ? ` (${String(cause.code)})` : ''
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return `the website request failed: ${detail}${code}; the request was not repeated`
}
