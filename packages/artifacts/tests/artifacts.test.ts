/** The Artifact store on real DSH storage and attachments, booted in this process on a temporary home. */
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import { boot } from '@deepseek-ai/dsh-app-boot'
import type { ArtifactRecord, Artifacts } from '../src/index.ts'

const profile = resolve(import.meta.dirname, 'cordis.yml')
const home = mkdtempSync(join(tmpdir(), 'system-artifacts-'))
let ctx: Context
let artifacts: Artifacts

async function start(): Promise<void> {
  process.env.DSH_HOME = home
  ctx = await boot('artifacts-test', profile, [])
  const mounted = ctx.get('artifacts')
  assert.ok(mounted, 'the artifacts row provides ctx.artifacts')
  artifacts = mounted
}

const remove = (...chosen: ArtifactRecord[]) => artifacts.remove(chosen.map((artifact) => ({ artifact, rule: 'too old' })))

before(start)
after(async () => {
  await ctx.fiber.dispose()
  rmSync(home, { recursive: true, force: true })
})

test('text put as an Artifact is read back, with its kind, size and where it came from', async () => {
  const stored = await artifacts.putText({ kind: 'task', text: 'Add a test.\n', work: 'w-1' })
  assert.match(stored.id, /^sha256:[0-9a-f]{64}$/)
  assert.equal(stored.kind, 'task')
  assert.equal(stored.bytes, 12)
  assert.deepEqual(
    stored.occurrences.map(({ work, attempt }) => ({ work, attempt })),
    [{ work: 'w-1', attempt: undefined }],
  )
  assert.deepEqual(artifacts.get(stored.id), stored)
  assert.deepEqual(await artifacts.readText(stored.id), { id: stored.id, kind: 'task', bytes: 12, offset: 0, text: 'Add a test.\n', more: false })
})

test('equal text of one kind is one Artifact with an occurrence per producer; another kind is another Artifact', async () => {
  const first = await artifacts.putText({ kind: 'worker-log', text: 'same', work: 'w-1', attempt: 'a-1' })
  const again = await artifacts.putText({ kind: 'worker-log', text: 'same', work: 'w-1', attempt: 'a-1' })
  const elsewhere = await artifacts.putText({ kind: 'worker-log', text: 'same', work: 'w-2', attempt: 'a-9' })
  const other = await artifacts.putText({ kind: 'check-stdout', text: 'same' })
  assert.equal(again.id, first.id)
  assert.equal(elsewhere.id, first.id)
  assert.notEqual(other.id, first.id)
  assert.deepEqual(
    artifacts.get(first.id)!.occurrences.map(({ work, attempt }) => `${work}/${attempt}`),
    ['w-1/a-1', 'w-2/a-9'],
  )
  assert.equal(artifacts.get(first.id)!.createdAt, first.createdAt, 'a later occurrence does not change when the Artifact was created')
})

test('first puts of one text at once keep every producer, also after one that fails, and hold up no other text', async () => {
  const { saveFile } = ctx.attachments
  const texts = ['at once', 'at once', 'at once', 'beside it']
  const allSaved = Promise.withResolvers<void>()
  let saves = 0
  // Every put has stored its bytes before the first one looks for its record; they go on in the order they were asked for.
  ctx.attachments.saveFile = async (input) => {
    const myTurn = allSaved.promise.then(() => {})
    const ref = await saveFile.call(ctx.attachments, input)
    if (++saves === texts.length) allSaved.resolve()
    await myTurn
    return ref
  }
  const written: string[] = []
  const stop = ctx.on('domain/changed', ({ domain, key }) => {
    if (domain === 'system_artifacts') written.push(key)
  })
  // The storage cannot write a bigint, so the first put fails in its turn.
  const works = [1n as unknown as string, 'w-1', 'w-2', 'w-3']
  const [failed, first, second, beside] = await Promise.allSettled(
    texts.map((text, index) => artifacts.putText({ kind: 'worker-log', text, work: works[index]! })),
  ).finally(() => {
    ctx.attachments.saveFile = saveFile
    stop()
  })
  assert.equal(failed!.status, 'rejected')
  assert.ok(first!.status === 'fulfilled' && second!.status === 'fulfilled' && beside!.status === 'fulfilled')
  assert.deepEqual(
    artifacts.get(first!.value.id)!.occurrences.map(({ work }) => work),
    ['w-1', 'w-2'],
  )
  assert.equal(second!.value.createdAt, first!.value.createdAt)
  assert.deepEqual(written, [beside!.value.id, first!.value.id, second!.value.id], 'another text does not wait for the puts of this one')
})

