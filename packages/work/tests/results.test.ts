/** The answer of an `investigate` Work as a file in the folder that `results` of its workspace names, on the Host of [work-host.ts](support/work-host.ts). */
import assert from 'node:assert/strict'
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { beforeEach, test } from 'node:test'
import type { WorkView } from '@system/api'
import { status } from '../../host/src/status.ts'
import type { Client } from '../src/index.ts'
import type { WorkRecord } from '../src/record.ts'
import {
  behave,
  CHECK,
  ctx,
  failWrites,
  finished,
  home,
  refused,
  registerLogin,
  registerWorker,
  repository,
  scratch,
  soon,
  start,
  work,
} from './support/work-host.ts'

const read = join(scratch, 'read')
let folder: string
beforeEach(async () => {
  if (!existsSync(read)) await repository(read)
  folder = join(mkdtempSync(join(scratch, 'operator-')), 'answers')
  mkdirSync(folder)
  await host()
})

async function host(results: string | undefined = folder): Promise<void> {
  await ctx.fiber.dispose()
  await start(
    undefined,
    [{ path: read, name: 'Read', check: CHECK, ...(results === '' ? {} : { results }) }],
    false,
    undefined,
    'reader/1',
    ['investigate.report'],
    false,
  )
  registerLogin('login/1', () => [LOGIN])
  work.rowsMounted()
}

const LOGIN = 'made-up-login-value-1234567890'
const task = { goal: 'Read files', decides: 'Choose a course', evidence: 'A passage' }
const ask = async (title: string, over: object = {}, client?: Client) =>
  (await work.submit({ workflow: 'investigate', project: 'Read', task: { ...task, title }, ...over }, client)).work
const says = (text: string) => {
  behave.worker = async () => ({ status: 'succeeded', text })
}
/** The Work once a try is recorded and has ended. */
const tried = async (id: string, tries = 1): Promise<WorkView> => {
  assert.equal((await finished(id)).status, 'succeeded')
  const ended = await soon(
    () => work.facts().works.find(({ view, publishing }) => view.id === id && !publishing && (view.publication?.attempts.length ?? 0) >= tries) ?? false,
  )
  assert.ok(ended, `a try is recorded: ${JSON.stringify(work.show(id))}`)
  return work.show(id)!
}
const recordOf = (id: string) => ctx.storageDomain.get('system_work')!.table('work').get(id) as WorkRecord
const dayOf = (id: string) =>
  recordOf(id)
    .events.findLast((event) => event.type === 'terminal')!
    .at.slice(0, 10)
const text = (name: string) => readFileSync(join(folder, name), 'utf8')

test('the answer is one file named by the day and the title, whatever the title holds, and nothing is made outside the folder', async () => {
  const cases = [
    ['A question', 'A question'],
    ['a/b', 'a-b'],
    ['a\\b', 'a-b'],
    ['Why: this', 'Why- this'],
    ['.hidden', 'hidden'],
    ['..', 'untitled'],
    ['../../outside', '-..-outside'],
    ['/etc/passwd', '-etc-passwd'],
    ['tab\tbell\u0007nul\0end', 'tab-bell-nul-end'],
    // Written with a combining accent, as macOS may give it, and named with the one letter.
    ['Ghi chu\u0301 東京 🌸', 'Ghi ch\u00fa 東京 🌸'],
    // A name has 255 bytes, and the longest one also holds the day and the ID of a Work.
    ['x'.repeat(5000), 'x'.repeat(200)],
    ['🌸'.repeat(300), '🌸'.repeat(50)],
  ] as const
  for (const [title, name] of cases) {
    says(`The answer to ${title}\n`)
    const id = await ask(title)
    const { publication } = await tried(id)
    const file = `${dayOf(id)} ${name}.md`
    assert.deepEqual([publication!.file, publication!.attempts.map(({ outcome }) => outcome)], [join(folder, file), ['opened']], title)
    assert.deepEqual(readdirSync(folder), [file])
    assert.equal(text(file), `The answer to ${title}\n`)
    // With the ID the name still fits.
    const second = await ask(title, { key: `second ${title}` })
    await tried(second)
    // One that ended on the next day finds the name without the ID free.
    const other = dayOf(second) === dayOf(id) ? `${name} ${second}` : name
    assert.deepEqual(readdirSync(folder).sort(), [file, `${dayOf(second)} ${other}.md`].sort())
    for (const made of readdirSync(folder)) rmSync(join(folder, made))
  }
  assert.deepEqual(readdirSync(join(folder, '..')), ['answers'])
})

