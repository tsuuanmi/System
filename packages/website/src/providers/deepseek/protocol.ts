/**
 * The pieces of chat.deepseek.com's web protocol that need no network: the DeepSeekHashV1 proof-of-work
 * and the folding of the answer stream. Read from the website's own traffic on 2026-12-21.
 */
import { joinTexts } from '../../answer.ts'

// Keccak-f[1600] round constants, as high and low 32-bit halves.
const RC = [
  [0x00000000, 0x00000001],
  [0x00000000, 0x00008082],
  [0x80000000, 0x0000808a],
  [0x80000000, 0x80008000],
  [0x00000000, 0x0000808b],
  [0x00000000, 0x80000001],
  [0x80000000, 0x80008081],
  [0x80000000, 0x00008009],
  [0x00000000, 0x0000008a],
  [0x00000000, 0x00000088],
  [0x00000000, 0x80008009],
  [0x00000000, 0x8000000a],
  [0x00000000, 0x8000808b],
  [0x80000000, 0x0000008b],
  [0x80000000, 0x00008089],
  [0x80000000, 0x00008003],
  [0x80000000, 0x00008002],
  [0x80000000, 0x00000080],
  [0x00000000, 0x0000800a],
  [0x80000000, 0x8000000a],
  [0x80000000, 0x80008081],
  [0x80000000, 0x00008080],
  [0x00000000, 0x80000001],
  [0x80000000, 0x80008008],
]
const ROTATION = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14]

function permute(low: Int32Array, high: Int32Array, firstRound: number): void {
  const cl = new Int32Array(5),
    ch = new Int32Array(5),
    bl = new Int32Array(25),
    bh = new Int32Array(25)
  for (let round = firstRound; round < 24; round++) {
    for (let x = 0; x < 5; x++) {
      cl[x] = low[x]! ^ low[x + 5]! ^ low[x + 10]! ^ low[x + 15]! ^ low[x + 20]!
      ch[x] = high[x]! ^ high[x + 5]! ^ high[x + 10]! ^ high[x + 15]! ^ high[x + 20]!
    }
    for (let x = 0; x < 5; x++) {
      const l1 = cl[(x + 1) % 5]!,
        h1 = ch[(x + 1) % 5]!
      const dl = cl[(x + 4) % 5]! ^ ((l1 << 1) | (h1 >>> 31)),
        dh = ch[(x + 4) % 5]! ^ ((h1 << 1) | (l1 >>> 31))
      for (let y = 0; y < 25; y += 5) {
        low[y + x]! ^= dl
        high[y + x]! ^= dh
      }
    }
    for (let x = 0; x < 5; x++)
      for (let y = 0; y < 5; y++) {
        const i = x + 5 * y,
          n = ROTATION[i]!,
          l = low[i]!,
          h = high[i]!
        const j = y + 5 * ((2 * x + 3 * y) % 5)
        if (n === 0) {
          bl[j] = l
          bh[j] = h
        } else if (n < 32) {
          bl[j] = (l << n) | (h >>> (32 - n))
          bh[j] = (h << n) | (l >>> (32 - n))
        } else {
          const m = n - 32
          bl[j] = (h << m) | (l >>> (32 - m))
          bh[j] = (l << m) | (h >>> (32 - m))
        }
      }
    for (let y = 0; y < 25; y += 5)
      for (let x = 0; x < 5; x++) {
        low[y + x] = bl[y + x]! ^ (~bl[y + ((x + 1) % 5)]! & bl[y + ((x + 2) % 5)]!)
        high[y + x] = bh[y + x]! ^ (~bh[y + ((x + 1) % 5)]! & bh[y + ((x + 2) % 5)]!)
      }
    low[0]! ^= RC[round]![1]!
    high[0]! ^= RC[round]![0]!
  }
}

/**
 * SHA3-256 of `bytes` whose permutation starts at `firstRound`. Round 0 is standard SHA3-256;
 * DeepSeekHashV1 is the same sponge with round 0 left out, so 23 rounds.
 */
export function sha3(bytes: Uint8Array, firstRound = 0): Uint8Array {
  const rate = 136
  const low = new Int32Array(25),
    high = new Int32Array(25)
  const padded = new Uint8Array(Math.ceil((bytes.length + 1) / rate) * rate)
  padded.set(bytes)
  padded[bytes.length]! ^= 0x06
  padded[padded.length - 1]! ^= 0x80
  for (let offset = 0; offset < padded.length; offset += rate) {
    for (let i = 0; i < rate / 8; i++) {
      const p = offset + i * 8
      low[i]! ^= padded[p]! | (padded[p + 1]! << 8) | (padded[p + 2]! << 16) | (padded[p + 3]! << 24)
      high[i]! ^= padded[p + 4]! | (padded[p + 5]! << 8) | (padded[p + 6]! << 16) | (padded[p + 7]! << 24)
    }
    permute(low, high, firstRound)
  }
  const out = new Uint8Array(32)
  for (let i = 0; i < 4; i++)
    for (let k = 0; k < 4; k++) {
      out[i * 8 + k] = (low[i]! >>> (8 * k)) & 255
      out[i * 8 + 4 + k] = (high[i]! >>> (8 * k)) & 255
    }
  return out
}

export interface Challenge {
  algorithm: string
  challenge: string
  salt: string
  signature: string
  difficulty: number
  expire_at: number
  target_path: string
}

/** The largest difficulty answered: the website asked for 144000 on 2026-12-21 (about 2 seconds); this bounds a search to about 4. */
export const LARGEST_DIFFICULTY = 300_000

/** Nonces tried between two turns of the event loop: about 15 milliseconds of hashing. */
const BATCH = 1_000

