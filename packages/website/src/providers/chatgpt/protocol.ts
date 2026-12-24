/**
 * The ChatGPT website protocol: the proof-of-work token the web client computes,
 * and the event-stream parser for a conversation turn.
 *
 * The proof-of-work is ported from chat2api (MIT), commit
 * a63a90cec90dea3fea3e272d22f8c5799de14e30, file chatgpt/proofofWork.py lines
 * 460-491 (generate_answer, get_answer_token, get_requirements_token). License:
 * ../../../LICENSE.chat2api. This is the same token the official web client sends on
 * every turn; it is not a Turnstile or an `so` token, neither of which this
 * package computes. The preimage config here is a small, honest array, not
 * chat2api's browser-fingerprint tables: the server checks only the hash of the
 * base64 config, never its contents.
 */
import { createHash, randomUUID } from 'node:crypto'

/** The opaque preimage for the proof-of-work. The two mutated slots are index 3 and 9. */
export function proofConfig(userAgent: string): (string | number)[] {
  const now = performance.now()
  return [
    2560 + 1440, new Date().toString(), 4294705152, 0, userAgent, '', '', 'en-US', 'en-US,en', 0,
    'webdriver−false', 'location', 'ontransitionend', now, randomUUID(), '', 8, performance.timeOrigin,
  ]
}

/**
 * Search for a base64(JSON config) whose SHA3-512, prefixed by the seed, has a hex
 * prefix at most `difficulty`. Returns the base64 string, or undefined if the bound
 * is reached. The hex-prefix comparison is the form a live turn accepted on
 * 2026-12-20 (see the package README). `maxTries` bounds the work.
 */
export function solveProof(seed: string, difficulty: string, config: (string | number)[], maxTries = 500_000): string | undefined {
  for (let i = 0; i < maxTries; i++) {
    config[3] = i
    config[9] = i >> 1
    const encoded = Buffer.from(JSON.stringify(config)).toString('base64')
    const hash = createHash('sha3-512').update(seed + encoded).digest('hex')
    if (hash.slice(0, difficulty.length) <= difficulty) return encoded
  }
  return undefined
}

export class ProofError extends Error {}

/** The token sent with the chat-requirements request, as the web client sends it. */
export function requirementsToken(config: (string | number)[]): string {
  const answer = solveProof(String(Math.random()), '0fffff', config)
  if (answer === undefined) throw new ProofError('could not compute the requirements proof-of-work within the bound')
  return 'gAAAAAC' + answer
}

/** The proof-of-work answer token for a turn's seed and difficulty. */
export function answerToken(seed: string, difficulty: string, config: (string | number)[]): string {
  const answer = solveProof(seed, difficulty, config)
  if (answer === undefined) throw new ProofError('could not compute the turn proof-of-work within the bound')
  return 'gAAAAAB' + answer
}

export interface ChatAnswer {
  text: string
  model: string
  conversationId: string
  /** Whether the message the stream is extending is finished. */
  finished: boolean
  /** Whether the last text, and each assistant message after it and before the current one, is finished. */
  earlierFinished: boolean
  /** The ID of the last assistant message the stream sent whole. */
  messageId: unknown
  errors: string[]
  /** The author of the message the stream is extending; only an assistant's text is the answer. */
  role: string
  /** Whether that message has text parts; a thinking message has none, so a string that extends it is not the answer. */
  hasText: boolean
  /** The address of each citation reference the stream named, by its `ref_id`. */
  sources: Record<string, string>
}
export function emptyChatAnswer(): ChatAnswer {
  return { text: '', model: '', conversationId: '', finished: false, earlierFinished: false, messageId: undefined, errors: [], role: '', hasText: false, sources: {} }
}

/** Collect every `{ ref_id, url }` pair a frame holds, wherever the website nests it. */
function collectSources(value: unknown, sources: Record<string, string>, depth = 0): void {
  if (depth > 32 || typeof value !== 'object' || value === null) return
  if (Array.isArray(value)) { for (const entry of value) collectSources(entry, sources, depth + 1); return }
  const object = value as Record<string, unknown>
  // A malformed address drops that one source; it never fails the turn.
  if (typeof object.ref_id === 'string' && typeof object.url === 'string' && /^https?:\/\//.test(object.url) && URL.canParse(object.url)) {
    const url = new URL(object.url)
    url.searchParams.delete('utm_source')
    sources[object.ref_id] ||= url.toString()
  }
  for (const entry of Object.values(object)) collectSources(entry, sources, depth + 1)
}

/**
 * The website marks a citation as `<Cite ref="…"/>` or `\ue200cite\ue202…\ue201`. Each becomes the address it
 * names, in parentheses, or nothing when the stream gave no address for it.
 */
export function renderCitations(text: string, sources: Record<string, string>): string {
  const render = (refs: string) => {
    const urls = [...new Set(refs.split(/[\s,\ue202]+/).map(ref => sources[ref]).filter((url): url is string => !!url))]
    return urls.length ? ` (${urls.join(', ')})` : ''
  }
  return text
    .replace(/\s*<Cite ref="([^"]*)"\s*\/>/g, (_, refs: string) => render(refs))
    .replace(/\s*\ue200cite\ue202([^\ue201]*)\ue201/g, (_, refs: string) => render(refs))
}

/** Whether the answer is whole without `[DONE]`: its last text and every assistant message after it are finished. */
export function isComplete(answer: ChatAnswer): boolean {
  return answer.earlierFinished && answer.finished
}

