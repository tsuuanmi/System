/**
 * The ChatGPT website turn: resolve the session, answer the proof-of-work the web
 * client computes, and read the streamed answer. Turnstile and `so` tokens are
 * never computed; a turn the website refuses for lack of them is reported as
 * signed-out, not worked around. The request flow follows chat2api (MIT), commit
 * a63a90cec90dea3fea3e272d22f8c5799de14e30, chatgpt/ChatService.py; see
 * ../../../LICENSE.chat2api.
 */
import { hasQuotation, isNoReport } from '../../answer.ts'
import { WebsiteError, noAnswer, refuse, saysTooLong, signedOut, statusFault, tooLong } from '../../errors.ts'
import type { Kept } from '../../row.ts'
import { transport } from '../../transport.ts'
import { ChatGPTStream, accountError, answerToken, emptyChatAnswer, isWhole, lastText, proofConfig, renderCitations, requirementsToken, uncutTexts } from './protocol.ts'

const ORIGIN = 'https://chatgpt.com'

function cookieValue(cookie: string, name: string): string | undefined {
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`))
  return match?.[1]
}

interface Login { http: typeof fetch; cookie: string; userAgent: string; signal: AbortSignal }
const loginHeaders = (o: Login, extra: Record<string, string>) => ({ Cookie: o.cookie, 'User-Agent': o.userAgent, ...extra })
async function guardChallenge(response: Response): Promise<void> {
  if ((response.status >= 300 && response.status < 400) || response.headers.get('cf-mitigated')) await refuse(response, signedOut())
}
/** Throws for an answer other than 200 to a call before the turn. */
async function guardCall(response: Response): Promise<void> {
  await guardChallenge(response)
  if (response.status !== 200) await refuse(response, statusFault(response.status))
}

/** The last moment that is written with a year of four digits, in milliseconds. */
const LAST_DATE = Date.UTC(9999, 11, 31, 23, 59, 59)
/** The `exp` of a token that is a JWT, in milliseconds; undefined for any other token, and for an `exp` that is no date. */
function expiryOf(token: string): number | undefined {
  try {
    const { exp } = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'))
    return typeof exp === 'number' && Math.abs(exp * 1000) <= LAST_DATE ? exp * 1000 : undefined
  } catch { return undefined }
}

/** The signed-in session: its access token, when that ends and the email it belongs to. */
export async function chatgptSession(o: Login): Promise<{ token: string; email?: string; endsAt?: string }> {
  const response = await o.http(`${ORIGIN}/api/auth/session`, {
    ...transport, headers: loginHeaders(o, { Accept: 'application/json' }), signal: o.signal, redirect: 'manual',
  })
  await guardCall(response)
  const text = await response.text()
  if (/text\/html/i.test(response.headers.get('content-type') ?? '') || text.trimStart().startsWith('<')) throw signedOut()
  let session: { accessToken?: string; user?: { email?: string } }
  try { session = JSON.parse(text) } catch { throw noAnswer('the website returned no readable session') }
  if (!session?.accessToken) throw signedOut()
  const expiry = expiryOf(session.accessToken)
  // The session call can still give a token past its end, which the website refuses.
  if (expiry !== undefined && expiry < Date.now()) throw signedOut()
  return { token: session.accessToken, ...(expiry === undefined ? {} : { endsAt: new Date(expiry).toISOString() }), ...(session.user?.email ? { email: session.user.email } : {}) }
}

export async function chatgptTurn(
  o: Login & { text: string; model: string; effort?: string; asksReport: boolean },
  kept: Kept,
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
    body: JSON.stringify({ p: await requirementsToken(config, o.signal) }), signal: o.signal, redirect: 'manual',
  })
  await guardCall(reqRes)
  let requirements: { token?: string; proofofwork?: { required?: boolean; seed?: string; difficulty?: string } }
  const answered = await reqRes.text()
  if (answered.trimStart().startsWith('<')) throw signedOut()
  try { requirements = JSON.parse(answered) } catch { throw noAnswer('the website returned no readable requirements') }
  if (!requirements.token) throw noAnswer('the website returned no requirements token')
  const pow = requirements.proofofwork
  if (pow?.required !== false && !(pow?.seed && /^[0-9a-f]+$/.test(pow.difficulty ?? '')))
    throw new WebsiteError('the website asked for a proof-of-work without a seed or a hex difficulty; the turn was not sent')
  const proof = pow?.required === false
    ? 'gAAAAAB' + Buffer.from('"no-pow"').toString('base64')
    : await answerToken(pow.seed!, pow.difficulty!, config, o.signal)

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
  await guardChallenge(turnRes)
  const contentType = turnRes.headers.get('content-type') ?? ''
  if (turnRes.status !== 200) {
    const body = await turnRes.text()
    kept.raw += body
    // A server fault is not read for an Account state: its body can name an account, a limit or a challenge by chance.
    const fault = statusFault(turnRes.status)
    const refused = accountError(body)
    if (fault.unavailable) throw refused?.blocked && fault.unavailable === 'signed-out' ? refused : fault
    if (turnRes.status === 413 || saysTooLong(body)) throw tooLong()
    if (refused) throw refused
    if (/turnstile|enforcement|unsupported_country|cf-|challenge/i.test(body)) throw signedOut()
    throw new WebsiteError(`the website refused the turn with HTTP ${turnRes.status}`)
  }
  if (!/event-stream/i.test(contentType)) {
    kept.raw += await turnRes.text()
    // A 200 that is not a stream is a challenge page or a sentinel refusal (Turnstile/`so`).
    throw signedOut()
  }

  const answer = emptyChatAnswer()
  const parser = new ChatGPTStream(answer)
  const decoder = new TextDecoder()
  let started = false
  const keep = () => Object.assign(kept, { model: answer.model, conversation: answer.conversationId, text: lastText(answer) })
  // A 200 has a body.
  for await (const chunk of turnRes.body!) {
    const text = decoder.decode(chunk, { stream: true })
    kept.raw += text
    if (!started && text.trim()) {
      started = true
      if (text.trimStart().startsWith('<')) throw signedOut()
    }
    parser.push(text)
    keep()
  }
  parser.end()
  keep()

  for (const error of answer.errors) {
    if (saysTooLong(error)) throw tooLong()
    const refused = accountError(error)
    if (refused) throw refused
  }
  if (answer.errors.length) throw noAnswer('the website reported an error on the turn')
  if (answer.unplaced) throw noAnswer('the answer stream sent a text without its place in the answer; the request was not repeated')
  if (!isWhole(answer, parser.done)) throw noAnswer('the answer stream ended before the turn completed; the request was not repeated')
  // Where a report is asked for, a closing message does not replace it. A marker counts as the address it becomes.
  const texts = uncutTexts(answer).map(text => renderCitations(text, answer.sources))
  const report = o.asksReport ? texts.findLast(hasQuotation) ?? texts.findLast(text => !isNoReport(text)) : undefined
  kept.text = report ?? texts.at(-1) ?? ''
}