/**
 * The nonce below the difficulty whose DeepSeekHashV1 of `<salt>_<expire_at>_<nonce>` is the challenge, or
 * undefined. The search gives the thread back to the Host after every batch, and rejects once the signal is aborted.
 */
export async function solveChallenge(c: Challenge, signal: AbortSignal): Promise<number | undefined> {
  if (c.algorithm !== 'DeepSeekHashV1' || !/^[0-9a-f]{64}$/.test(c.challenge) || !(c.difficulty > 0 && c.difficulty <= LARGEST_DIFFICULTY)) return undefined
  const target = Buffer.from(c.challenge, 'hex')
  const prefix = `${c.salt}_${c.expire_at}_`
  for (let nonce = 0; nonce < c.difficulty; nonce++) {
    if (nonce % BATCH === 0) {
      await new Promise((resolve) => setImmediate(resolve))
      signal.throwIfAborted()
    }
    if (target.equals(sha3(Buffer.from(prefix + nonce), 1))) return nonce
  }
  return undefined
}

/** The header value the completion carries: the challenge with its answer, as base64 JSON. */
export function powHeader(c: Challenge, answer: number): string {
  return Buffer.from(
    JSON.stringify({ algorithm: c.algorithm, challenge: c.challenge, salt: c.salt, answer, signature: c.signature, target_path: c.target_path }),
  ).toString('base64')
}

/**
 * The answer stream sends a `response` object, then operations on paths inside it: `SET` replaces, `APPEND`
 * extends a string or a list, `BATCH` applies several operations below one path. A frame without a path
 * continues the previous path and operation, which is how text arrives.
 */
export class DeepSeekStream {
  response: Record<string, any> = {}
  modelType = ''
  /** Why the website refused the turn inside the stream, as its `hint` event says. */
  refused: { reason: string; message: string } | undefined
  private buffer = ''
  private event = ''
  private path: string | undefined
  private op = 'SET'

  push(text: string): void {
    this.buffer += text
    let end: number
    while ((end = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, end).replace(/\r$/, '')
      this.buffer = this.buffer.slice(end + 1)
      this.line(line)
    }
  }

  end(): void {
    if (this.buffer) this.line(this.buffer)
    this.buffer = ''
  }

  /**
   * The answer: the text of every RESPONSE fragment, without thinking or tool fragments. Each `[reference:N]` marker is
   * written as the address of the Nth page the turn opened, in parentheses, as the ChatGPT Worker writes its citations;
   * a marker naming no opened page is dropped.
   */
  get answer(): string {
    const fragments: any[] = Array.isArray(this.response.fragments) ? this.response.fragments : []
    const opened = fragments.filter((f) => f?.type === 'TOOL_OPEN').map((f) => (typeof f.result?.url === 'string' ? f.result.url.replace(/#\d+$/, '') : ''))
    const text = joinTexts(fragments.map((f) => (f?.type !== 'RESPONSE' ? undefined : typeof f.content === 'string' ? f.content : '')))
    return text.replace(/\s*\[reference:(\d+)\]/g, (_, n: string) => {
      const url = opened[Number(n)]
      return url && /^https?:\/\//.test(url) ? ` (${url})` : ''
    })
  }

  get finished(): boolean {
    return this.response.status === 'FINISHED'
  }

  private line(line: string): void {
    if (!line) {
      this.event = ''
      return
    }
    if (line.startsWith('event:')) {
      this.event = line.slice(6).trim()
      return
    }
    if (!line.startsWith('data:')) return
    let frame: any
    try {
      frame = JSON.parse(line.slice(5))
    } catch {
      return
    }
    if (this.event === 'ready') {
      if (typeof frame?.model_type === 'string') this.modelType = frame.model_type
      return
    }
    if (this.event === 'hint' && frame?.type === 'error') {
      this.refused = { reason: String(frame.finish_reason ?? ''), message: String(frame.content ?? '') }
      return
    }
    if (this.event || typeof frame !== 'object' || frame === null || !('v' in frame)) return
    if (typeof frame.p === 'string') {
      this.path = frame.p
      this.op = typeof frame.o === 'string' ? frame.o : 'SET'
    }
    if (this.path === undefined) {
      if (frame.v && typeof frame.v === 'object' && frame.v.response && typeof frame.v.response === 'object') this.response = frame.v.response
      return
    }
    this.apply(this.path, this.op, frame.v)
  }

  private apply(path: string, op: string, value: unknown): void {
    if (op === 'BATCH') {
      if (Array.isArray(value))
        for (const entry of value as any[]) {
          if (entry && typeof entry.p === 'string') this.apply(`${path}/${entry.p}`, typeof entry.o === 'string' ? entry.o : 'SET', entry.v)
        }
      return
    }
    const keys = path.split('/')
    if (keys[0] !== 'response') return
    let parent: any = this.response
    for (const key of keys.slice(1, -1)) {
      parent = Array.isArray(parent) ? parent[key === '-1' ? parent.length - 1 : Number(key)] : parent?.[key]
      if (parent === null || typeof parent !== 'object') return
    }
    const last = keys[keys.length - 1]!
    const key = Array.isArray(parent) && last === '-1' ? parent.length - 1 : last
    if (keys.length === 1) {
      if (value && typeof value === 'object') this.response = value as Record<string, any>
      return
    }
    if (op === 'APPEND') {
      const current = parent[key]
      if (typeof current === 'string' && typeof value === 'string') parent[key] = current + value
      else if (Array.isArray(current)) parent[key] = current.concat(value)
      else if (current === undefined || current === null) parent[key] = value
    } else parent[key] = value
  }
}