test('a long Artifact is read in parts that never cut a character, each naming the offset of the next', async () => {
  // ก starts with 0xE0, the lowest first byte of three.
  const text = 'aé€ก😀'.repeat(50) + 'end'
  const stored = await artifacts.putText({ kind: 'worker-log', text })
  for (const maxBytes of [7, 1]) {
    let offset = 0
    let joined = ''
    let parts = 0
    for (;;) {
      const part = await artifacts.readText(stored.id, { offset, maxBytes })
      assert.ok(part)
      assert.ok(
        part.text.length > 0 && (Buffer.byteLength(part.text) <= maxBytes || [...part.text].length === 1),
        'a part holds at most maxBytes, or one character that is longer',
      )
      assert.ok(!part.text.includes('�'), 'no character is cut in two')
      assert.equal(part.offset, offset)
      joined += part.text
      parts++
      if (!part.more) {
        assert.equal(part.next, undefined)
        break
      }
      assert.equal(part.next, offset + Buffer.byteLength(part.text))
      offset = part.next!
    }
    assert.equal(joined, text)
    assert.ok(parts > 50)
  }
  assert.deepEqual(await artifacts.readText(stored.id, { offset: stored.bytes + 10 }), {
    id: stored.id,
    kind: 'worker-log',
    bytes: stored.bytes,
    offset: stored.bytes,
    text: '',
    more: false,
  })
})

test('an unknown Artifact is absent, an empty one is stored, and both survive a restart of the store; one whose file was changed is refused', async () => {
  assert.equal(artifacts.get(`sha256:${'0'.repeat(64)}`), undefined)
  assert.equal(await artifacts.readText(`sha256:${'0'.repeat(64)}`), undefined)
  const empty = await artifacts.putText({ kind: 'check-stderr', text: '' })
  // Over 64 kB, so that its file is read in more than one chunk.
  const text = 'kept across a restart'.repeat(4000)
  const kept = await artifacts.putText({ kind: 'task', text })
  await ctx.fiber.dispose()
  await start()
  assert.equal((await artifacts.readText(empty.id))?.text, '')
  assert.equal((await artifacts.readText(kept.id))?.text, text)
  assert.deepEqual(artifacts.get(kept.id), kept)
  // Other text of the same size: only the address of the whole file tells, also when a part is asked for.
  const hex = kept.content.slice(-64)
  const folder = join(home, 'attachments', 'v1', 'files', hex.slice(0, 2), hex)
  const [file, ...others] = readdirSync(folder)
  assert.deepEqual(others, [])
  chmodSync(join(folder, file!), 0o600)
  writeFileSync(join(folder, file!), text.toUpperCase())
  await assert.rejects(artifacts.readText(kept.id, { maxBytes: 4 }), { code: 'ATTACHMENT_CORRUPT' })
})

