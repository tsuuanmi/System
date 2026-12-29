/**
 * Ported from AGX (MIT), commit 51f8b9a823f64e67af7345398c587b745d1f6dc0.
 * Source: src/agx_cli.py lines 2891–2923, 3325–3446 and 5366–5672.
 * License: ../../../LICENSE.agx. Node fetch replaces curl; only the HTTP text route is carried.
 */
import { WebsiteError, noAnswer, outOfQuota, refuse, saysTooLong, signedOut, statusFault, tooLong } from '../../errors.ts'
import type { Kept } from '../../row.ts'
import { transport } from '../../transport.ts'
import {
  ORIGIN,
  endpoints,
  emailFromPage,
  sessionFromPage,
  payload,
  extension,
  GraphQLStream,
  summarize,
  errorCode,
  unavailableForCode,
  isWrongRequest,
  isXsrf400,
  emptyAnswer,
} from './protocol.ts'

/** Throws for a status that is no success. */
async function guardStatus(response: Response): Promise<void> {
  if (!response.ok) await refuse(response, response.status === 413 ? tooLong() : statusFault(response.status))
}

interface Login {
  http: typeof fetch
  cookie: string
  signal: AbortSignal
}
const PAGE = `${ORIGIN}/agent`
async function read(o: Login, url: string, accept: string): Promise<string> {
  const response = await o.http(url, { ...transport, headers: { Cookie: o.cookie, Accept: accept }, signal: o.signal, redirect: 'manual' })
  await guardStatus(response)
  return response.text()
}

/** The email the cookies are signed in as; a page that names none is a signed-out one. */
export async function signedInEmail(o: Login): Promise<string> {
  const email = emailFromPage(await read(o, PAGE, 'text/html'))
  if (!email) throw signedOut()
  return email
}

export async function chatHttp(o: Login & { text: string; mode: 'auto' }, kept: Kept): Promise<void> {
  const page = await read(o, PAGE, 'text/html')
  let session
  try {
    session = sessionFromPage(page)
  } catch {
    throw signedOut()
  }
  const urls = endpoints(session.prefix)
  const xsrf = async () => {
    const token = (await read(o, urls.xsrf, 'text/plain')).trim()
    // Signed out, the website still serves the page and answers with no token: nothing, a page or other text.
    if (!token || token.startsWith('<') || /[\r\n]/.test(token) || token.length > 512) throw signedOut()
    return token
  }
  let token = await xsrf()
  const body = JSON.stringify(payload(o.text, o.mode, session))
  const ext = extension(session, o.mode)
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await o.http(urls.subscription, {
      ...transport,
      method: 'POST',
      headers: {
        Cookie: o.cookie,
        Origin: ORIGIN,
        Referer: `${ORIGIN}/`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Framework-XSRF-Token': token,
        'x-goog-ext-525001261-bin': ext,
      },
      body,
      signal: o.signal,
      redirect: 'manual',
    })
    if (response.status === 400) {
      const rejected = await response.text()
      kept.raw += rejected
      if (isXsrf400(rejected)) {
        if (attempt > 0) throw noAnswer('the website refused a fresh XSRF token')
        token = await xsrf()
        continue
      }
      throw saysTooLong(rejected) ? tooLong() : new WebsiteError('the website returned HTTP 400')
    }
    await guardStatus(response)
    if (/text\/html/i.test(response.headers.get('content-type') ?? '')) await refuse(response, signedOut())
    if (!response.body) throw noAnswer('the website returned no answer stream')
    const parser = new GraphQLStream()
    const answer = emptyAnswer()
    const decoder = new TextDecoder()
    let started = false
    const fold = (text: string) => {
      kept.raw += text
      if (!started && text.trim()) {
        started = true
        if (text.trimStart().startsWith('<')) throw signedOut()
      }
      summarize(parser.push(text), answer)
      Object.assign(kept, { model: answer.model, conversation: answer.conversationId, text: answer.text })
    }
    for await (const chunk of response.body) fold(decoder.decode(chunk, { stream: true }))
    fold(decoder.decode())
    for (const error of answer.errors) {
      const code = errorCode(error)
      const unavailable = unavailableForCode(code)
      if (unavailable) throw unavailable === 'quota' ? outOfQuota() : signedOut()
    }
    if (answer.errors.length) {
      if (answer.errors.some((error) => saysTooLong(`${errorCode(error)} ${error?.message ?? ''}`))) throw tooLong()
      const reason = 'the website reported a GraphQL error'
      throw answer.errors.some((error) => isWrongRequest(errorCode(error))) ? new WebsiteError(reason) : noAnswer(reason)
    }
    if (answer.phase !== 'COMPLETED') throw noAnswer('the answer stream ended without a completed turn; the request was not repeated')
    return
  }
}
