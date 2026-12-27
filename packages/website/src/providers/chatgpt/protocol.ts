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
import { WebsiteError, blockedAccount, outOfQuota, signedOut } from '../../errors.ts'

/** The opaque preimage for the proof-of-work. The two mutated slots are index 3 and 9. */
export function proofConfig(userAgent: string): (string | number)[] {
  const now = performance.now()
  return [
    2560 + 1440, new Date().toString(), 4294705152, 0, userAgent, '', '', 'en-US', 'en-US,en', 0,
    'webdriver−false', 'location', 'ontransitionend', now, randomUUID(), '', 8, performance.timeOrigin,
  ]
}

/** Tries made between two turns of the event loop: a few milliseconds of hashing. */
const BATCH = 1_000

/**
 * Search for a base64(JSON config) whose SHA3-512, prefixed by the seed, has a hex
 * prefix at most `difficulty`. Returns the base64 string, or rejects after 500,000 tries.
 * The search gives the thread back to the Host after every batch, and rejects once the signal is aborted.
 * The hex-prefix comparison is the form a live turn accepted on 2026-12-20 (see the
 * package README).
 */
async function solveProof(seed: string, difficulty: string, config: (string | number)[], signal: AbortSignal): Promise<string> {
  for (let i = 0; i < 500_000; i++) {
    if (i % BATCH === 0) {
      await new Promise(resolve => setImmediate(resolve))
      signal.throwIfAborted()
    }
    config[3] = i
    config[9] = i >> 1
    const encoded = Buffer.from(JSON.stringify(config)).toString('base64')
    const hash = createHash('sha3-512').update(seed + encoded).digest('hex')
    if (hash.slice(0, difficulty.length) <= difficulty) return encoded
  }
  throw new WebsiteError('the proof-of-work was not found within 500,000 tries; the turn was not sent')
}

/** The token sent with the chat-requirements request, as the web client sends it. */
export const requirementsToken = async (config: (string | number)[], signal: AbortSignal): Promise<string> => 'gAAAAAC' + await solveProof(String(Math.random()), '0fffff', config, signal)

/** The proof-of-work answer token for a turn's seed and difficulty. */
export const answerToken = async (seed: string, difficulty: string, config: (string | number)[], signal: AbortSignal): Promise<string> => 'gAAAAAB' + await solveProof(seed, difficulty, config, signal)

/** An assistant message of the stream. */
interface Message {
  id: unknown
  /** Empty for a message without text parts, such as a thinking message. */
  text: string
  /** Empty when the message named none. */
  status: string
  finished: boolean
}

