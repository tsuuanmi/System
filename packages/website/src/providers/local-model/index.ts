/**
 * The local-model Profile row: one text Worker per listed Account of a server that the operator runs on their own machine
 * and that speaks the streamed OpenAI chat protocol, such as `llama-server` of llama.cpp. The server is the operator's: the
 * row sends it a turn and never starts, stops or configures it.
 */
import { z } from 'zod'
import { WebsiteError, guardAccount, noAnswer, refuse, statusFault, tooLong } from '../../errors.ts'
import { websiteRow, type Kept } from '../../row.ts'
import { transport } from '../../transport.ts'

export const name = 'local-model'
export const inject = ['work', 'credentials']

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])
/** `fetch` refuses a URL with a login, and a query or a fragment has no place before `/chat/completions`. */
function onLoopback(value: string): boolean {
  if (!URL.canParse(value)) return false
  const { protocol, hostname, username, password, search, hash } = new URL(value)
  return protocol === 'http:' && LOOPBACK.has(hostname) && !(username || password || search || hash)
}
/** A name as the server gives it, which can be a file name with spaces. */
const model = z.string().regex(/\S/, 'a model is the exact name the server gives it')

const row = websiteRow({
  name, provider: 'Local model', credential: 'tokenRef', reports: 'model',
  mode: model, defaultMode: '', defaultCapabilities: ['findings.sort'],
  account: {
    endpoint: z.string().refine(onLoopback, 'an endpoint is http on 127.0.0.1, localhost or [::1], such as http://127.0.0.1:8080/v1'),
    // In place of the field every row has, whose default names a mode: no model is a default here, and a step without a tier takes `standard`.
    models: z.object({ economy: model.optional(), standard: model, frontier: model.optional() }).strict(),
  },
  turn: chatTurn,
})
export type LocalModelConfig = z.input<typeof row.schema>
export const localModelWorkers = row.workers
export const rowWorkers = row.rowWorkers
export const spec = row.spec
export const apply = row.apply

/** What llama-server calls a text that does not fit its context. */
const saysTooLong = (error: { type?: unknown } | undefined): boolean => error?.type === 'exceed_context_size_error'

async function chatTurn(o: { http: typeof fetch; credential: string; account: { endpoint: string }; mode: string; text: string; signal: AbortSignal }, kept: Kept): Promise<void> {
  const url = new URL(o.account.endpoint)
  url.pathname = `${url.pathname.replace(/\/$/, '')}/chat/completions`
  // Sent once: a cut stream or a server fault is reported, never repeated.
  const response = await o.http(url, {
    ...transport, method: 'POST', signal: o.signal, redirect: 'manual',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${o.credential}` },
    body: JSON.stringify({ model: o.mode, stream: true, messages: [{ role: 'user', content: o.text }] }),
  })
  const { status } = response
  // The server has no sign-in and no quota, which these two say of a website.
  if (status >= 300 && status < 400) await refuse(response, new WebsiteError(`the server answered with a redirect (HTTP ${status}), which is not followed: look at the Account's \`endpoint\``))
  if (status === 429) await refuse(response, noAnswer('the server is busy (HTTP 429); the request was not repeated'))
  await guardAccount(response)
  if (status !== 200) {
    const body = await response.text()
    kept.raw += body
    let error: { type?: unknown } | undefined
    try { error = JSON.parse(body)?.error } catch {}
    if (saysTooLong(error)) throw tooLong()
    if (status === 404) throw new WebsiteError("the server does not know the address or the model (HTTP 404): look at the Account's `endpoint` and `models`")
    throw statusFault(status)
  }
  const decoder = new TextDecoder()
  let pending = ''
  let finish = ''
  // A 200 has a body.
  for await (const chunk of response.body!) {
    const piece = decoder.decode(chunk, { stream: true })
    kept.raw += piece
    pending += piece
    // A line can come in very many chunks: it is looked at once, when it has ended.
    if (!piece.includes('\n')) continue
    const lines = pending.split('\n')
    pending = lines.pop()!
    for (const line of lines) finish = read(line, kept) || finish
  }
  if (!finish) throw noAnswer('the answer stream ended before the answer was finished; the request was not repeated')
  // `length`: the answer was cut at the limit of the server.
  if (finish !== 'stop') throw noAnswer(`the server ended the answer with finish_reason ${finish}; the request was not repeated`)
}

/** Adds what a line of the stream brings to `kept`, and gives the `finish_reason` it names. */
function read(line: string, kept: Kept): string | undefined {
  if (!line.startsWith('data:')) return
  const data = line.slice('data:'.length).trim()
  if (data === '[DONE]') return
  let event: any
  try { event = JSON.parse(data) } catch { throw noAnswer('the answer stream holds an event that is no JSON; the request was not repeated') }
  if (event?.error) throw saysTooLong(event.error) ? tooLong() : noAnswer(`the server reported an error on the turn: ${event.error.type ?? 'unknown'}`)
  if (typeof event?.model === 'string') kept.model = event.model
  const choice = event?.choices?.[0]
  // Thinking comes in `delta.reasoning_content` and is no part of the answer.
  if (typeof choice?.delta?.content === 'string') kept.text += choice.delta.content
  return choice?.finish_reason
}