test('a removed Artifact keeps its record and says why it cannot be read, its bytes are gone unless another has them, and the same text put again is back', async () => {
  const files = () => readdirSync(join(home, 'attachments', 'v1'), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length
  const before = files()
  const log = await artifacts.putText({ kind: 'worker-log', text: 'raw log', work: 'w-1' })
  const shared = await artifacts.putText({ kind: 'worker-log', text: 'shared text', work: 'w-1' })
  const twin = await artifacts.putText({ kind: 'worker-output', text: 'shared text', work: 'w-1' })
  const full = files()
  // A put asked for together with the removal keeps its bytes.
  const [gone, beside] = await Promise.all([
    remove(log, shared, { ...log, id: 'sha256:unknown' }),
    artifacts.putText({ kind: 'worker-prompt', text: 'raw log' }),
  ])
  assert.deepEqual(gone, { removed: [log.id, shared.id], failed: new Map() })
  assert.equal((await artifacts.readText(beside.id))?.text, 'raw log')
  assert.deepEqual((await remove(beside)).removed, [beside.id])
  // One that starts while texts are being deleted waits for the end. The many texts before its own give it time to store its bytes too early.
  const many = await Promise.all(Array.from({ length: 20 }, (_, index) => artifacts.putText({ kind: 'worker-log', text: `text ${index}` })))
  const { fileHostPath } = ctx.attachments
  let during: Promise<ArtifactRecord> | undefined
  ctx.attachments.fileHostPath = (ref) => {
    during ??= artifacts.putText({ kind: 'worker-output', text: 'text 19' })
    return fileHostPath.call(ctx.attachments, ref)
  }
  assert.equal(
    (
      await remove(...many).finally(() => {
        ctx.attachments.fileHostPath = fileHostPath
      })
    ).removed.length,
    20,
  )
  const late = await during!
  assert.equal((await artifacts.readText(late.id))?.text, 'text 19')
  await remove(late)
  assert.equal(files(), full - (full - before) / 2, 'both files of the one text that nothing holds any more are gone')
  assert.deepEqual(artifacts.get(log.id), log)
  assert.equal((await artifacts.readText(twin.id))?.text, 'shared text')
  await ctx.fiber.dispose()
  await start()
  await assert.rejects(artifacts.readText(log.id), /were removed at 2.*: too old/)
  assert.deepEqual(
    [artifacts.removed(log.id)?.rule, artifacts.removed(twin.id), artifacts.list().some(({ id }) => id === log.id)],
    ['too old', undefined, false],
  )
  await artifacts.putText({ kind: 'worker-log', text: 'raw log', work: 'w-2' })
  assert.equal((await artifacts.readText(log.id))?.text, 'raw log')
  assert.equal(artifacts.removed(log.id), undefined)
})

test('a removal that fails is named again and ended by the next one, and an Artifact produced again since it was chosen stays', async () => {
  const [stuck, next, again] = [
    await artifacts.putText({ kind: 'worker-log', text: 'stuck' }),
    await artifacts.putText({ kind: 'worker-log', text: 'next' }),
    await artifacts.putText({ kind: 'worker-log', text: 'again', work: 'w-1' }),
  ]
  const files = (one: ArtifactRecord) =>
    readdirSync(join(home, 'attachments', 'v1'), { recursive: true }).filter((name) => String(name).includes(one.content.slice('sha256:'.length))).length
  const { fileHostPath } = ctx.attachments
  ctx.attachments.fileHostPath = (ref) => (ref.attachmentId === stuck.content ? undefined : fileHostPath.call(ctx.attachments, ref))
  const { removed, failed } = await remove(stuck, next)
  assert.deepEqual([removed, [...failed.keys()]], [[next.id], [stuck.id]])
  assert.match(String(failed.get(stuck.id)), /cannot remove them/)
  ctx.attachments.fileHostPath = fileHostPath
  assert.ok(files(stuck) > 0)
  await assert.rejects(artifacts.readText(stuck.id), /were removed at/)
  assert.deepEqual(
    [stuck, next].map(({ id }) => artifacts.list().some((one) => one.id === id)),
    [true, false],
    'one that cannot go holds up no other',
  )
  assert.deepEqual((await remove()).removed, [stuck.id], 'also when it is not chosen again')
  assert.equal(artifacts.removed(stuck.id)?.rule, 'too old')
  assert.deepEqual(
    [files(stuck), files(next), artifacts.list().some(({ id }) => id === stuck.id), artifacts.removed(stuck.id)?.unfinished],
    [0, 0, false, undefined],
  )
  // The second put has stored its bytes and not yet its record when the removal is asked for.
  const { saveFile } = ctx.attachments
  const [saved, record] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  ctx.attachments.saveFile = async (input) => {
    const ref = await saveFile.call(ctx.attachments, input)
    saved.resolve()
    await record.promise
    return ref
  }
  const putting = artifacts.putText({ kind: 'worker-log', text: 'again', work: 'w-2' })
  await saved.promise
  ctx.attachments.saveFile = saveFile
  const removal = remove(again)
  record.resolve()
  await putting
  assert.deepEqual((await removal).removed, [])
  assert.equal((await artifacts.readText(again.id))?.text, 'again')
})
