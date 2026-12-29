/**
 * Ported from AGX (MIT), commit 51f8b9a823f64e67af7345398c587b745d1f6dc0.
 * Source: src/agx_cli.py lines 324–433, 538–583, 1043–1051, 1589–1661,
 * 2625–2681, 2866–2875, 2891–2923, 3325–3446, 3614–3744, 3747–3895,
 * 3980–4021, 4043–4175, 4421–4536 and 5366–5390. License: ../../../LICENSE.agx.
 * HTTP text-only subset: no WebChannel, attachments, tools, thoughts or disk state.
 */
import { randomUUID } from 'node:crypto'

export const ORIGIN = 'https://gemini.google.com'
const DEFAULT_BL = 'boq_gemini-web-uiserver_20261120.16_p0'
const DEFAULT_SIGNATURE = '2//jkyLeqbh5nmFyM/1TSaWdaQv9jYNtCq858xN60Xi+M='
const DEFAULT_PREFIX = '/_/BardChatUi'
const MODES = { auto: ['MODE_CATEGORY_AUTO', 4] } as const
export interface Session {
  bl: string
  signature: string
  prefix: string
  locale: string
  agent: boolean
}

export function endpoints(prefix: string) {
  // AGX normalizes a path prefix, never a second origin.
  const path = `/${prefix.trim().replace(/^\/+|\/+$/g, '')}`
  return {
    xsrf: `${ORIGIN}${path}/graphql/xsrfToken`,
    subscription: `${ORIGIN}${path}/graphql/schemas/GEMINI_WEB_GRAPHQL/executeSubscription`,
  }
}

/** Incremental GraphQL array/object stream parser, including Google's optional XSSI prefix. */
export class GraphQLStream {
  private started = false
  private done = false
  private prefix = ''
  private item = ''
  private depth = 0
  private inString = false
  private escaped = false

  push(chunk: string): Record<string, any>[] {
    if (!chunk || this.done) return []
    let data = chunk
    if (!this.started) {
      this.prefix += data
      const stripped = this.prefix.trimStart().startsWith(")]}'") ? this.prefix.slice(this.prefix.indexOf('\n') + 1) : this.prefix
      const arr = stripped.indexOf('[')
      const obj = stripped.indexOf('{')
      if (arr < 0 && obj < 0) return []
      data = arr >= 0 && (obj < 0 || arr < obj) ? stripped.slice(arr + 1) : stripped.slice(obj)
      this.prefix = ''
      this.started = true
    }
    const emitted: Record<string, any>[] = []
    for (const ch of data) {
      if (this.done) break
      if (this.depth > 0) {
        this.item += ch
        if (this.inString) {
          if (this.escaped) this.escaped = false
          else if (ch === '\\') this.escaped = true
          else if (ch === '"') this.inString = false
          continue
        }
        if (ch === '"') this.inString = true
        else if (ch === '{' || ch === '[') this.depth++
        else if (ch === '}' || ch === ']') {
          this.depth--
          if (this.depth === 0) {
            try {
              const item = JSON.parse(this.item)
              if (item && typeof item === 'object' && !Array.isArray(item)) emitted.push(item)
            } catch {
              /* AGX ignores malformed items. Completion still needs a terminal frame. */
            }
            this.item = ''
          }
        }
      } else if (ch === ']') this.done = true
      else if (ch === '{') {
        this.item = ch
        this.depth = 1
        this.inString = false
        this.escaped = false
      }
    }
    return emitted
  }
}

const pageData = (html: string): Record<string, any> | undefined => {
  const match = /window\.WIZ_global_data\s*=\s*/.exec(html)
  return match ? new GraphQLStream().push(html.slice(match.index + match[0].length))[0] : undefined
}

/** The email the page is signed in as. Not from AGX: seen on 2026-12-22 on two signed-in Accounts, and missing on a signed-out one. */
export const emailFromPage = (html: string): string | undefined => pageData(html)?.oPEP7c || undefined

