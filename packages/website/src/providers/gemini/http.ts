/**
 * Ported from AGX (MIT), commit 51f8b9a823f64e67af7345398c587b745d1f6dc0.
 * Source: src/agx_cli.py lines 2891–2923, 3325–3446 and 5366–5672.
 * License: ../../../LICENSE.agx. Node fetch replaces curl; only the HTTP text route is carried.
 */
import { Agent } from 'undici'
import { WebsiteError, noAnswer, saysTooLong, serverFault, tooLong } from '../../errors.ts'
import { ORIGIN, endpoints, emailFromPage, sessionFromPage, payload, extension, GraphQLStream, summarize, errorCode, unavailableForCode, isWrongRequest, isXsrf400, type Answer } from './protocol.ts'

// Google returns response headers larger than Node fetch's default limit.
const transport = { dispatcher: new Agent({ maxHeaderSize: 128 * 1024 }) }

const challenge = () => new WebsiteError('the website requires a person to sign in again', 'signed-out')
function checkStatus(status: number): void {
  if (status >= 200 && status < 300) return
  if (status === 413) throw tooLong()
  const unavailable = unavailableForCode(String(status))
  throw new WebsiteError(unavailable === 'signed-out' ? 'the Account is signed out; a person must sign in again' : unavailable === 'quota' ? 'the Account has reached a website usage limit' : `the website returned HTTP ${status}`, unavailable ?? serverFault(status))
}

export interface Transcript { answer: Answer; raw: string }

interface Login { http: typeof fetch; cookie: string; signal: AbortSignal }
const PAGE = `${ORIGIN}/agent`
async function read(o: Login, url: string, accept: string): Promise<string> {
  const response = await o.http(url, { ...transport, headers: { Cookie: o.cookie, Accept: accept }, signal: o.signal, redirect: 'manual' })
  if (response.status >= 300 && response.status < 400) { await response.body?.cancel(); throw challenge() }
  try { checkStatus(response.status) } catch (error) { await response.body?.cancel(); throw error }
  return response.text()
}

/** The email the cookies are signed in as; a page that names none is a signed-out one. */
export async function signedInEmail(o: Login): Promise<string> {
  const email = emailFromPage(await read(o, PAGE, 'text/html'))
  if (!email) throw challenge()
  return email
}

export async function chatHttp(o: Login & { text: string; mode: 'auto' }, kept: Transcript): Promise<void> {
  const page = await read(o, PAGE, 'text/html')
  let session
  try { session = sessionFromPage(page) } catch { throw challenge() }
  const urls = endpoints(session.prefix)
  const xsrf = async () => {
    const token = (await read(o, urls.xsrf, 'text/plain')).trim()
    // Signed out, the website still serves the page and answers with no token: nothing, a page or other text.
    if (!token || token.startsWith('<') || /[\r\n]/.test(token) || token.length > 512) throw challenge()
    return token
  }
  let token = await xsrf()
  const body = JSON.stringify(payload(o.text, o.mode, session))
  const ext = extension(session, o.mode)
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await o.http(urls.subscription, { ...transport, method: 'POST', headers: {
      Cookie: o.cookie, Origin: ORIGIN, Referer: `${ORIGIN}/`, 'Content-Type': 'application/json', Accept: 'application/json',
      'X-Framework-XSRF-Token': token, 'x-goog-ext-525001261-bin': ext,
    }, body, signal: o.signal, redirect: 'manual' })
    if (response.status === 400) {
      const rejected = await response.text()
      kept.raw += rejected
      if (isXsrf400(response.status, rejected)) {
        if (attempt > 0) throw noAnswer('the website refused a fresh XSRF token')
        token = await xsrf()
        continue
      }
      throw saysTooLong(rejected) ? tooLong() : new WebsiteError('the website returned HTTP 400')
    }
    if (response.status >= 300 && response.status < 400) { await response.body?.cancel(); throw challenge() }
    try { checkStatus(response.status) } catch (error) { await response.body?.cancel(); throw error }
    if (/text\/html/i.test(response.headers.get('content-type') ?? '')) { await response.body?.cancel(); throw challenge() }
    if (!response.body) throw noAnswer('the website returned no answer stream')
    const parser = new GraphQLStream()
    const decoder = new TextDecoder()
    let started = false
    for await (const chunk of response.body) {
      const text = decoder.decode(chunk, { stream: true })
      kept.raw += text
      if (!started && text.trim()) {
        started = true
        if (text.trimStart().startsWith('<')) throw challenge()
      }
      summarize(parser.push(text), kept.answer)
    }
    const tail = decoder.decode()
    kept.raw += tail
    summarize(parser.push(tail), kept.answer)
    for (const error of kept.answer.errors) {
      const code = errorCode(error)
      const unavailable = unavailableForCode(code)
      if (unavailable) throw new WebsiteError(unavailable === 'quota' ? 'the Account has reached a website usage limit' : 'the Account is signed out; a person must sign in again', unavailable)
    }
    if (kept.answer.errors.length) {
      if (kept.answer.errors.some(error => saysTooLong(`${errorCode(error)} ${error?.message ?? ''}`))) throw tooLong()
      const reason = 'the website reported a GraphQL error'
      throw kept.answer.errors.some(error => isWrongRequest(errorCode(error))) ? new WebsiteError(reason) : noAnswer(reason)
    }
    if (kept.answer.phase !== 'COMPLETED') throw noAnswer('the answer stream ended without a completed turn; the request was not repeated')
    return
  }
}
