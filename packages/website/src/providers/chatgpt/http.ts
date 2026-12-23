/**
 * The ChatGPT website turn: resolve the session, answer the proof-of-work the web
 * client computes, and read the streamed answer. Turnstile and `so` tokens are
 * never computed; a turn the website refuses for lack of them is reported as
 * signed-out, not worked around. The request flow follows chat2api (MIT), commit
 * a63a90cec90dea3fea3e272d22f8c5799de14e30, chatgpt/ChatService.py; see
 * ../../../LICENSE.chat2api.
 */
import { Agent } from 'undici'
import { WebsiteError, noAnswer, saysTooLong, serverFault, tooLong } from '../../errors.ts'
import {
  ChatGPTStream, type ChatAnswer, proofConfig, requirementsToken, answerToken, ProofError, renderCitations, isComplete,
  unavailableForChatStatus, unavailableForChatError,
} from './protocol.ts'

const ORIGIN = 'https://chatgpt.com'
// Cloudflare can send response headers larger than Node fetch's default limit.
const transport = { dispatcher: new Agent({ maxHeaderSize: 128 * 1024 }) }

const challenge = () => new WebsiteError('the website requires a person to sign in again', 'signed-out')

function cookieValue(cookie: string, name: string): string | undefined {
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`))
  return match?.[1]
}

function statusError(status: number): WebsiteError {
  const unavailable = unavailableForChatStatus(status)
  return new WebsiteError(
    unavailable === 'signed-out' ? 'the Account is signed out; a person must sign in again'
      : unavailable === 'quota' ? 'the Account has reached a website usage limit'
      : `the website returned HTTP ${status}`,
    unavailable ?? serverFault(status),
  )
}

export interface Transcript { answer: ChatAnswer; raw: string; secrets: string[] }

interface Login { http: typeof fetch; cookie: string; userAgent: string; signal: AbortSignal }
const loginHeaders = (o: Login, extra: Record<string, string>) => ({ Cookie: o.cookie, 'User-Agent': o.userAgent, ...extra })
function guardChallenge(response: Response): void {
  if (response.status >= 300 && response.status < 400) throw challenge()
  if (response.headers.get('cf-mitigated')) throw challenge()
}

/** The signed-in session: its access token, and the email it belongs to. */
export async function chatgptSession(o: Login): Promise<{ token: string; email?: string }> {
  const response = await o.http(`${ORIGIN}/api/auth/session`, {
    ...transport, headers: loginHeaders(o, { Accept: 'application/json' }), signal: o.signal, redirect: 'manual',
  })
  guardChallenge(response)
  if (response.status !== 200) { await response.body?.cancel(); throw statusError(response.status) }
  const text = await response.text()
  if (/text\/html/i.test(response.headers.get('content-type') ?? '') || text.trimStart().startsWith('<')) throw challenge()
  let session: { accessToken?: string; user?: { email?: string } }
  try { session = JSON.parse(text) } catch { throw noAnswer('the website returned no readable session') }
  if (!session?.accessToken) throw challenge()
  return { token: session.accessToken, ...(session.user?.email ? { email: session.user.email } : {}) }
}

export async function chatgptTurn(
  o: Login & { text: string; model: string; effort?: string },
  kept: Transcript,
): Promise<void> {
  const headers = (extra: Record<string, string>) => loginHeaders(o, extra)

  // 1. The signed-in session gives an access token.
  const { token } = await chatgptSession(o)
  kept.secrets.push(token)
  const device = cookieValue(o.cookie, 'oai-did')
  const config = proofConfig(o.userAgent)

  // 2. The sentinel requirements, with the proof-of-work the web client sends.
  const reqRes = await o.http(`${ORIGIN}/backend-api/sentinel/chat-requirements`, {
    ...transport, method: 'POST',
    headers: headers({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'oai-language': 'en-US', ...(device ? { 'oai-device-id': device } : {}) }),
    body: JSON.stringify({ p: requirementsToken(config) }), signal: o.signal, redirect: 'manual',
  })
  guardChallenge(reqRes)
  if (reqRes.status !== 200) { await reqRes.body?.cancel(); throw statusError(reqRes.status) }
  let requirements: { token?: string; proofofwork?: { required?: boolean; seed?: string; difficulty?: string } }
  const answered = await reqRes.text()
  if (answered.trimStart().startsWith('<')) throw challenge()
  try { requirements = JSON.parse(answered) } catch { throw noAnswer('the website returned no readable requirements') }
  if (!requirements.token) throw noAnswer('the website returned no requirements token')
  const pow = requirements.proofofwork
  if (pow?.required !== false && !(pow?.seed && /^[0-9a-f]+$/.test(pow.difficulty ?? '')))
    throw new WebsiteError('the website asked for a proof-of-work without a seed or a hex difficulty; the turn was not sent')
  const proof = pow?.required === false
    ? 'gAAAAAB' + Buffer.from('"no-pow"').toString('base64')
    : answerToken(pow.seed!, pow.difficulty!, config)

  // 3. The turn. Turnstile and `so` are not answered; a refusal is reported.
  const turnRes = await o.http(`${ORIGIN}/backend-api/f/conversation`, {
    ...transport, method: 'POST',
    headers: headers({
      Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream',
      Origin: ORIGIN, Referer: `${ORIGIN}/`, 'oai-language': 'en-US', ...(device ? { 'oai-device-id': device } : {}),
      'openai-sentinel-chat-requirements-token': requirements.token, 'openai-sentinel-proof-token': proof,
    }),
    body: JSON.stringify({
      action: 'next', model: o.model, ...(o.effort ? { thinking_effort: o.effort } : {}), parent_message_id: 'client-created-root',
      // A Chat turn. A Work turn (a `-wm` model, an execution target) would spend the Account's Codex quota.
      conversation_mode: { kind: 'primary_assistant' },
      // A temporary chat: kept out of the Account history and, as seen on 2026-12-20, not readable by its ID afterwards.
      history_and_training_disabled: true,
      websocket_request_id: crypto.randomUUID(),
      messages: [{ id: crypto.randomUUID(), author: { role: 'user' }, create_time: Date.now() / 1000, content: { content_type: 'text', parts: [o.text] }, metadata: {} }],
    }), signal: o.signal, redirect: 'manual',
  })
  guardChallenge(turnRes)
  const contentType = turnRes.headers.get('content-type') ?? ''
  if (turnRes.status !== 200) {
    const body = await turnRes.text()
    kept.raw += body
    // A server fault is not read for an Account state: its body can name an account, a limit or a challenge by chance.
    if (serverFault(turnRes.status)) throw statusError(turnRes.status)
    const refused = unavailableForChatStatus(turnRes.status)
    if (!refused && (turnRes.status === 413 || saysTooLong(body))) throw tooLong()
    const unavailable = refused ?? unavailableForChatError(body)
    if (unavailable) throw new WebsiteError(unavailable === 'quota' ? 'the Account has reached a website usage limit' : 'the Account is signed out; a person must sign in again', unavailable)
    if (/turnstile|enforcement|unsupported_country|cf-|challenge/i.test(body)) throw challenge()
    throw new WebsiteError(`the website refused the turn with HTTP ${turnRes.status}`)
  }
  if (!/event-stream/i.test(contentType)) {
    const body = await turnRes.text()
    kept.raw += body
    // A 200 that is not a stream is a challenge page or a sentinel refusal (Turnstile/`so`).
    throw challenge()
  }
  if (!turnRes.body) throw noAnswer('the website returned no answer stream')

  const parser = new ChatGPTStream()
  const decoder = new TextDecoder()
  let started = false
  for await (const chunk of turnRes.body) {
    const text = decoder.decode(chunk, { stream: true })
    kept.raw += text
    if (!started && text.trim()) {
      started = true
      if (text.trimStart().startsWith('<')) throw challenge()
    }
    parser.push(text)
    parser.fold(kept.answer)
  }
  parser.end(kept.answer)

  for (const error of kept.answer.errors) {
    if (saysTooLong(error)) throw tooLong()
    const unavailable = unavailableForChatError(error)
    if (unavailable) throw new WebsiteError(unavailable === 'quota' ? 'the Account has reached a website usage limit' : 'the Account is signed out; a person must sign in again', unavailable)
  }
  if (kept.answer.errors.length) throw noAnswer('the website reported an error on the turn')
  if (!isComplete(kept.answer) && !parser.done) throw noAnswer('the answer stream ended before the turn completed; the request was not repeated')
  kept.answer.text = renderCitations(kept.answer.text, kept.answer.sources)
}

export { ProofError }