test('a file that is there keeps its bytes and time, and Works of one title that end together each leave theirs', async () => {
  says('The same answer')
  // The name has the day on which the Work ended, so it is taken once that is recorded: the folder is away until then.
  const away = `${folder}-away`
  renameSync(folder, away)
  const [taken, linked, full] = [await ask('Taken'), await ask('Link'), await ask('Full')]
  for (const id of [taken, linked, full]) assert.match((await tried(id)).publication!.reason!, /ENOENT/)
  renameSync(away, folder)
  const own = `${dayOf(taken)} Taken.md`
  writeFileSync(join(folder, own), 'Mine')
  symlinkSync(join(folder, '..', 'nowhere'), join(folder, `${dayOf(linked)} Link.md`))
  const before = lstatSync(join(folder, own), { bigint: true })
  assert.equal((await work.publish(taken)).publication!.file, join(folder, `${dayOf(taken)} Taken ${taken}.md`))
  const after = lstatSync(join(folder, own), { bigint: true })
  assert.deepEqual([text(own), after.mtimeNs, after.ctimeNs, after.ino], ['Mine', before.mtimeNs, before.ctimeNs, before.ino])
  assert.equal((await work.publish(linked)).publication!.file, join(folder, `${dayOf(linked)} Link ${linked}.md`))
  assert.equal(existsSync(join(folder, '..', 'nowhere')), false, 'nothing is written through a link')

  // Both answers are held until both are asked for, so both Works end in one turn.
  let go = () => {}
  const gate = new Promise<void>((done) => (go = done))
  behave.worker = async () => (await gate, { status: 'succeeded', text: 'The same answer' })
  const extra = registerWorker('reader/2', ['investigate.report'])
  const both = await Promise.all([ask('Twin', { key: 'twin 1' }), ask('Twin', { key: 'twin 2' })])
  go()
  const files = await Promise.all(both.map(async (id) => (await tried(id)).publication!.file!))
  extra()
  assert.equal(new Set(files).size, 2)
  assert.ok(files.includes(join(folder, `${dayOf(both[0]!)} Twin.md`)))
  for (const file of files) assert.equal(readFileSync(file, 'utf8'), 'The same answer')
  assert.deepEqual(
    readdirSync(folder).filter((name) => name.startsWith('.')),
    [],
  )
  // Both names taken: neither is written over, and the try says so.
  const taking = [`${dayOf(full)} Full.md`, `${dayOf(full)} Full ${full}.md`]
  for (const name of taking) writeFileSync(join(folder, name), 'Mine')
  const there = readdirSync(folder)
  assert.match((await work.publish(full)).publication!.reason!, /^each name for the file is taken/)
  assert.deepEqual([taking.map(text), readdirSync(folder)], [['Mine', 'Mine'], there])
})