/** Whether a patch operation marks the current message as finished. */
function finishes(operation: unknown): boolean {
  const { p, v } = (operation ?? {}) as Record<string, unknown>
  return (p === '/message/status' && v === 'finished_successfully')
    || (p === '/message/metadata' && (v as Record<string, unknown> | null | undefined)?.is_complete === true)
}

/** The words of an error the website reports: a string itself, or what the fields of an object that describe it say. */
function errorText(error: unknown, depth = 0): string {
  if (typeof error !== 'object' || error === null) return String(error)
  if (depth === 4) return ''
  const { message, code, type, detail, error: inner } = error as Record<string, unknown>
  return [message, code, type, detail, inner].filter(value => value !== undefined && value !== null).map(value => errorText(value, depth + 1)).join('. ')
}

/**
 * Fold one parsed event frame into the answer. The stream delivers either whole
 * assistant messages or deltas against the last of them: a string appended to the first content part, or an
 * array of JSON-patch operations against it.
 */
function fold(frame: unknown, answer: ChatAnswer): void {
  if (typeof frame !== 'object' || frame === null) return
  const f = frame as Record<string, unknown>
  const message = (f.message ?? (f.v as Record<string, unknown> | undefined)?.message) as Record<string, unknown> | undefined
  const conv = f.conversation_id ?? (f.v as Record<string, unknown> | undefined)?.conversation_id
  if (typeof conv === 'string' && conv) answer.conversationId ||= conv
  if (message && typeof message === 'object') {
    const authorRole = (message.author as Record<string, unknown> | undefined)?.role
    const content = message.content as Record<string, unknown> | undefined
    const parts = content?.parts
    answer.role = typeof authorRole === 'string' ? authorRole : ''
    answer.hasText = Array.isArray(parts) && (parts.length === 0 || parts.some(p => typeof p === 'string'))
    if (authorRole === 'assistant') {
      const metadata = message.metadata as Record<string, unknown> | undefined
      // A message sent again under its ID is the same message, not one more.
      const again = message.id !== undefined && message.id === answer.messageId
      answer.messageId = message.id
      if (answer.hasText) {
        answer.text = (parts as unknown[]).filter(p => typeof p === 'string').join('')
        const slug = metadata?.model_slug
        if (typeof slug === 'string' && slug) answer.model = slug
        answer.earlierFinished = true
      } else if (!again) {
        answer.earlierFinished &&= answer.finished
      }
      answer.finished = message.status === 'finished_successfully' || metadata?.is_complete === true
    }
  }
  const path = f.p
  const op = f.o
  const value = f.v
  collectSources(f, answer.sources)
  if (f.error) answer.errors.push(errorText(f.error))
  if (f.type === 'moderation' && f.blocked === true) answer.errors.push('moderation blocked the turn')
  if (answer.role !== 'assistant') return
  for (const entry of Array.isArray(value) ? value : [f]) {
    if (finishes(entry)) answer.finished = true
  }
  if (!answer.hasText) return
  if ((path === '/message/content/parts/0' || (path === '' && op === 'append') || (path === undefined && typeof value === 'string')) && typeof value === 'string') {
    answer.text += value
  }
  if (Array.isArray(value)) for (const entry of value) {
    if (typeof entry === 'object' && entry && (entry as Record<string, unknown>).p === '/message/content/parts/0' && typeof (entry as Record<string, unknown>).v === 'string') {
      answer.text += (entry as Record<string, unknown>).v as string
    }
  }
}

/** A streaming parser for the `text/event-stream` turn response. */
export class ChatGPTStream {
  private buffer = ''
  done = false
  push(chunk: string): void {
    this.buffer += chunk
    let index: number
    while ((index = this.buffer.indexOf('\n\n')) !== -1) {
      const block = this.buffer.slice(0, index)
      this.buffer = this.buffer.slice(index + 2)
      this.event(block)
    }
  }
  end(answer: ChatAnswer): void {
    if (this.buffer.trim()) this.event(this.buffer)
    this.buffer = ''
    for (const frame of this.frames) fold(frame, answer)
  }
  private frames: unknown[] = []
  private event(block: string): void {
    const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('')
    if (!data) return
    if (data === '[DONE]') { this.done = true; return }
    try { this.frames.push(JSON.parse(data)) } catch { /* a keep-alive or comment line */ }
  }
  fold(answer: ChatAnswer): void {
    for (const frame of this.frames) fold(frame, answer)
    this.frames = []
  }
}

/** Which HTTP status means the Account cannot be used, and how. */
export function unavailableForChatStatus(status: number): 'signed-out' | 'quota' | undefined {
  if (status === 401 || status === 403) return 'signed-out'
  if (status === 429) return 'quota'
  return undefined
}

/**
 * The words that name a used-up limit, written as a sentence or as a code (`usage_limit_reached`). "usage" alone names
 * none: a refusal may speak of the usage policies.
 */
const LIMIT = /usage[\s_-]?(?:limit|cap|quota|exceeded)|rate[\s_-]?limit|too[\s_-]many|quota|limit[\s_-](?:reached|exceeded)|exceeded [^.]{0,80}limit|(?:reached|hit) (?:your|our) (?:\w+ ){0,3}limit/

/** Whether a stream or body error names a usage limit or a sign-in fault. */
export function unavailableForChatError(message: string): 'signed-out' | 'quota' | undefined {
  const lower = message.toLowerCase()
  if (LIMIT.test(lower)) return 'quota'
  if (/token_expired|token_invalidated|unauthorized|not signed|deactivated|forbidden/.test(lower)) return 'signed-out'
  return undefined
}
