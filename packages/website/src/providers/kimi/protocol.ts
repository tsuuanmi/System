/**
 * The pieces of Kimi's web protocol that need no network: the Connect envelope and the folding of the
 * answer stream. Read from the website's own traffic on 2026-12-21; the message and envelope shapes agree
 * with paceyw/kimi-chat's PROTOCOL.md (MIT), whose code is not copied.
 */
import { joinTexts } from '../../answer.ts'

/** One Connect streaming message: a flags byte, a big-endian length, the JSON body. */
export function envelope(body: unknown): Buffer<ArrayBuffer> {
  const json = Buffer.from(JSON.stringify(body))
  const out = Buffer.alloc(5 + json.length)
  out.writeUInt32BE(json.length, 1)
  json.copy(out, 5)
  return out
}

const END_STREAM = 0x02

export interface KimiAnswer {
  chatId: string
  model: string
  /** The blocks in the order the stream first named them, by block ID: the text of a text block, `undefined` for another. */
  blocks: Map<string, string | undefined>
  /** Each citation marker the answer holds, with the addresses it names. */
  references: Map<string, string[]>
  completed: boolean
  /** The end-of-stream error, or a message or block error, as code and message. */
  errors: { code: string; message: string }[]
}

export const emptyKimiAnswer = (): KimiAnswer => ({ chatId: '', model: '', blocks: new Map(), references: new Map(), completed: false, errors: [] })

/** Splits the response bytes into Connect messages, whatever chunks they arrive in, and folds each into the answer. */
export class KimiStream {
  private buffer = Buffer.alloc(0)
  readonly answer: KimiAnswer
  constructor(answer: KimiAnswer) {
    this.answer = answer
  }

  push(chunk: Uint8Array): void {
    this.buffer = Buffer.concat([this.buffer, chunk])
    while (this.buffer.length >= 5) {
      const length = this.buffer.readUInt32BE(1)
      if (this.buffer.length < 5 + length) return
      const flags = this.buffer[0]!
      const body = this.buffer.subarray(5, 5 + length).toString('utf8')
      this.buffer = this.buffer.subarray(5 + length)
      let frame: any
      try {
        frame = JSON.parse(body)
      } catch {
        continue
      }
      if (flags & END_STREAM) {
        if (frame?.error) this.answer.errors.push({ code: String(frame.error.code ?? ''), message: String(frame.error.message ?? '') })
      } else fold(frame, this.answer)
    }
  }
}

function fold(frame: any, answer: KimiAnswer): void {
  if (typeof frame !== 'object' || frame === null) return
  const chat = frame.chat
  if (typeof chat?.id === 'string' && chat.id) answer.chatId ||= chat.id
  const model = chat?.lastRequest?.options?.model
  if (typeof model === 'string' && model) answer.model = model
  const block = frame.block
  if (block && typeof block.id === 'string' && block.text && typeof block.text.content === 'string') {
    const before = answer.blocks.get(block.id) ?? ''
    answer.blocks.set(block.id, frame.op === 'append' ? before + block.text.content : block.text.content)
  } else if (block && typeof block.id === 'string' && !block.text && !answer.blocks.has(block.id)) answer.blocks.set(block.id, undefined)
  if (block?.error) answer.errors.push({ code: String(block.error.code ?? block.error.reason ?? ''), message: String(block.error.message ?? '') })
  const message = frame.message
  if (message && Array.isArray(message.references))
    for (const reference of message.references) {
      if (typeof reference?.matchedText !== 'string') continue
      const urls = (Array.isArray(reference.items) ? reference.items : [])
        .map((item: any) => item?.search?.base?.url)
        .filter((url: unknown): url is string => typeof url === 'string' && /^https?:\/\//.test(url) && URL.canParse(url))
      answer.references.set(reference.matchedText, urls)
    }
  // The system and user messages arrive whole and completed (mask `message`); only the reply's status frame ends the turn.
  if (message?.status === 'MESSAGE_STATUS_COMPLETED' && frame.mask === 'message.status') answer.completed = true
  if (typeof message?.status === 'string' && /FAILED|INTERRUPTED/.test(message.status)) answer.errors.push({ code: message.status, message: '' })
}

/**
 * The answer text. The website marks a citation as `<REF>cite✦tools://…</REF>`; each becomes the addresses its
 * reference names, in parentheses, as the ChatGPT Worker writes them, or nothing when it names none.
 */
export function answerText(answer: KimiAnswer): string {
  return joinTexts(answer.blocks.values()).replace(/\s*<REF>[\s\S]*?<\/REF>/g, (marker) => {
    const urls = [...new Set(answer.references.get(marker.trimStart()) ?? [])]
    return urls.length ? ` (${urls.join(', ')})` : ''
  })
}

/** An Account state a stream or status error shows, if any. */
export function unavailableFor(code: string, message: string): 'signed-out' | 'quota' | undefined {
  if (/unauthenticated/i.test(code)) return 'signed-out'
  if (/resource_exhausted/i.test(code) || /USAGE_EXCEEDED|RATE_LIMIT|REQUEST_RATE_EXCEEDED/.test(`${code} ${message}`)) return 'quota'
  return undefined
}
