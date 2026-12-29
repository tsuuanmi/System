/**
 * The `artifacts` row: provides `ctx.artifacts`, the Artifact store. An Artifact is immutable text with a kind; its bytes
 * live in DSH's attachment store, addressed by their content, and its record lives in the storage domain
 * `system_artifacts`, one key per Artifact ID.
 *
 * An ID is the hash of what the Artifact is, so producing equal content again adds an occurrence instead of a second
 * Artifact.
 *
 * The bytes of an Artifact can be removed; its record stays. What was removed, when and by which rule is in a storage
 * domain of its own, `system_artifacts_removed`, so that a release that knows nothing of it still opens the store.
 */
import { rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { isAttachmentError, type FileAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import { CONTENT_ID_RE, hashDomain } from './canonical.ts'

export { canonicalJson, hashDomain } from './canonical.ts'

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

const removal = z
  .object({
    id: contentId,
    at: z.string(),
    rule: z.string().min(1),
    /** Set from before the files are deleted until they are gone. */
    unfinished: z.literal(true).optional(),
  })
  .strict()
export type Removal = z.infer<typeof removal>
const removedSpec = defineDomain({ name: 'system_artifacts_removed', version: 1, tables: { removed: domainTable<string, Removal>(removal) } })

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
  /** Every record whose bytes are kept, and each whose removal began and did not end. */
  list(): ArtifactRecord[]
  /** When and by which rule the bytes of an Artifact were removed; `undefined` for one that is kept or not known. */
  removed(id: string): Removal | undefined
  /**
   * Remove the bytes of these Artifacts, given as they were chosen, for good, and say which are gone. Each
   * record stays, marked with the rule. Bytes that a kept Artifact also has stay, and so does an Artifact that was
   * produced again since it was chosen. A text that cannot be deleted holds up no other and is
   * in `failed` with its error. Any call also ends the removals that a failure or a stop broke off, each under its own rule.
   */
  remove(chosen: readonly { artifact: ArtifactRecord; rule: string }[]): Promise<{ removed: string[]; failed: Map<string, unknown> }>
  /**
   * Read part of an Artifact as text, from byte `offset`, at most `maxBytes` long. A part never ends inside a character,
   * and one that would be empty for that holds the one character at `offset`, so that reading always moves on.
   * `undefined` when the store holds no such Artifact; one whose bytes were removed is an error that says so.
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
  /** Open one domain for as long as the row is mounted; `undefined` when the row was disposed meanwhile. */
  const opened = async <S extends Parameters<typeof ctx.storageDomain.open>[0]>(spec: S) => {
    const domain = await ctx.storageDomain.open(spec)
    const close = () =>
      domain.close().catch((error: unknown) => {
        process.stderr.write(`artifacts: closing the store failed: ${error instanceof Error ? error.message : String(error)}\n`)
      })
    // A dispose requested during the open has already disabled new effects on this fiber.
    if (ctx.fiber.uid === null) return void (await close())
    ctx.effect(() => close, `${spec.name} domain`)
    return domain
  }
  const domain = await opened(domainSpec)
  const removals = domain && (await opened(removedSpec))
  if (!domain || !removals) return
  const removed = removals.table('removed')
  const table = domain.table('artifacts')
  const ref = (stored: ArtifactRecord) => ({ attachmentId: stored.content, name: BLOB_NAME, bytes: stored.bytes }) as unknown as FileAttachmentRef

  // Putting stores the bytes before the record that names them, so a removal between the two would take them away.
  const puts = new Set<Promise<unknown>>()
  let removing: Promise<unknown> = Promise.resolve()
  let waiting = 0

  /**
   * The last put asked for of each ID. The storage shows a write only once it is done, so a put looks for its record
   * after the puts of the same ID before it; one that failed holds up none.
   */
  const turns = new Map<string, Promise<unknown>>()
  const inTurn = <T>(id: string, run: () => Promise<T>): Promise<T> => {
    const turn = (turns.get(id) ?? Promise.resolve()).then(run, run)
    turns.set(id, turn)
    return turn.finally(() => {
      if (turns.get(id) === turn) turns.delete(id)
    })
  }

  const store = async ({ kind, text, work, attempt }: PutText): Promise<ArtifactRecord> => {
    const saved = await attachments.saveFile({ data: Buffer.from(text, 'utf8'), name: BLOB_NAME })
    const content = saved.attachmentId as string
    const id = hashDomain(ID_DOMAIN, { kind, content })
    const at = new Date().toISOString()
    const seen = { ...(work === undefined ? {} : { work }), ...(attempt === undefined ? {} : { attempt }), at }
    return inTurn(id, async () => {
      if (removed.get(id)) await removed.delete(id)
      if (!table.get(id)) {
        await table.put(id, { id, kind, content, bytes: saved.bytes, occurrences: [seen], createdAt: at })
        return table.get(id)!
      }
      return table.update(id, (current) =>
        current.occurrences.some((known) => known.work === work && known.attempt === attempt)
          ? current
          : { ...current, occurrences: [...current.occurrences, seen] },
      )
    })
  }

  const take = async (chosen: Parameters<Artifacts['remove']>[0]): ReturnType<Artifacts['remove']> => {
    await Promise.allSettled(puts)
    const at = new Date().toISOString()
    const begun = [...removed.entries()].flatMap(([id, { unfinished }]) => (unfinished ? [[id, table.get(id)!] as const] : []))
    const taken = new Map([
      ...begun,
      ...chosen.flatMap(({ artifact: { id, occurrences } }) => {
        const now = table.get(id)
        const mark = removed.get(id)
        return !now || (mark && !mark.unfinished) || now.occurrences.length !== occurrences.length ? [] : [[id, now] as const]
      }),
    ])
    const kept = new Set([...table.entries()].flatMap(([id, { content }]) => (taken.has(id) || removed.get(id) ? [] : content)))
    const rules = new Map(chosen.map(({ artifact, rule }) => [artifact.id, rule]))
    const mark = (id: string): Removal => {
      const { unfinished: _unfinished, ...known } = removed.get(id) ?? { id, at, rule: rules.get(id)! }
      return known
    }
    const failed = new Map<string, unknown>()
    const removeText = async (content: string, all: readonly ArtifactRecord[]) => {
      if (!kept.has(content)) {
        // Marked first: a stop in between never leaves a record that says its bytes are there when they are not.
        for (const { id } of all) await removed.put(id, { ...mark(id), unfinished: true })
        // DSH's store has no removal: it keeps an object and, hard-linked to it, the file under its display name.
        const hex = content.slice('sha256:'.length)
        const path = attachments.fileHostPath(ref(all[0]!))
        if (path === undefined) throw new Error('the attachment store keeps its files where this Host cannot remove them')
        await rm(dirname(path), { recursive: true, force: true })
        await rm(join(dirname(path), '..', '..', '..', 'file-objects', hex.slice(0, 2), hex), { force: true })
      }
      for (const { id } of all) await removed.put(id, mark(id))
    }
    for (const [content, all] of Map.groupBy(taken.values(), (one) => one.content))
      await removeText(content, all).catch((error: unknown) => {
        for (const { id } of all) failed.set(id, error)
      })
    return { removed: [...taken.keys()].filter((id) => !failed.has(id)), failed }
  }

  const artifacts: Artifacts = {
    async putText(input) {
      if (!input.kind) throw new TypeError('an Artifact needs a kind')
      while (waiting > 0) await removing
      const put = store(input)
      puts.add(put)
      return put.finally(() => puts.delete(put))
    },

    list: () => [...table.entries()].flatMap(([id, one]) => (removed.get(id) && !removed.get(id)!.unfinished ? [] : one)),
    removed: (id) => removed.get(id),

    remove(chosen) {
      waiting++
      const removal = removing.then(() => take(chosen)).finally(() => waiting--)
      removing = removal.catch(() => {})
      return removal
    },

    get: (id) => table.get(id),

    async readText(id, range = {}) {
      const stored = table.get(id)
      if (!stored) return undefined
      const gone = removed.get(id)
      if (gone) throw new Error(`the bytes of Artifact ${id} (${stored.kind}) were removed at ${gone.at}: ${gone.rule}`)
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
        if (isAttachmentError(error) && error.code === 'ATTACHMENT_NOT_FOUND')
          throw new Error(`the bytes of Artifact ${id} are missing from the attachment store`)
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