export interface ChatAnswer {
  /** The assistant messages in the order the stream sent them; it extends the last. */
  messages: Message[]
  model: string
  conversationId: string
  /** Whether the stream sent a string for the answer that names no place in it, so the text is not whole. */
  unplaced: boolean
  /** The path and the operation the stream named last, which a string without them continues. */
  path: string
  op: string
  errors: string[]
  /** The frames that reported those errors, as the website sent them. */
  errorFrames: string
  /** The author of the message the stream is extending; only an assistant's text is the answer. */
  role: string
  /** Whether that message has text parts; a thinking message has none, so a string that extends it is not the answer. */
  hasText: boolean
  /** The address of each citation reference the stream named, by its `ref_id`. */
  sources: Record<string, string>
}
export function emptyChatAnswer(): ChatAnswer {
  return { messages: [], model: '', conversationId: '', unplaced: false, path: '', op: '', errors: [], errorFrames: '', role: '', hasText: false, sources: {} }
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

const hasWords = (message: Message): boolean => message.text.trim() !== ''
/** Whether a message says that it is not finished, which `[DONE]` does not mend. */
const isCut = (message: Message): boolean => message.status !== '' && !message.finished

/** The text of the last message that has one. */
export const lastText = ({ messages }: ChatAnswer): string => messages.findLast(hasWords)?.text ?? ''

/** The texts of the messages that were not cut, in their order. */
export const uncutTexts = ({ messages }: ChatAnswer): string[] => messages.filter(message => hasWords(message) && !isCut(message)).map(message => message.text)

/**
 * Whether the answer is whole. With `[DONE]` its last text must not be cut, and a message without text after it changes
 * nothing; without `[DONE]` that text and every assistant message after it must be finished.
 */
export function isWhole({ messages }: ChatAnswer, done: boolean): boolean {
  const last = messages.findLastIndex(hasWords)
  if (done) return last === -1 || !isCut(messages[last]!)
  return last !== -1 && messages.slice(last).every(message => message.finished)
}

/** Whether a patch operation marks the current message as finished. */
function finishes({ p, v }: Record<string, unknown>): boolean {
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

/** The path of an answer's text. */
const TEXT = '/message/content/parts/0'

/**
 * Fold one parsed event frame into the answer. The stream delivers either whole
 * assistant messages or deltas against the last of them: a value for the field at a path, or an array of
 * JSON-patch operations. A value without a path continues the field named last; after a message, its text.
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
      const again = message.id !== undefined && message.id === answer.messages.at(-1)?.id ? answer.messages.pop() : undefined
      answer.messages.push({
        id: message.id,
        text: answer.hasText ? (parts as unknown[]).filter(p => typeof p === 'string').join('') : again?.text ?? '',
        status: typeof message.status === 'string' ? message.status : '',
        finished: message.status === 'finished_successfully' || metadata?.is_complete === true,
      })
      const slug = metadata?.model_slug
      if (answer.hasText && typeof slug === 'string' && slug) answer.model = slug
    }
  }
  // A path without an operation appends, as the stream's strings do.
  if (message) [answer.path, answer.op] = [TEXT, 'append']
  else if (typeof f.p === 'string') [answer.path, answer.op] = [f.p, typeof f.o === 'string' ? f.o : 'append']
  else if (typeof f.o === 'string') answer.op = f.o
  collectSources(f, answer.sources)
  if (f.error) answer.errors.push(errorText(f.error))
  if (f.type === 'moderation' && f.blocked === true) answer.errors.push('moderation blocked the turn')
  const current = answer.messages.at(-1)
  if (answer.role !== 'assistant' || !current) return
  // The value of a patch is its operations: a string in place of them does not say where it belongs.
  if (answer.hasText && answer.op === 'patch' && typeof f.v === 'string' && (typeof f.p !== 'string' || f.p === '' || f.p === TEXT)) answer.unplaced = true
  for (const operation of Array.isArray(f.v) ? f.v : [{ p: answer.path || TEXT, o: answer.op, v: f.v }]) {
    if (typeof operation !== 'object' || operation === null) continue
    const { p, o, v } = operation as Record<string, unknown>
    if (p === '/message/status' && typeof v === 'string') current.status = v
    if (finishes({ p, v })) current.finished = true
    if (answer.hasText && p === TEXT && typeof v === 'string') current.text = o === 'replace' ? v : current.text + v
  }
}

/** Splits the `text/event-stream` turn response into frames, whatever chunks it arrives in, and folds each into the answer. */
export class ChatGPTStream {
  private buffer = ''
  done = false
  private readonly answer: ChatAnswer
  constructor(answer: ChatAnswer) { this.answer = answer }

  push(chunk: string): void {
    this.buffer += chunk
    let index: number
    while ((index = this.buffer.indexOf('\n\n')) !== -1) {
      const block = this.buffer.slice(0, index)
      this.buffer = this.buffer.slice(index + 2)
      this.event(block)
    }
  }
  end(): void {
    if (this.buffer.trim()) this.event(this.buffer)
    this.buffer = ''
  }
  private event(block: string): void {
    const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('')
    if (!data) return
    if (data === '[DONE]') { this.done = true; return }
    let frame: unknown
    try { frame = JSON.parse(data) } catch { return /* a keep-alive or comment line */ }
    const before = this.answer.errors.length
    fold(frame, this.answer)
    if (this.answer.errors.length > before) this.answer.errorFrames += `${data}\n`
  }
}

/**
 * The words that name a used-up limit, written as a sentence or as a code (`usage_limit_reached`). "usage" alone names
 * none: a refusal may speak of the usage policies.
 */
const LIMIT = /usage[\s_-]?(?:limit|cap|quota|exceeded)|rate[\s_-]?limit|too[\s_-]many|quota|limit[\s_-](?:reached|exceeded)|exceeded [^.]{0,80}limit|(?:reached|hit) (?:your|our) (?:\w+ ){0,3}limit/

/** A sentence at the start of the error or of a value of its JSON, or the code, that says the account or its organization itself is blocked: not a case ("when your account is disabled"), a feature or an account elsewhere. */
const BLOCKED = /(?:^(?:(?:unauthorized|forbidden|too many requests)[.:] )?|": ?")(?:your|this|the) (?:(?:chatgpt|openai) )?(?:account|organization) (?:has been|is|was) (?:(?:temporarily|permanently|currently) )?(?:deactivated|disabled|suspended|banned)\b(?! (?:from|in|on|for(?! (?:violat|abus)))\b)|(?:^|\. |": ?")(?:account|organization)_(?:deactivated|disabled|suspended|banned)\b(?!"? ?[:=])/

/** A sentence that says the account is stopped for a limit. */
const STOPPED_FOR_LIMIT = /(?:your|this|the) (?:(?:chatgpt|openai) )?(?:account|organization) (?:has been|is|was) (?:(?:temporarily|currently) )?(?:disabled|suspended) (?:due to|because of|because you (?:sent|made|exceeded|reached)) (?:(?:the|our) )?(?:too many requests|(?:rate|usage) limit)/g

/** What may stand beside that sentence and names no other reason: a limit, its code, a request to try again, the names of the JSON fields, a field without a value and the ID of the conversation. */
const BESIDE_LIMIT = /too many requests|(?:please )?try again (?:later|in (?:\d+|an?|a few) (?:second|minute|hour)s?)|rate_limit_exceeded|usage_limit_reached|too_many_requests|"\w+" ?: ?null|"conversation_id" ?: ?"[\w-]*"|"(?:error|detail|message|code|type)"/g

/** Whether all that was sent says only that the account is stopped for a limit. Any other word can name another reason. */
const onlyLimited = (lower: string): boolean => !/[^\s{}",:.]/.test(lower.replace(STOPPED_FOR_LIMIT, '').replace(BESIDE_LIMIT, ''))

/**
 * What a stream or body error says of the Account, if anything: a block, a usage limit or a sign-in fault. `sent` is all
 * that the website sent with it, where `message` is only a part.
 */
export function accountError(message: string, sent = message): WebsiteError | undefined {
  const lower = message.toLowerCase()
  if (BLOCKED.test(lower) && !onlyLimited(sent.toLowerCase()) && !/<[!/a-z]/.test(lower)) return blockedAccount()
  if (LIMIT.test(lower)) return outOfQuota()
  if (/token_expired|token_invalidated|unauthorized|not signed|deactivated|forbidden/.test(lower)) return signedOut()
  return undefined
}
