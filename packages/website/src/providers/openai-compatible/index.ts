/**
 * The openai-compatible Profile row: one text Worker per listed Account of an endpoint that speaks the
 * streamed OpenAI chat protocol, such as a gateway (OmniRoute) or a Provider's own API. Each Account names
 * its endpoint, its key, its exact models and the provider that really answers it.
 */
import { z } from 'zod'
import { WebsiteError, serverFault } from '../../errors.ts'
import { websiteRow, type Kept } from '../../row.ts'

export const name = 'openai-compatible'
export const inject = ['work', 'credentials']

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])
const endpoint = z.url().refine(value => {
  const url = new URL(value)
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname))
}, 'an endpoint is https, or http on this machine only (127.0.0.1, localhost, [::1])')

const row = websiteRow({
  name, provider: 'Endpoint', credential: 'tokenRef', reports: 'model',
  // An exact model ID as the endpoint names it, such as `kimi-web/k28-instant`.
  mode: z.string().regex(/^\S+$/, 'a model is an exact model ID without spaces'), defaultMode: '', defaultCapabilities: ['brainstorm.idea'],
  account: {
    endpoint,
    // Who really answers: a gateway is not a provider. To count as one with a row of its own, use that row's name.
    provider: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'a provider is a lowercase name, such as kimi-website'),
    // A gateway's own connection to pin the turn to; sent as `x-omniroute-connection`.
    connection: z.string().min(1).optional(),
  },
  turn: chatTurn,
})
export type OpenaiCompatibleConfig = z.input<typeof row.schema>
export const openaiCompatibleWorkers = row.workers
export const apply = row.apply

/** A quota is proven only when the endpoint says so; any other 429 is a failure that leaves the Account usable. */
const quotaCode = /insufficient_quota|quota_exceeded|quota/i

async function chatTurn(o: { http: typeof fetch; credential: string; account: { endpoint: string; connection?: string }; mode: string; text: string; signal: AbortSignal }, kept: Kept): Promise<void> {
  if (!o.mode) throw new WebsiteError('the Account names no model for this tier')
  // Sent once: a cut stream or a server fault is reported, never repeated.
  const response = await o.http(`${o.account.endpoint.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST', signal: o.signal, redirect: 'manual',
    headers: {
      'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${o.credential}`,
      'x-omniroute-no-log': 'true', 'X-OmniRoute-No-Cache': 'true', 'x-omniroute-no-memory': 'true',
      ...(o.account.connection ? { 'x-omniroute-connection': o.account.connection } : {}),
    },
    body: JSON.stringify({ model: o.mode, stream: true, messages: [{ role: 'user', content: o.text }] }),
  })
  for (const [header, value] of response.headers) if (header.startsWith('x-omniroute-')) kept.raw += `${header}: ${value}\n`
  if (response.status !== 200) {
    const body = await response.text()
    kept.raw += body
    if (response.status === 401) throw new WebsiteError('the endpoint refused the key; a person must give a new one', 'signed-out')
    let error: any
    try { error = JSON.parse(body)?.error } catch {}
    if (response.status === 429 && quotaCode.test(`${error?.code ?? ''} ${error?.type ?? ''}`)) throw new WebsiteError('the endpoint reports the Account out of quota', 'quota')
    throw new WebsiteError(`the endpoint refused the turn with HTTP ${response.status}`, serverFault(response.status))
  }
  if (!response.body) throw new WebsiteError('the endpoint returned no answer stream')
  const decoder = new TextDecoder()
  let pending = ''
  let finished = false
  for await (const part of response.body) {
    const piece = decoder.decode(part, { stream: true })
    kept.raw += piece
    pending += piece
    const lines = pending.split('\n')
    pending = lines.pop()!
    for (const line of lines) {
      const data = line.match(/^data:\s?(.*)$/)?.[1]?.trim()
      if (!data) continue
      if (data === '[DONE]') { finished = true; continue }
      let event: any
      try { event = JSON.parse(data) } catch { continue }
      if (event?.error) throw new WebsiteError(`the endpoint reported an error in the stream: ${String(event.error.message ?? event.error.code ?? 'unknown')}`)
      if (typeof event?.model === 'string' && event.model) kept.model = event.model
      const choice = event?.choices?.[0]
      if (typeof choice?.delta?.content === 'string') kept.text += choice.delta.content
      if (choice?.finish_reason) finished = true
    }
  }
  if (!finished) throw new WebsiteError('the answer stream ended before the answer finished; the request was not repeated')
  if (!kept.text.trim()) throw new WebsiteError('the endpoint finished the turn without text')
}
