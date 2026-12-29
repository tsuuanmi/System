/** The deepseek-website Profile row: one text Worker per explicitly listed website Account. */
import { z } from 'zod'
import { WebsiteError, guardAccount, noAnswer, saysTooLong, serverFault, signedOut } from '../../errors.ts'
import { websiteRow, type Kept } from '../../row.ts'
import { transport } from '../../transport.ts'
import { DeepSeekStream, powHeader, solveChallenge, type Challenge } from './protocol.ts'

export const name = 'deepseek-website'
export const inject = ['work', 'credentials']

const ORIGIN = 'https://chat.deepseek.com'
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'

// The website's two switches: DeepThink and Search. With both on, it reports the turn as DEEP_SEARCH.
const MODES = { chat: [false, false], think: [true, false], search: [false, true], 'think-search': [true, true] } as const
const mode = z.enum(Object.keys(MODES) as [keyof typeof MODES], { error: `a mode is one of ${Object.keys(MODES).join(', ')}` })

const row = websiteRow({
  name,
  provider: 'DeepSeek',
  credential: 'tokenRef',
  reports: 'model',
  mode,
  defaultMode: 'chat',
  defaultCapabilities: ['brainstorm.idea'],
  turn: deepseekTurn,
  email: deepseekEmail,
})
export type DeepseekConfig = z.input<typeof row.schema>
export const deepseekWorkers = row.workers
export const rowWorkers = row.rowWorkers
export const spec = row.spec
export const apply = row.apply

interface Login {
  http: typeof fetch
  credential: string
  signal: AbortSignal
}
const loginHeaders = (credential: string, extra: Record<string, string> = {}) => ({
  Authorization: `Bearer ${credential}`,
  'User-Agent': USER_AGENT,
  Origin: ORIGIN,
  Referer: `${ORIGIN}/`,
  'Content-Type': 'application/json',
  'x-client-platform': 'web',
  'x-client-locale': 'en_US',
  ...extra,
})
// 40002 "Missing Token", 40003 an invalid one.
const refusedToken = (body: any) => body?.code === 40002 || body?.code === 40003

/** The email the token belongs to, which the website masks (`ab****yz@…`); none for an Account made with a phone number. */
async function deepseekEmail(o: Login): Promise<string | undefined> {
  const response = await o.http(`${ORIGIN}/api/v0/users/current`, { ...transport, headers: loginHeaders(o.credential), signal: o.signal, redirect: 'manual' })
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel()
    throw signedOut()
  }
  const body: any = await response.json()
  if (refusedToken(body)) throw signedOut()
  return body?.data?.biz_data?.email || undefined
}

async function deepseekTurn(o: { http: typeof fetch; credential: string; mode: string; text: string; signal: AbortSignal }, kept: Kept): Promise<void> {
  const call = async (path: string, body: unknown, signal: AbortSignal, extra?: Record<string, string>) => {
    const response = await o.http(`${ORIGIN}${path}`, {
      ...transport,
      method: 'POST',
      headers: loginHeaders(o.credential, extra),
      body: JSON.stringify(body),
      signal,
      redirect: 'manual',
    })
    if (response.headers.get('x-amzn-waf-action')) {
      await response.body?.cancel()
      throw new WebsiteError('the website answered with a WAF challenge; the turn was not sent')
    }
    await guardAccount(response)
    return response
  }
  const data = async (response: Response) => {
    const raw = await response.text()
    kept.raw += `${raw}\n`
    let body: any
    try {
      body = JSON.parse(raw)
    } catch {
      const reason = `the website returned HTTP ${response.status} without JSON`
      if (response.status !== 200) throw new WebsiteError(reason, serverFault(response.status))
      throw raw.trimStart().startsWith('<') ? signedOut() : noAnswer(reason)
    }
    if (refusedToken(body)) throw signedOut()
    if (response.status !== 200 || body?.code !== 0 || body?.data?.biz_code !== 0) throw refusal(response.status, body)
    return body.data.biz_data
  }

  const session = (await data(await call('/api/v0/chat_session/create', { character_id: null }, o.signal)))?.chat_session?.id
  if (typeof session !== 'string' || !session) throw noAnswer('the website created no chat session')
  kept.conversation = session
  try {
    const challenge = (await data(await call('/api/v0/chat/create_pow_challenge', { target_path: '/api/v0/chat/completion' }, o.signal)))?.challenge as
      | Challenge
      | undefined
    const answer = challenge && (await solveChallenge(challenge, o.signal))
    if (answer === undefined) throw new WebsiteError('the website asked for a proof-of-work this Worker does not answer; the turn was not sent')
    const [thinking, search] = MODES[o.mode as keyof typeof MODES]
    // Sent once: a cut stream or a server fault is reported, never repeated.
    const response = await call(
      '/api/v0/chat/completion',
      {
        chat_session_id: session,
        parent_message_id: null,
        prompt: o.text,
        ref_file_ids: [],
        thinking_enabled: thinking,
        search_enabled: search,
      },
      o.signal,
      { 'x-ds-pow-response': powHeader(challenge!, answer) },
    )
    if (!/event-stream/i.test(response.headers.get('content-type') ?? '')) {
      await data(response)
      throw noAnswer('the website returned no answer stream')
    }
    if (!response.body) throw noAnswer('the website returned no answer stream')
    const stream = new DeepSeekStream()
    const decoder = new TextDecoder()
    const fold = (text: string) => {
      kept.raw += text
      stream.push(text)
      kept.model = stream.modelType
      kept.text = stream.answer
    }
    for await (const chunk of response.body) fold(decoder.decode(chunk, { stream: true }))
    fold(decoder.decode())
    stream.end()
    kept.text = stream.answer
    if (stream.refused) throw streamRefusal(stream.refused)
    if (!stream.finished) throw noAnswer(`the answer stream ended with status ${stream.response.status ?? 'none'}; the request was not repeated`)
  } finally {
    // The website keeps every chat; the Worker removes the one it made, and only that one, whatever the outcome.
    const deleted = await call('/api/v0/chat_session/delete', { chat_session_id: session }, AbortSignal.timeout(10_000)).then(
      async (response) => {
        await response.body?.cancel()
        return String(response.status)
      },
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    )
    kept.raw += `\nchat session deleted: ${deleted}\n`
  }
}