/** perform_sync's page-derived build, signature, prefix and locale, with AGX's pinned fallbacks. */
export function sessionFromPage(html: string): Session {
  const wiz = pageData(html)
  if (!wiz) throw new Error('the website requires a person to sign in again')
  const signature = /graphqlSubscriptionChatTransportSubscription["']\s*[,:]\s*["']([A-Za-z0-9+/=_-]{24,80})["']/.exec(html)?.[1]
  let flags: any = wiz.TSDtV
  if (typeof flags === 'string') {
    try {
      flags = JSON.parse(flags)
    } catch {
      flags = undefined
    }
  }
  return {
    bl: wiz.cfb2h || DEFAULT_BL,
    signature: signature || DEFAULT_SIGNATURE,
    prefix: wiz.eptZe || wiz.Im6cmf || DEFAULT_PREFIX,
    locale: wiz.TuX5cc || /<html[^>]*\blang=["']([A-Za-z0-9_-]{2,16})["']/i.exec(html)?.[1] || 'en-US',
    agent: !['false', '0'].includes(String(flags?.flags?.['45829880']).toLowerCase()),
  }
}

export function payload(text: string, mode: 'auto', session: Session, turnId: string = randomUUID()) {
  const agent = session.agent
  return {
    querySignature: session.signature,
    variables: {
      input: {
        request: {
          query: { text, isZeroStatePrompt: false },
          enableTokenStreaming: true,
          disableQuiz: false,
          clientCapabilities: ['AST', 'MULTI_MODE_PICKER'],
          isAgentChat: agent,
          clientTurnId: turnId,
          // A temporary chat, as the website's own client sets it: kept out of the Account's recent chats.
          identifiers: {},
          isTemporaryChat: true,
          ...(agent ? { userSelectedFeatureMode: 'FEATURE_MODE_REMY' } : {}),
          requestedModeCategory: MODES[mode][0],
          requestedThinkingLevel: 'THINKING_LEVEL_EXTENDED',
        },
        clientTurnId: turnId,
      },
      turnConnections: [],
      sidebarConnections: [],
      isAgentDirectMessage: false,
    },
  }
}

function varint(value: number): Buffer {
  const bytes: number[] = []
  let v = value
  do {
    const byte = v & 0x7f
    v = Math.floor(v / 128)
    bytes.push(byte | (v ? 0x80 : 0))
  } while (v)
  return Buffer.from(bytes)
}
const pv = (field: number, value: number) => Buffer.concat([varint(field * 8), varint(value)])
const pb = (field: number, bytes: Buffer) => Buffer.concat([varint(field * 8 + 2), varint(bytes.length), bytes])
const ps = (field: number, text: string) => pb(field, Buffer.from(text, 'utf8'))

export function extension(session: Session, mode: 'auto', timezone = Intl.DateTimeFormat().resolvedOptions().timeZone, id: string = randomUUID()): string {
  return Buffer.concat([
    pv(1, 1),
    ps(7, session.locale),
    pb(9, Buffer.from([4, 33, 22, 6, 16, 19, 20, 38])),
    pv(15, MODES[mode][1]),
    pv(16, 2),
    ps(17, id),
    pb(18, ps(1, session.bl)),
    ps(28, timezone),
  ]).toString('base64')
}

const TERMINAL = new Set(['COMPLETED', 'FAILED', 'STOPPED', 'HANDED_OFF', 'REQUIRES_CLIENT_ACTION'])
/** Gemini's own error sentences, at the start of a text. */
const CANNED =
  /^\s*(?:I['’]m having a hard time fulfilling your request\.\s*Can I help you with something else instead\?|I seem to be encountering an error\.\s*Can I try something else for you\?|I encountered an error doing what you asked\.\s*Could you try again\?(?:\s*I['’]ll need your permission to turn on the Workspace app\.)?|I['’]ll need your permission to turn on the Workspace app\.)\s*/i
const skipKeys = new Set([
  '__typename',
  'id',
  'sourceItemId',
  'conversationId',
  'requestId',
  'responseId',
  'clientTurnId',
  'draftId',
  'resumeToken',
  'language',
  'mimeType',
  'url',
  'uri',
  'href',
])
function astText(node: any, parts: string[], topLevel = false): void {
  if (Array.isArray(node)) {
    for (const item of node) {
      const before = parts.length
      astText(item, parts)
      if (topLevel && parts.length > before && parts.at(-1) && !parts.at(-1)!.endsWith('\n')) parts.push('\n')
    }
  } else if (node && typeof node === 'object') {
    for (const key of ['markdownResponse', 'markdown', 'displayText', 'code', 'text']) {
      if (typeof node[key] === 'string' && node[key]) {
        parts.push(node[key])
        return
      }
    }
    if (node.text && typeof node.text === 'object') {
      astText(node.text, parts)
      return
    }
    for (const [key, value] of Object.entries(node)) if (!skipKeys.has(key) && value && typeof value === 'object') astText(value, parts)
  }
}

export interface Answer {
  phase: string
  conversationId: string
  model: string
  text: string
  errors: Record<string, any>[]
}
export const emptyAnswer = (): Answer => ({ phase: '', conversationId: '', model: '', text: '', errors: [] })

/** AGX selects a response by ID. A later snapshot replaces the text held, unless it is only the beginning of it in a frame that does not end the turn. */
export function summarize(items: Record<string, any>[], answer: Answer): void {
  for (const item of items) {
    if (Array.isArray(item.errors)) answer.errors.push(...item.errors)
    if (item.error) answer.errors.push(item.error)
    const gen = item.data?.generate
    if (!gen) continue
    if (gen.error) answer.errors.push(gen.error)
    if (gen.phase) answer.phase = gen.phase
    const turn = gen.turn
    const cid =
      turn?.currentTurnIdentifiers?.conversationId || gen.conversationId || gen.conversation?.conversationId || gen.conversation?.id || turn?.conversationId
    if (cid) answer.conversationId = cid
    if (!turn) continue
    const resp = turn.response && typeof turn.response === 'object' ? turn.response : turn
    const choices = Array.isArray(resp.modelResponses) ? resp.modelResponses : []
    const chosen = choices.find((r: any) => r?.responseId === resp.selectedResponseId) ?? choices.find((r: any) => r && typeof r === 'object')
    const model = chosen?.resolvedModeCategory || resp.resolvedModeCategory || chosen?.modelAttributionName || resp.modelAttributionName
    if (typeof model === 'string' && model.trim()) answer.model = model.trim()
    let text = chosen?.markdownResponse || (typeof chosen?.textResponse === 'string' ? chosen.textResponse : chosen?.textResponse?.text) || ''
    if (!text && Array.isArray(resp.selectedParsedResponse?.constrainedChildren)) {
      const parts: string[] = []
      astText(resp.selectedParsedResponse.constrainedChildren, parts, true)
      text = parts.join('').trim()
    }
    if (typeof text !== 'string') continue
    let cleaned = text
    while (CANNED.test(cleaned)) cleaned = cleaned.replace(CANNED, '')
    if (cleaned !== text) {
      if (cleaned.trim()) text = cleaned.trimStart()
      else {
        // Only an error sentence: no text. In the last frame it also says that the text before it came to nothing.
        text = ''
        if (resp.finalResponse === true || TERMINAL.has(gen.phase)) answer.text = ''
      }
    }
    if (text && (TERMINAL.has(gen.phase) || !answer.text.startsWith(text))) answer.text = text
  }
}

/** AGX src/agx_cli.py lines 4421–4470, normalized Google / Bard error codes. */
export function errorCode(err: any): string {
  if (!err || typeof err !== 'object') return 'UNKNOWN'
  const detailsCode = (details: any) => {
    if (!Array.isArray(details)) return undefined
    for (const detail of details) {
      if (detail?.metadata?.bard_error_code) return detail.metadata.bard_error_code
      if (detail?.code !== undefined && detail.code !== null) return detail.code
    }
    return undefined
  }
  const status = err.extensions?.status
  return String(
    err.code ?? detailsCode(err.details) ?? detailsCode(status?.details) ?? status?.code ?? status?.status ?? err.extensions?.code ?? err.status ?? 'UNKNOWN',
  )
}

export function unavailableForCode(code: string): 'signed-out' | 'quota' | undefined {
  if (['1061', '7', '16', '401', '403', 'UNAUTHENTICATED', 'PERMISSION_DENIED'].includes(code)) return 'signed-out'
  if (['429', '8', '1030', '1037', '1087', 'RESOURCE_EXHAUSTED'].includes(code)) return 'quota'
  return undefined
}

/** Whether an error code names the request itself as wrong. */
export const isWrongRequest = (code: string): boolean => ['3', '400', 'INVALID_ARGUMENT', 'BAD_USER_INPUT', 'GRAPHQL_VALIDATION_FAILED'].includes(code)

/** For the body of an HTTP 400. AGX src/agx_cli.py lines 5366–5390: only an explicit pre-acceptance XSRF rejection is safe to retry. */
export function isXsrf400(body: string): boolean {
  if (/XsrfException|XSRF token/i.test(body)) return true
  const cleaned = body.trimStart().startsWith(")]}'") ? body.slice(body.indexOf('\n') + 1) : body
  try {
    const parsed = JSON.parse(cleaned)
    return (Array.isArray(parsed) ? parsed : [parsed]).some(
      (entry) => Array.isArray(entry?.error?.details) && entry.error.details.some((d: any) => d?.['@type'] === 'type.googleapis.com/fava.request.XsrfData'),
    )
  } catch {
    return false
  }
}
