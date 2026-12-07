/**
 * Artifact-backed, read-only context views for tools owned by System.
 * This library never authorizes a tool, calls a Worker, or decides a Verdict.
 * A view is not evidence: its complete source is stored as a file Artifact first.
 */
import { createHash } from 'node:crypto'
import type { Classification, Producer } from '@system/artifacts/contract'

const sha256 = (data: Uint8Array): string => `sha256:${createHash('sha256').update(data).digest('hex')}`

export interface ContextArtifactStore {
  putBytes(input: {
    kind: string
    schemaVersion: number
    data: Uint8Array
    mediaType: string
    classification: Classification
    producer: Producer
    workId?: string
    attemptId?: string
  }): Promise<{ id: string }>
  readBytes(id: string): Promise<Uint8Array>
}

export interface ContextSource {
  artifactId: string
  /** Digest of the raw UTF-8 bytes, not the Artifact envelope ID. */
  rawSha256: string
  rawBytes: number
}

export interface ContextView {
  source: ContextSource
  /** Full means the original is fully visible; compact means JSON was losslessly reserialized. */
  kind: 'full' | 'compact' | 'preview'
  /** True whenever the displayed text cannot replace the raw source as evidence. */
  incomplete: boolean
  text: string
  rawChars: number
  shownRecords?: number
  omittedRecords?: number
}

export interface CaptureContextOptions {
  classification: Classification
  producer: Producer
  workId?: string
  attemptId?: string
  maxChars?: number
}

const DEFAULT_MAX_CHARS = 6000
const MAX_PAGE_CHARS = 24000
const MAX_CAPTURE_CHARS = 100_000_000

function limitOf(value: number | undefined, fallback: number): number {
  const n = value ?? fallback
  if (!Number.isSafeInteger(n) || n < 512 || n > MAX_PAGE_CHARS) throw new RangeError('context character budget must be an integer between 512 and 24000')
  return n
}

function header(source: ContextSource, kind: string): string {
  return `[INCOMPLETE ${kind}; original stored at Artifact ${source.artifactId}; raw SHA-256 ${source.rawSha256}; retrieve full source before using as evidence]\n`
}

function makeView(raw: string, source: ContextSource, maxChars: number): ContextView {
  if (raw.length <= maxChars) return { source, kind: 'full', incomplete: false, text: raw, rawChars: raw.length }

  // Compact JSON retains every JSON value. It does not silently drop null/empty fields.
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    parsed = undefined
  }
  if (parsed !== undefined) {
    const compact = JSON.stringify(parsed)
    if (compact.length <= maxChars) return { source, kind: 'compact', incomplete: false, text: compact, rawChars: raw.length }

    const entries = Array.isArray(parsed) ? parsed : typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) && Array.isArray((parsed as { results?: unknown }).results)
      ? (parsed as { results: unknown[] }).results
      : undefined
    if (entries) {
      const intro = header(source, 'JSON preview') + `Records in source: ${entries.length}. Shown complete records:\n`
      let preview = intro
      let shown = 0
      // Only include complete records; one large record is omitted entirely.
      for (const entry of entries) {
        const line = `${JSON.stringify(entry)}\n`
        const footer = `Omitted records: ${entries.length - shown - 1}\n`
        if (preview.length + line.length + footer.length > maxChars) break
        preview += line
        shown++
      }
      const text = preview + `Omitted records: ${entries.length - shown}\n`
      if (text.length > maxChars) throw new Error('context preview metadata exceeds the budget')
      return { source, kind: 'preview', incomplete: true, text, rawChars: raw.length, shownRecords: shown, omittedRecords: entries.length - shown }
    }
  }

  const intro = header(source, 'text preview')
  let text = intro
  // Keep complete lines only. Never cut a line or UTF-16 surrogate in half.
  for (const line of raw.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    if (text.length + line.length + '[additional lines omitted]\n'.length > maxChars) break
    text += line
  }
  if (text.length === intro.length) text += '[No complete line fits the preview budget]\n'
  else text += '[additional lines omitted]\n'
  if (text.length > maxChars) throw new Error('context preview metadata exceeds the budget')
  return { source, kind: 'preview', incomplete: true, text, rawChars: raw.length }
}

/**
 * Persist the entire result as a file Artifact *before* returning a preview.
 * A storage failure fails closed: no preview is returned without a durable source.
 * Existing DSH Artifact classification and lineage rules stay in charge.
 */
export async function captureContext(store: ContextArtifactStore, raw: string, options: CaptureContextOptions): Promise<ContextView> {
  const maxChars = limitOf(options.maxChars, DEFAULT_MAX_CHARS)
  if (raw.length > MAX_CAPTURE_CHARS) throw new RangeError('context source exceeds the maximum input length')
  const data = Buffer.from(raw, 'utf8')
  if (new TextDecoder('utf-8', { fatal: true }).decode(data) !== raw) throw new TypeError('context contains non-round-trippable UTF-16 text')
  const record = await store.putBytes({
    kind: 'file',
    schemaVersion: 1,
    data,
    mediaType: 'text/plain; charset=utf-8',
    classification: options.classification,
    producer: options.producer,
    ...(options.workId === undefined ? {} : { workId: options.workId }),
    ...(options.attemptId === undefined ? {} : { attemptId: options.attemptId }),
  })
  const source = { artifactId: record.id, rawSha256: sha256(data), rawBytes: data.byteLength }
  return makeView(raw, source, maxChars)
}

export interface ContextPage {
  source: ContextSource
  text: string
  offset: number
  nextOffset: number | null
  totalChars: number
}

/**
 * Re-read and verify the original bytes on every page; a stale/missing/mismatched
 * Artifact fails closed rather than returning text with false provenance.
 * Offsets count Unicode code points, not UTF-8 bytes or UTF-16 units.
 */
export async function readContextPage(store: Pick<ContextArtifactStore, 'readBytes'>, source: ContextSource, offset = 0, length = 6000): Promise<ContextPage> {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new RangeError('context page offset must be a nonnegative integer')
  const pageLength = limitOf(length, 6000)
  const bytes = await store.readBytes(source.artifactId)
  if (bytes.byteLength !== source.rawBytes || sha256(bytes) !== source.rawSha256) throw new Error('context source integrity mismatch')
  // Fail closed on malformed UTF-8 even if the raw digest happens to match.
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const chars = Array.from(raw)
  if (offset > chars.length) throw new RangeError('context page offset exceeds source length')
  const next = Math.min(offset + pageLength, chars.length)
  return {
    source,
    text: chars.slice(offset, next).join(''),
    offset,
    nextOffset: next === chars.length ? null : next,
    totalChars: chars.length,
  }
}
