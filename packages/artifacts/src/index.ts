/**
 * The `artifacts` row: provides `ctx.artifacts`, the Artifact store. An Artifact is immutable text with a kind; its bytes
 * live in DSH's attachment store, addressed by their content, and its record lives in the storage domain
 * `system_artifacts`, one key per Artifact ID.
 *
 * An ID is the hash of what the Artifact is, so producing equal content again adds an occurrence instead of a second
 * Artifact.
 */
import type { Context } from '@deepseek-ai/cordis'
import { isAttachmentError, type FileAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import { CONTENT_ID_RE, hashDomain } from './canonical.ts'

export { canonicalJson, hashDomain, sha256, type ContentId } from './canonical.ts'

export const name = 'artifacts'
export const inject = ['storageDomain', 'attachments']

const contentId = z.string().regex(CONTENT_ID_RE)

/** Where an Artifact was produced. Equal content produced twice is one Artifact with two occurrences. */
const occurrence = z.object({ work: z.string().optional(), attempt: z.string().optional(), at: z.string() }).strict()

const record = z
  .object({
    id: contentId,
    kind: z.string().min(1),
    /** The bytes, in the attachment store. */
    content: contentId,
    bytes: z.number().int().nonnegative(),
    occurrences: z.array(occurrence).min(1),
    createdAt: z.string(),
  })
  .strict()
export type ArtifactRecord = z.infer<typeof record>

const domainSpec = defineDomain({ name: 'system_artifacts', version: 1, tables: { artifacts: domainTable<string, ArtifactRecord>(record) } })

/** Every Artifact's bytes are stored under this display name, so one bytes object has one alias. */
const BLOB_NAME = 'artifact'
const ID_DOMAIN = 'system.artifact/v1'

export interface PutText {
  kind: string
  text: string
  /** Provenance: the Work and the Attempt that produced it. */
  work?: string
  attempt?: string
}

export interface TextPart {
  id: string
  kind: string
  /** The size of the whole Artifact. */
  bytes: number
  offset: number
  text: string
  more: boolean
  /** The offset of the next part, when there is more. */
  next?: number
}

export interface Artifacts {
  /** Store text as an Artifact. Putting equal text of the same kind again returns the same ID. */
  putText(input: PutText): Promise<ArtifactRecord>
  get(id: string): ArtifactRecord | undefined
  /**
   * Read part of an Artifact as text, from byte `offset`, at most `maxBytes` long. A part never ends inside a character,
   * and one that would be empty for that holds the one character at `offset`, so that reading always moves on.
   * `undefined` when the store holds no such Artifact.
   */
  readText(id: string, range?: { offset?: number; maxBytes?: number }): Promise<TextPart | undefined>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    artifacts: Artifacts
  }
}

/** How many bytes the character has that starts with `byte`. */
const characterBytes = (byte: number): number => (byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1)

/** How many bytes at the end of `data` belong to a character that is cut off there. */
function cutCharacter(data: Buffer): number {
  for (let back = 1; back <= Math.min(4, data.length); back++) {
    const byte = data[data.length - back]!
    if ((byte & 0xc0) === 0x80) continue
    return characterBytes(byte) > back ? back : 0
  }
  return 0
}

export async function apply(ctx: Context): Promise<void> {
  const attachments = ctx.attachments
  const domain = await ctx.storageDomain.open(domainSpec)
  const close = () =>
    domain.close().catch((error: unknown) => {
      process.stderr.write(`artifacts: closing the store failed: ${error instanceof Error ? error.message : String(error)}\n`)
    })
  // A dispose requested during the open has already disabled new effects on this fiber.
  if (ctx.fiber.uid === null) return close()
  ctx.effect(() => close, 'system_artifacts domain')
  const table = domain.table('artifacts')
  const ref = (stored: ArtifactRecord) => ({ attachmentId: stored.content, name: BLOB_NAME, bytes: stored.bytes }) as unknown as FileAttachmentRef

  const artifacts: Artifacts = {
    async putText({ kind, text, work, attempt }) {
      if (!kind) throw new TypeError('an Artifact needs a kind')
      const saved = await attachments.saveFile({ data: Buffer.from(text, 'utf8'), name: BLOB_NAME })
      const content = saved.attachmentId as string
      const id = hashDomain(ID_DOMAIN, { kind, content })
      const at = new Date().toISOString()
      const seen = { ...(work === undefined ? {} : { work }), ...(attempt === undefined ? {} : { attempt }), at }
      if (!table.get(id)) {
        await table.put(id, { id, kind, content, bytes: saved.bytes, occurrences: [seen], createdAt: at })
        return table.get(id)!
      }
      return table.update(id, (current) =>
        current.occurrences.some((known) => known.work === work && known.attempt === attempt) ? current : { ...current, occurrences: [...current.occurrences, seen] },
      )
    },

    get: (id) => table.get(id),

    async readText(id, range = {}) {
      const stored = table.get(id)
      if (!stored) return undefined
      const offset = Math.min(range.offset ?? 0, stored.bytes)
      const end = Math.min(offset + (range.maxBytes ?? stored.bytes), stored.bytes)
      // Room for one whole character, however few bytes were asked for.
      const readTo = Math.max(end, offset + 4)
      const chunks: Buffer[] = []
      let position = 0
      try {
        // The attachment store verifies the whole object against its address, so it is read to the end.
        for await (const chunk of attachments.readFileStream(ref(stored))) {
          const from = Math.max(offset - position, 0)
          const to = Math.min(readTo - position, chunk.length)
          if (from < to) chunks.push(Buffer.from(chunk.subarray(from, to)))
          position += chunk.length
        }
      } catch (error) {
        if (isAttachmentError(error) && error.code === 'ATTACHMENT_NOT_FOUND') throw new Error(`the bytes of Artifact ${id} are missing from the attachment store`)
        throw error
      }
      const read = Buffer.concat(chunks)
      let data = read.subarray(0, end - offset)
      // A part that stops before the end of the Artifact gives up the character it would have cut in two.
      if (end < stored.bytes) data = data.subarray(0, data.length - cutCharacter(data))
      if (data.length === 0 && read.length > 0) data = read.subarray(0, characterBytes(read[0]!))
      const next = offset + data.length
      const more = next < stored.bytes
      return { id, kind: stored.kind, bytes: stored.bytes, offset, text: data.toString('utf8'), more, ...(more ? { next } : {}) }
    },
  }
  ctx.provide('artifacts', artifacts)
}