test('a Host killed around the record of the file leaves one file in the folder of the admission, and a recorded one is never written again', async (t) => {
  says('The answer')
  const aside = join(folder, '..', 'aside')
  mkdirSync(aside)
  // An earlier Work has its file in the folder, and its record says so: each start looks for hidden names there.
  const early = await ask('Earlier')
  await tried(early)
  const beside = `${dayOf(early)} Earlier.md`
  const failures = { published: 1_000_000 }
  failWrites(t, failures)
  const id = await ask('Killed')
  await finished(id)
  const name = `${dayOf(id)} Killed.md`
  assert.ok(await soon(() => existsSync(join(folder, name))))
  assert.equal(work.show(id)!.publication, undefined, 'written, and not recorded')
  // What a kill leaves here: each entry of the folder, kept as the same file.
  const left = readdirSync(folder)
  for (const entry of left) linkSync(join(folder, entry), join(aside, entry))
  failures.published = 0
  await tried(id)
  const recorded = recordOf(id)
  const killed = async (entries: string[], record: WorkRecord) => {
    await ctx.fiber.dispose()
    rmSync(folder, { recursive: true })
    mkdirSync(folder)
    for (const entry of entries) linkSync(join(aside, entry), join(folder, entry))
    // The Host opens the ledger with the record as the kill left it, before it looks at what is to be published.
    await start(undefined, [{ path: read, name: 'Read', check: CHECK, results: folder }], false, undefined, 'reader/1', ['investigate.report'], false)
    await ctx.storageDomain
      .get('system_work')!
      .table('work')
      .put(id, record as never)
    work.rowsMounted()
  }
  const unrecorded = { ...recorded, events: recorded.events.filter((event) => event.type !== 'published') } as WorkRecord

  await killed(left, unrecorded)
  const { publication } = await tried(id)
  assert.deepEqual([publication!.file, publication!.attempts.map(({ outcome }) => outcome)], [join(folder, name), ['found']])
  assert.deepEqual(readdirSync(folder).sort(), [beside, name].sort())

  // The person moved it before the next start: it is the one beside the folder.
  await killed(
    left.filter((entry) => entry !== name),
    unrecorded,
  )
  await tried(id)
  assert.deepEqual(readdirSync(folder), [beside], 'it was put there, and is elsewhere now')

  // Killed while it wrote: what is halfway has no visible name, and the next Host makes the file whole.
  const hidden = left.filter((entry) => entry !== name && entry !== beside)
  assert.equal(hidden.length, 1)
  rmSync(join(aside, name))
  rmSync(join(aside, hidden[0]!))
  writeFileSync(join(aside, 'part'), 'The an')
  await ctx.fiber.dispose()
  rmSync(folder, { recursive: true })
  mkdirSync(folder)
  renameSync(join(aside, 'part'), join(folder, hidden[0]!))
  // The settings name another folder by now, and the Work keeps the one of its admission.
  const elsewhere = join(folder, '..', 'elsewhere')
  mkdirSync(elsewhere)
  await start(undefined, [{ path: read, name: 'Read', check: CHECK, results: elsewhere }], false, undefined, 'reader/1', ['investigate.report'], false)
  await ctx.storageDomain
    .get('system_work')!
    .table('work')
    .put(id, unrecorded as never)
  work.rowsMounted()
  assert.equal((await tried(id)).publication!.file, join(folder, name))
  assert.deepEqual([readdirSync(folder), text(name), readdirSync(elsewhere)], [[name], 'The answer', []])

  // Killed right after the record: the next start takes away what only the Host made, and writes nothing again.
  for (const change of [
    () => writeFileSync(join(folder, name), 'Edited'),
    () => renameSync(join(folder, name), join(folder, 'mine.md')),
    () => rmSync(join(folder, 'mine.md')),
  ]) {
    change()
    const there = readdirSync(folder)
    writeFileSync(join(folder, hidden[0]!), 'The answer')
    await host()
    assert.ok(await soon(() => !existsSync(join(folder, hidden[0]!)), 20), 'the hidden file goes')
    const view = await work.publish(id)
    assert.equal(view.publication!.attempts.length, 1)
    assert.deepEqual(readdirSync(folder), there)
    if (there.includes(name)) assert.equal(text(name), 'Edited')
  }
})

