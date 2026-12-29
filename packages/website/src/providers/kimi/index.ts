/** The kimi-website Profile row: one text Worker per explicitly listed website Account. */
import { z } from 'zod'
import { WebsiteError, guardAccount, noAnswer, outOfQuota, saysTooLong, serverFault, signedOut, tooLong } from '../../errors.ts'
import { websiteRow, type Kept } from '../../row.ts'
import { transport } from '../../transport.ts'
import { KimiStream, answerText, emptyKimiAnswer, envelope, unavailableFor } from './protocol.ts'

export const name = 'kimi-website'
export const inject = ['work', 'credentials']

const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'

// A Chat model's ID with an optional reasoning effort. An agent model (`…-agent…`) spends the Account's
// monthly credits, so it is refused.
const EFFORTS = ['none', 'low', 'high', 'max']
const mode = z
  .string()
  .regex(
    new RegExp(`^(?![a-z0-9.-]*agent)[a-z0-9][a-z0-9.-]*(:(${EFFORTS.join('|')}))?$`),
    `a mode is a Chat model ID, not an agent one, with an optional :effort (${EFFORTS.join(', ')})`,
  )

const row = websiteRow({
  name,
  provider: 'Kimi',
  credential: 'tokenRef',
  reports: 'model',
  mode,
  defaultMode: 'k28-instant',
  defaultCapabilities: ['brainstorm.idea'],
  turn: kimiTurn,
})
export type KimiConfig = z.input<typeof row.schema>
export const kimiWorkers = row.workers
export const rowWorkers = row.rowWorkers
export const spec = row.spec
export const apply = row.apply

/** The website a token was issued for: its audience is kimi.ai or kimi.com, and each has its own hosts. */
function hosts(token: string): { site: string; auth: string } {
  let audience: unknown
  try {
    audience = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')).aud
  } catch {
    throw signedOut()
  }
  const domain = ([] as unknown[]).concat(audience).find((a): a is string => a === 'kimi.ai' || a === 'kimi.com')
  if (!domain) throw signedOut()
  return { site: `https://www.${domain}`, auth: `https://auth.${domain}` }
}

/** The error Kimi names in the JSON body of a refused call, its fields empty when the body names none. */
function namedError(raw: string): { code: string; message: string } {
  let error: any
  try {
    error = JSON.parse(raw)
  } catch {}
  return { code: String(error?.code ?? ''), message: String(error?.message ?? '') }
}

/** The state of the Account that an error names, if any. */
function accountError({ code, message }: { code: string; message: string }): WebsiteError | undefined {
  const unavailable = unavailableFor(code, message)
  return unavailable && (unavailable === 'quota' ? outOfQuota() : signedOut())
}

/** What an error on the turn says of its text or of the Account, if anything. */
const turnError = (error: { code: string; message: string }): WebsiteError | undefined =>
  saysTooLong(`${error.code} ${error.message}`) ? tooLong() : accountError(error)

async function kimiTurn(o: { http: typeof fetch; credential: string; mode: string; text: string; signal: AbortSignal }, kept: Kept): Promise<void> {
  const { site, auth } = hosts(o.credential)
  const headers = (extra: Record<string, string>) => ({
    'User-Agent': USER_AGENT,
    Origin: site,
    Referer: `${site}/`,
    'Connect-Protocol-Version': '1',
    'x-msh-platform': 'web',
    'x-msh-version': '2.3.0',
    ...extra,
  })
  const unary = async (url: string, body: unknown, signal: AbortSignal, token?: string) => {
    const response = await o.http(url, {
      ...transport,
      method: 'POST',
      body: JSON.stringify(body),
      signal,
      redirect: 'manual',
      headers: headers({ 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }),
    })
    await guardAccount(response)
    const raw = await response.text()
    if (response.status !== 200)
      throw accountError(namedError(raw)) ?? new WebsiteError(`the website returned HTTP ${response.status}`, serverFault(response.status))
    if (raw.trimStart().startsWith('<')) throw signedOut()
    try {
      return JSON.parse(raw)
    } catch {
      throw noAnswer('the website returned HTTP 200 without JSON')
    }
  }

  // The stored refresh token lasts 90 days and stays valid after use; each turn gets a fresh access token.
  const tokens = await unary(`${auth}/api/account.gateway.v1.AuthService/RefreshToken`, { refreshToken: o.credential }, o.signal)
  if (typeof tokens?.accessToken !== 'string' || !tokens.accessToken) throw signedOut()
  kept.secrets.push(tokens.accessToken, ...(typeof tokens.refreshToken === 'string' ? [tokens.refreshToken] : []))
  const access = tokens.accessToken as string

  const [model, effort] = o.mode.split(':')
  const answer = emptyKimiAnswer()
  try {
    // Sent once: a cut stream or a server fault is reported, never repeated.
    const response = await o.http(`${site}/apiv2/kimi.gateway.chat.v1.ChatService/Chat`, {
      ...transport,
      method: 'POST',
      signal: o.signal,
      redirect: 'manual',
      headers: headers({ 'Content-Type': 'application/connect+json', Authorization: `Bearer ${access}` }),
      body: envelope({
        scenario: 'SCENARIO_CHAT',
        // The website's Search switch: the model decides whether a turn searches.
        tools: [{ type: 'TOOL_TYPE_SEARCH', search: {} }],
        message: { role: 'user', blocks: [{ text: { content: o.text } }] },
        options: { model, thinking: !!effort && effort !== 'none', ...(effort ? { reasoningEffort: `REASONING_EFFORT_${effort.toUpperCase()}` } : {}) },
      }),
    })
    await guardAccount(response)
    if (response.status !== 200 || !/connect\+json/i.test(response.headers.get('content-type') ?? '')) {
      const raw = await response.text()
      kept.raw += raw
      if (response.status === 200) throw raw.trimStart().startsWith('<') ? signedOut() : noAnswer('the website returned no answer stream')
      throw turnError(namedError(raw)) ?? new WebsiteError(`the website refused the turn with HTTP ${response.status}`, serverFault(response.status))
    }
    const stream = new KimiStream(answer)
    const decoder = new TextDecoder()
    // A 200 has a body.
    for await (const chunk of response.body!) {
      kept.raw += decoder.decode(chunk, { stream: true })
      stream.push(chunk)
      Object.assign(kept, { conversation: answer.chatId, model: answer.model, text: answerText(answer) })
    }
    for (const error of answer.errors) {
      const named = turnError(error)
      if (named) throw named
    }
    if (answer.errors.length) {
      const reason = `the website reported an error on the turn: ${answer.errors.map((e) => e.code).join(', ')}`
      // Connect's codes for a request that is wrong in itself.
      throw answer.errors.some((e) => /^(invalid_argument|out_of_range|unimplemented)$/.test(e.code)) ? new WebsiteError(reason) : noAnswer(reason)
    }
    if (!answer.completed) throw noAnswer('the answer stream ended before the turn completed; the request was not repeated')
  } finally {
    // The website keeps every chat; the Worker removes the one it made, and only that one, whatever the outcome.
    if (answer.chatId) {
      const deleted = await unary(
        `${site}/apiv2/kimi.gateway.chat.v1.ChatService/DeleteChat`,
        { chatId: answer.chatId },
        AbortSignal.timeout(10_000),
        access,
      ).then(
        () => 'yes',
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      )
      kept.raw += `\nchat deleted: ${deleted}\n`
    }
  }
}
