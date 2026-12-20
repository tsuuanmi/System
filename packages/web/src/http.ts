/**
 * Ported from AGX (MIT), commit 51f8b9a823f64e67af7345398c587b745d1f6dc0.
 * Source: src/agx_cli.py lines 2891–2923, 3325–3446 and 5366–5672.
 * License: ../LICENSE.agx. Node fetch replaces curl; only the HTTP text route is carried.
 */
import { Agent } from 'undici'
import { ORIGIN, endpoints, sessionFromPage, payload, extension, GraphQLStream, summarize, errorCode, unavailableForCode, isXsrf400, type Answer, type Mode } from './protocol.ts'

// Google returns response headers larger than Node fetch's default limit.
const transport = { dispatcher: new Agent({ maxHeaderSize: 128 * 1024 }) }

export class WebsiteError extends Error {
  unavailable?: 'signed-out' | 'quota'
  constructor(reason: string, unavailable?: 'signed-out' | 'quota') {
    super(reason)
    this.unavailable = unavailable
  }
}
const challenge = () => new WebsiteError('the website requires a person to sign in again', 'signed-out')
function checkStatus(status: number): void {
  if (status >= 200 && status < 300) return
  const unavailable = unavailableForCode(String(status))
  throw new WebsiteError(unavailable === 'signed-out' ? 'the Account is signed out; a person must sign in again' : unavailable === 'quota' ? 'the Account has reached a website usage limit' : `the website returned HTTP ${status}`, unavailable)
}

export interface Transcript { answer: Answer; raw: string }

export async function chatHttp(o: { http: typeof fetch; cookie: string; text: string; mode: Mode; signal: AbortSignal }, kept: Transcript): Promise<void> {
  const get = async (url: string, accept: string) => {
    const response = await o.http(url, { ...transport, headers: { Cookie: o.cookie, Accept: accept }, signal: o.signal, redirect: 'manual' })
    if (response.status >= 300 && response.status < 400) { await response.body?.cancel(); throw challenge() }
    try { checkStatus(response.status) } catch (error) { await response.body?.cancel(); throw error }
    return response.text()
  }
  const page = await get(`${ORIGIN}/agent`, 'text/html')
  let session
  try { session = sessionFromPage(page) } catch { throw challenge() }
  const urls = endpoints(session.prefix)
  const xsrf = async () => {
    const token = (await get(urls.xsrf, 'text/plain')).trim()
    if (token.startsWith('<')) throw challenge()
    if (!token || /[\r\n]/.test(token) || token.length > 512) throw new WebsiteError('the website returned an invalid XSRF token')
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
      if (attempt === 0 && isXsrf400(response.status, rejected)) { token = await xsrf(); continue }
    }
    if (response.status >= 300 && response.status < 400) { await response.body?.cancel(); throw challenge() }
    try { checkStatus(response.status) } catch (error) { await response.body?.cancel(); throw error }
    if (/text\/html/i.test(response.headers.get('content-type') ?? '')) { await response.body?.cancel(); throw challenge() }
    if (!response.body) throw new WebsiteError('the website returned no answer stream')
    const parser = new GraphQLStream()
    const decoder = new TextDecoder()
    let responseText = ''
    for await (const chunk of response.body) {
      const text = decoder.decode(chunk, { stream: true })
      kept.raw += text
      responseText += text
      if (responseText.trimStart().startsWith('<')) throw challenge()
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
    if (kept.answer.errors.length) throw new WebsiteError('the website reported a GraphQL error')
    if (kept.answer.phase !== 'COMPLETED') throw new WebsiteError('the answer stream ended without a completed turn; the request was not repeated')
    if (!kept.answer.text.trim()) throw new WebsiteError('the website completed the turn without text')
    return
  }
}