test('a folder that cannot take the file is a failed try with its cause, and a later one succeeds; an answer or title with a login value is not written', async () => {
  const answering = {
    home,
    root: home,
    readiness: { ready: true, rows: [] },
    sandbox: {},
    settings: { pendingRestart: [] },
    schedules: [],
    work,
    tasks: { lists: () => new Map(), knows: () => false },
  }
  const mend = () => {
    chmodSync(folder, 0o755)
    rmSync(folder, { recursive: true })
    mkdirSync(folder)
  }
  says('The answer')
  for (const [title, spoil, cause] of [
    ['Missing', () => rmSync(folder, { recursive: true }), /ENOENT/],
    ['A file', () => (rmSync(folder, { recursive: true }), writeFileSync(folder, 'Mine')), /ENOTDIR/],
    ['Closed', () => chmodSync(folder, 0o555), /EACCES/],
    ['In the home', () => (rmSync(folder, { recursive: true }), symlinkSync(home, folder)), /in the Host home/],
  ] as const) {
    spoil()
    const id = await ask(title)
    const view = await tried(id)
    assert.equal(view.publication!.attempts.at(-1)!.outcome, 'failed')
    assert.match(view.publication!.reason!, cause)
    assert.ok(view.publication!.reason!.includes(folder), view.publication!.reason)
    if (title === 'Missing') assert.equal(existsSync(folder), false, 'the Host makes no folder')
    const { ended } = await status(answering, 24)
    const shown = ended.latest.items.find((one) => one.id === id)!
    assert.equal(shown.status, 'not-published')
    assert.match(shown.reason!, cause)
    assert.ok(ended.failures.items.some((group) => group.class === 'not-published' && group.works.items.includes(id)))
    if (statSync(folder, { throwIfNoEntry: false })?.isDirectory() && title === 'Closed') assert.deepEqual(readdirSync(folder), [])
    if (lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() === false) rmSync(folder)
    if (!existsSync(folder)) mkdirSync(folder)
    mend()
    const mended = await work.publish(id)
    assert.deepEqual([mended.publication!.file, mended.publication!.reason], [join(folder, `${dayOf(id)} ${title}.md`), undefined])
    assert.deepEqual(readdirSync(folder), [`${dayOf(id)} ${title}.md`])
    mend()
  }

  for (const [title, answer, place] of [
    ['Told', `It is ${LOGIN}.`, 'the answer'],
    [`About ${LOGIN}`, 'The answer', 'the title'],
  ] as const) {
    says(answer)
    const { publication } = await tried(await ask(title))
    assert.equal(publication!.reason, `${place} holds a credential of Worker login/1; replace that credential before publishing`)
    assert.deepEqual(readdirSync(folder), [])
  }
})

test('only a Work of `investigate` of this machine that is no replay, of a workspace with `results`, leaves a file', async (t) => {
  says('The answer')
  t.after(registerWorker('idea/1', ['brainstorm.idea', 'brainstorm.synthesis']))
  const machine = await ask('Elsewhere', {}, { machine: { name: 'laptop', works: 3 }, place: () => () => undefined })
  assert.equal(work.show(machine)!.submittedFrom, 'laptop')
  const replay = await ask('Replayed', { replay: 'again' })
  const idea = await ask('Idea', { workflow: 'brainstorm', task: { title: 'Idea', goal: 'One' } })
  const none = [machine, replay, idea]
  for (const id of none) assert.equal((await finished(id)).status, 'succeeded')
  // Asked for after them: by its end theirs would have been written.
  const own = await ask('Own', {}, { place: () => () => undefined })
  await tried(own)
  assert.deepEqual(readdirSync(folder), [`${dayOf(own)} Own.md`])
  for (const id of none) {
    assert.equal(work.show(id)!.publication, undefined)
    await assert.rejects(work.publish(id), refused(/./))
  }
  await host('')
  says('The answer')
  const without = await ask('Without')
  await finished(without)
  assert.equal(work.facts().works.find(({ view }) => view.id === without)!.publishing, false)
  assert.equal(work.show(without)!.publication, undefined)
  // A Work that failed has no answer to put there.
  await host()
  behave.worker = async () => ({ status: 'failed', reason: 'no' })
  const failed = await ask('Failed')
  assert.equal((await finished(failed)).status, 'failed')
  await assert.rejects(work.publish(failed), refused(/succeeded/))
  assert.equal(readdirSync(folder).length, 1)
})