function refusal(status: number, body: any): WebsiteError {
  const message = [body?.msg, body?.data?.biz_msg].find((value) => typeof value === 'string' && value) as string | undefined
  const reason = `the website refused the request (HTTP ${status}${message ? `: ${message}` : ''})`
  if (saysTooLong(message ?? '')) return new WebsiteError(reason, 'too-long')
  if (serverFault(status)) return noAnswer(reason)
  // The website's codes follow HTTP, also under HTTP 200: 4xxxx names the request as wrong, such as 40301 a proof-of-work.
  const wrongRequest = (status >= 400 && status < 500) || (body?.code >= 40_000 && body.code < 50_000)
  return wrongRequest ? new WebsiteError(reason) : noAnswer(reason)
}

/**
 * A refusal inside the stream. `rate_limit_reached` is both a used-up limit, which names when it resets, and a turn
 * sent too soon after others, which names nothing: the Account then only rests.
 */
function streamRefusal({ reason: code, message }: { reason: string; message: string }): WebsiteError {
  const reason = `the website refused the turn: ${message}`
  if (saysTooLong(`${code} ${message}`)) return new WebsiteError(reason, 'too-long')
  if (!/usage limit reached/i.test(message)) return noAnswer(reason)
  const now = Date.now()
  const resetsAt = resetTime(message)
  const readable = resetsAt !== undefined && resetsAt > now && resetsAt - now <= LONGEST_LIMIT_MS
  return new WebsiteError(
    reason,
    'quota',
    readable ? { observedAt: new Date(now).toISOString(), windows: { limit: { percentUsed: 100, resetsAt: new Date(resetsAt).toISOString() } } } : undefined,
  )
}

const LONGEST_LIMIT_MS = 31 * 24 * 60 * 60_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * The time in "Your limit will reset on Dec 24, 2026 at 01:00.". The website names no zone; the Attempts of
 * 2026-12-22 showed it is UTC+8. A time written any other way, a named zone included, is not read.
 */
function resetTime(message: string): number | undefined {
  const found = /reset on ([A-Z][a-z]{2}) (\d{1,2}), (\d{4}) at (\d{2}):(\d{2})(?=\.(\s|$)|$)/.exec(message)
  if (!found) return undefined
  const [month, day, year, hour, minute] = [MONTHS.indexOf(found[1]!), Number(found[2]), Number(found[3]), Number(found[4]), Number(found[5])]
  const written = new Date(Date.UTC(year, month, day, hour, minute))
  // `Date.UTC` rolls a day or an hour that does not exist over into the next one.
  if (month < 0 || written.getUTCDate() !== day || written.getUTCHours() !== hour) return undefined
  return written.getTime() - 8 * 60 * 60_000
}
