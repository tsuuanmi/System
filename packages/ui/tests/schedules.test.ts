/** The dashboard's edits of the Schedules: what they leave in the settings and beside them, and who may ask for one. */
import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { test, type TestContext } from 'node:test'
import { createSchedules } from '../src/schedules.ts'
import { answered, ask, linux, LOGIN, nowhere, READER, refusals, served, WRITER } from './support/press.ts'

const UI = join(import.meta.dirname, '..', 'bin', 'ui.ts')

const SETTINGS = `# Mine, see a@example.com
- id: work
  config:
    workspaces: []   # none yet

- id: schedule
  config:
    schedules:
      # The daily look.
      - name: daily-look
        project: System
        workflow: research
        at: '*-*-* 08:00:00'   # in the morning
        tier: standard

      # Often.
      - name: often
        project: shop
        workflow: research
        at: "*:0/15"
        reports: 4   # few
          # and a note under it
      - { name: braces, project: shop, workflow: sort, at: daily }
- id: ui
  config: {}
`

const ENTRY = (name: string, more = '') => `      - name: ${name}\n        project: p\n        workflow: research\n        at: daily\n${more}`
const LIST = '- id: schedule\n  config:\n    schedules:\n'

/** A home of its own with these settings. The calendar answers as systemd does, and takes a text that says "wrong" as one it cannot read. */
function site(t: TestContext, settings = SETTINGS, step?: (name: string) => void) {
  const home = mkdtempSync(join(tmpdir(), 'system-ui-s-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const file = join(home, 'cordis.patch.yml')
  writeFileSync(file, settings)
  const aside = join(home, 'ui', 'schedules-aside.yml')
  const asked: string[] = []
  const calendar = async (at: string) => {
    asked.push(at)
    if (at.includes('wrong')) throw new Error('systemd-analyze calendar: Failed to parse calendar specification')
    if (at.includes('never')) return 'Next elapse: never\n'
    return 'Next elapse: Thu 2026-01-15 09:00:00 UTC\nIter. #2: Fri 2026-01-16 09:00:00 UTC\nIteration #3: Sat 2026-01-17 09:00:00 UTC\n'
  }
  const hooks = { step }
  const schedules = createSchedules(home, { calendar, now: () => Date.parse('2026-01-15T08:00:00Z'), step: (name) => hooks.step?.(name) })
  return { home, file, aside, asked, hooks, schedules, text: () => readFileSync(file, 'utf8') }
}

const idOf = (schedules: ReturnType<typeof createSchedules>, name: string) => schedules.view().aside.find((one: any) => one.name === name)!.id
const names = (schedules: ReturnType<typeof createSchedules>) => [
  schedules.view().entries.map((one: any) => one.name),
  schedules.view().aside.map((one: any) => `${one.name} ${one.as}`),
]

test('a change of at and reports rewrites those values alone, in every form of an entry, and loses no comment', async (t) => {
  const open = (LIST + ENTRY('a')).slice(0, -1)
  for (const [what, settings, changes, expected] of [
    [
      'each form',
      SETTINGS,
      [
        ['daily-look', '*-*-* 0/3:00:00', 1],
        ['often', '*:0/30', null],
        ['braces', 'hourly'],
      ],
      SETTINGS.replace("'*-*-* 08:00:00'", "'*-*-* 0/3:00:00'")
        .replace('        tier: standard\n', '        tier: standard\n        reports: 1\n')
        .replace('"*:0/15"', '"*:0/30"')
        .replace('        reports: 4   # few\n', '')
        .replace('at: daily }', 'at: "hourly" }'),
    ],
    ['no end of line at the end', open, [['a', 'daily', 3]], `${open}\n        reports: 3`],
    [
      'a comment beside the first field',
      `${LIST}      - reports: 4   # few\n        # About the name.\n        name: a\n        workflow: research\n        at: daily\n`,
      [['a', 'daily', null]],
      `${LIST}      - # few\n        # About the name.\n        name: a\n        workflow: research\n        at: daily\n`,
    ],
    [
      'the first field in braces',
      `${LIST}      - { reports: 4, name: a, workflow: research, at: daily }\n`,
      [['a', 'daily', null]],
      `${LIST}      - { name: a, workflow: research, at: daily }\n`,
    ],
  ] as const) {
    const { schedules, text } = site(t, settings)
    for (const [name, at, reports] of changes) await schedules.change(name, at, reports)
    assert.equal(text(), expected, what)
  }
})

test('a paused Schedule tells the time the Host stored for it, only where the Host would fire it then', async (t) => {
  const { home, schedules } = site(t)
  const state = (text: string) => writeFileSync(join(home, 'schedules', 'often.json'), text)
  const due = () => (schedules.view().aside[0] as { due?: string }).due
  mkdirSync(join(home, 'schedules'))
  state(JSON.stringify({ next: 1, at: '*:0/15', nextAt: '2026-01-15T07:45:00.000Z' }))
  schedules.setAside('often', 'paused')
  assert.equal(due(), '2026-01-15T07:45:00.000Z')
  // Under another expression the Host asks the calendar anew.
  for (const text of [
    JSON.stringify({ next: 1, at: 'daily', nextAt: '2026-01-15T07:45:00.000Z' }),
    JSON.stringify({ next: 1, at: '*:0/15' }),
    JSON.stringify({ next: 1, at: '*:0/15', nextAt: 'soon' }),
    'null',
    '{',
  ]) {
    state(text)
    assert.equal(due(), undefined, text)
    assert.equal(schedules.view().failed, undefined)
  }
  // A state the Host refuses has no `next`: the Host does not serve the Schedule.
  state(JSON.stringify({ at: '*:0/15', nextAt: '2026-01-15T07:45:00.000Z' }))
  assert.equal(due(), undefined)
  // A request still pending is sent as the Schedule is taken up, and a failed last Work is asked again.
  const told = (more: object) => {
    state(JSON.stringify({ next: 1, at: '*:0/15', ...more }))
    const { pending, retry } = schedules.view().aside[0] as { pending?: true; retry?: true }
    return [pending, retry]
  }
  const request = { project: 'shop' }
  const last = { firing: 0, request, retry: false, work: 'w-0000000000000001' }
  assert.deepEqual(told({ pending: { firing: 1, request, retry: false } }), [true, undefined])
  assert.deepEqual(told({ pending: { firing: 1, request: { project: 'library' }, retry: false } }), [undefined, undefined])
  assert.deepEqual(told({ last }), [undefined, true])
  for (const more of [
    { last, settledFiring: 0 },
    { last: { ...last, retry: true } },
    { last: { ...last, retryAsked: true } },
    { last: { ...last, request: { project: 'library' } } },
  ])
    assert.deepEqual(told(more), [undefined, undefined], JSON.stringify(more))
  // A stored time that the pending request was made for is dropped as it is answered, so it is not told.
  const nextAt = '2026-01-15T07:45:00.000Z'
  for (const [pending, told] of [
    [{ due: nextAt, retry: false }, undefined],
    [{ due: '2026-01-15T07:30:00.000Z', retry: false }, nextAt],
    [{ due: nextAt, retry: true }, nextAt],
  ] as const) {
    state(JSON.stringify({ next: 1, at: '*:0/15', nextAt, pending: { firing: 1, request, ...pending } }))
    assert.equal(due(), told, JSON.stringify(pending))
  }
  rmSync(join(home, 'schedules', 'often.json'))
  assert.equal(due(), undefined)
  // Put back, a deleted Schedule fires by the same rule.
  schedules.restore(idOf(schedules, 'often'))
  state(JSON.stringify({ next: 1, at: '*:0/15', nextAt: '2026-01-15T07:45:00.000Z', last }))
  schedules.setAside('often', 'deleted')
  assert.deepEqual([due(), (schedules.view().aside[0] as { retry?: true }).retry], ['2026-01-15T07:45:00.000Z', true])
})

test('a change is refused before a write where at is not valid or never elapses, or the entry is no longer as the dialog showed it; a check gives the next three times', async (t) => {
  const { schedules, text, asked } = site(t)
  assert.deepEqual(await schedules.check('daily'), ['2026-01-15T09:00:00.000Z', '2026-01-16T09:00:00.000Z', '2026-01-17T09:00:00.000Z'])
  for (const [at, why] of [
    ['wrong', /Failed to parse/],
    ['never', /never elapses/],
    ['--help', /not a calendar expression/],
    ['a\nb', /not a calendar expression/],
    ['x'.repeat(201), /not a calendar expression/],
    [7, /not a calendar expression/],
  ] as const) {
    await assert.rejects(schedules.change('often', at), why, `a change to ${at}`)
    await assert.rejects(schedules.check(at), why, `a check of ${at}`)
  }
  assert.ok(!asked.includes('--help'), 'an option is not given to the calendar')
  for (const [name, reports, why] of [
    ['often', 0, /from 1 to 100/],
    ['often', 101, /from 1 to 100/],
    ['often', 2.5, /whole number/],
    ['often', '3', /whole number/],
    ['braces', 3, /only a research/],
  ] as const)
    await assert.rejects(schedules.change(name, 'daily', reports), why, `${reports} reports of ${name}`)
  await assert.rejects(schedules.change('none', 'daily'), /no Schedule of this name/, 'a change of none')
  for (const was of [{ at: '*:0/30', reports: 4 }, { at: '*:0/15' }])
    await assert.rejects(schedules.change('often', 'hourly', 4, was), /changed in the settings since the page read what this dialog shows/, JSON.stringify(was))
  assert.equal(text(), SETTINGS, 'a refused change writes nothing')
  await schedules.change('often', 'hourly', 4, { at: '*:0/15', reports: 4 })
  await schedules.change('braces', 'hourly', undefined, { at: 'daily' })
  assert.equal(text().match(/"hourly"/g)?.length, 2, 'an entry that is as the dialog showed it is changed')
})

test('pausing or deleting an entry and putting it back gives the file it was, byte by byte', (t) => {
  // Comments that belong to no entry, set off by an empty line or by a tab.
  const headed = SETTINGS.replace('\n      # Often.\n', '\n      # The frequent ones.\n\n')
    .replace('      - { name: braces', '\t# In one line.\n\n      - { name: braces')
    .replace('schedules:\n', 'schedules:\n      # Ours.\n\n')
  const three = ['daily-look', 'often', 'braces']
  const kept = () => /# Mine[\s\S]*workspaces: \[\]   # none yet/
  for (const [what, settings, entries, without] of [
    ['as it is', SETTINGS, three, kept],
    ['other line ends', SETTINGS.replaceAll('\n', '\r\n'), three, kept],
    ['no end of line at the end', SETTINGS.replace(/- id: ui[\s\S]*/, '').slice(0, -1), three, kept],
    ['comments of no entry', headed, three, kept],
    [
      'a byte order mark',
      `\uFEFF${LIST}${ENTRY('a')}${ENTRY('b')}`,
      ['a', 'b'],
      (name: string) => new RegExp(`^\uFEFF${LIST}${ENTRY(name === 'a' ? 'b' : 'a')}$`),
    ],
    ['lines of its own above the only entry', `${LIST}      # Ours.\n\n${ENTRY('a')}`, ['a'], () => /# Ours\.\n\n {6}\[\]\n/],
  ] as const) {
    for (const name of entries) {
      const { schedules, text, aside } = site(t, settings)
      assert.deepEqual(names(schedules), [entries, []], what)
      schedules.setAside(name, 'paused')
      assert.doesNotMatch(text(), new RegExp(`name: ${name}`), what)
      assert.match(text(), without(name), what)
      assert.equal(statSync(aside).mode & 0o777, 0o600, 'only its owner reads the file aside')
      assert.deepEqual(names(schedules)[1], [`${name} paused`], what)
      schedules.restore(idOf(schedules, name))
      assert.equal(text(), settings, `${what}: ${name}`)
      assert.deepEqual(names(schedules)[1], [], what)
    }
  }
})

test('entries are put back into a list that was emptied or changed meanwhile, with no comment lost and no entry of the name overwritten', (t) => {
  const emptied = site(t)
  for (const name of ['braces', 'daily-look', 'often']) emptied.schedules.setAside(name, 'deleted')
  assert.match(emptied.text(), /\n    schedules: \[\]\n- id: ui/, 'the last entry leaves an empty list')
  assert.deepEqual(names(emptied.schedules), [[], ['braces deleted', 'daily-look deleted', 'often deleted']], 'all entries are kept aside')
  for (const name of ['often', 'daily-look', 'braces']) emptied.schedules.restore(idOf(emptied.schedules, name))
  assert.equal(emptied.text(), SETTINGS, 'in any order')

  const moved = site(t, LIST + ENTRY('a') + ENTRY('b'))
  moved.schedules.setAside('a', 'paused')
  const shallow = (entry: string) => entry.replace(/^ {2}/gm, '')
  writeFileSync(moved.file, LIST + shallow(ENTRY('b')))
  moved.schedules.restore(idOf(moved.schedules, 'a'))
  assert.equal(moved.text(), LIST + shallow(ENTRY('a') + ENTRY('b')), 'as far in as the list')

  const own = site(t, `${LIST}      # Ours.\n\n${ENTRY('a')}`)
  own.schedules.setAside('a', 'paused')
  writeFileSync(own.file, own.text().replace('[]', '[]   # mine'))
  own.hooks.step = (name) => {
    if (name === 'aside') throw new Error('stopped')
  }
  assert.throws(() => own.schedules.restore(idOf(own.schedules, 'a')), /could not be written/, 'the stop is told')
  assert.match(own.text(), /\n {6}# mine\n {6}- name: a\n/, 'the comment of the empty list stays')
  // Stopped before the copy was dropped, and the comment now stands on the entry: it is still the same entry.
  assert.deepEqual(names(own.schedules), [['a'], []], 'the entry is not shown twice')

  // Nothing is written where a comment stands inside the brackets, or the name has an entry again.
  const inside = site(t, LIST + ENTRY('a'))
  inside.schedules.setAside('a', 'paused')
  const again = site(t)
  again.schedules.setAside('often', 'deleted')
  for (const [{ schedules, file, text }, name, from, to, why] of [
    [inside, 'a', '[]', '[ # mine\n    ]', /by hand/],
    [again, 'often', '- { name: braces', '- { name: often, project: new, workflow: sort, at: daily }\n      - { name: braces', /has an entry again/],
  ] as const) {
    const typed = text().replace(from, to)
    writeFileSync(file, typed)
    assert.throws(() => schedules.restore(idOf(schedules, name)), why, why.source)
    assert.equal(text(), typed, why.source)
  }
  again.schedules.setAside('often', 'paused')
  assert.deepEqual(names(again.schedules)[1], ['often deleted', 'often paused'], 'both entries kept aside stay')
})

test('the mode of the file stays and a link stays a link; a new copy is not left behind', (t) => {
  const { home, file, schedules } = site(t)
  const real = join(home, 'real.yml')
  writeFileSync(real, SETTINGS)
  chmodSync(real, 0o640)
  rmSync(file)
  symlinkSync(real, file)
  schedules.setAside('often', 'paused')
  assert.equal(lstatSync(file).isSymbolicLink(), true)
  assert.equal(statSync(real).mode & 0o777, 0o640)
  assert.doesNotMatch(readFileSync(real, 'utf8'), /name: often/)
  assert.deepEqual(readdirSync(home).sort(), ['cordis.patch.yml', 'real.yml', 'ui'])
})

test('settings that are not one row schedule with a list, or that a change would break, are not written, and no reason quotes them', async (t) => {
  type Edit = (schedules: ReturnType<typeof createSchedules>) => unknown
  const pause =
    (name: string): Edit =>
    (schedules) =>
      schedules.setAside(name, 'paused')
  const change =
    (name: string, reports?: null): Edit =>
    (schedules) =>
      schedules.change(name, 'hourly', reports)
  // The page cannot show such a `reports`, so its empty field does not mean that it is to go.
  const shown: Edit = (schedules) => {
    const { at, reports } = schedules.view().entries[0]!
    return schedules.change('a', 'hourly', null, JSON.parse(JSON.stringify({ at, reports })))
  }
  for (const [settings, why, edit] of [
    ['- id: work\n  config: a@example.com\n', /one row schedule/, change('daily-look')],
    [`${SETTINGS}- id: schedule\n  config: { schedules: [] }\n`, /one row schedule/, change('daily-look')],
    ['- id: schedule\n  config: { schedules: a@example.com }\n', /no list/, change('daily-look')],
    ['- id: schedule\n  config: [a@example.com\n', /not YAML.* line \d/, change('daily-look')],
    [
      '[{"id":"schedule","config":{"schedules":[{"name":"often","project":"a@example.com","workflow":"research","at":"daily"}]}}]\n',
      /brackets/,
      pause('often'),
    ],
    [SETTINGS.replace('- name: often', '- name: daily-look'), /twice/, change('daily-look')],
    [SETTINGS.replace("at: '*-*-* 08:00:00'", "at: &when '*-*-* 08:00:00'").replace('at: daily', 'at: *when'), /by hand/, pause('daily-look')],
    [LIST + ENTRY('a', '        tier: &t standard\n') + ENTRY('b', '        tier: *t\n'), /by hand/, pause('b')],
    // An `at` in a form whose change would lose something or mean another thing.
    ...['|-\n          daily\n\n', '!!js "daily"\n'].map((at) => [LIST + ENTRY('a').replace('daily\n', at), /by hand/, change('a')] as const),
    ...['!!js 4', '"4"', '.nan'].map((reports) => [LIST + ENTRY('a', `        reports: ${reports}\n`), /reports of this entry .* by hand/, shown] as const),
    [`${LIST}      - { name: a, workflow: research, at: daily, # why\n          reports: 4 }\n`, /by hand/, change('a', null)],
  ] as const) {
    const { schedules, text, aside } = site(t, settings)
    const what = `${why.source}: …${settings.slice(-90)}`
    await assert.rejects(
      async () => edit(schedules),
      (error: Error) => why.test(error.message) && !error.message.includes('example.com'),
      what,
    )
    assert.equal(text(), settings, what)
    assert.equal(existsSync(aside), false, what)
  }
})

test('a file that changed since it was read is not written', (t) => {
  const { schedules, file, aside, hooks, text } = site(t)
  hooks.step = (name) => void (name === 'settings' && writeFileSync(file, `${SETTINGS}# by hand\n`))
  assert.throws(() => schedules.setAside('often', 'paused'), /changed/)
  assert.equal(text(), `${SETTINGS}# by hand\n`)
  // The copy kept aside is the same as the entry, which is shown as running.
  assert.deepEqual(names(schedules), [['daily-look', 'often', 'braces'], []])
  hooks.step = (name) => void (name === 'aside' && writeFileSync(aside, '{"aside":[]}'))
  assert.throws(() => schedules.setAside('often', 'deleted'), /changed/)
  assert.equal(readFileSync(aside, 'utf8'), '{"aside":[]}')
  assert.match(text(), /name: often/)
})

test('a stop between the two writes loses no entry, and the next press works', async (t) => {
  const { schedules, hooks, text, aside } = site(t)
  const stop = (at: string) => (name: string) => {
    if (name === at) throw new Error('stopped')
  }
  hooks.step = stop('settings')
  assert.throws(() => schedules.setAside('often', 'paused'))
  assert.equal(text(), SETTINGS)
  assert.match(readFileSync(aside, 'utf8'), /often/)
  assert.deepEqual(names(schedules), [['daily-look', 'often', 'braces'], []], 'in both files it is shown as running')

  hooks.step = undefined
  schedules.setAside('often', 'paused')
  assert.deepEqual(names(schedules)[1], ['often paused'])
  hooks.step = stop('aside')
  assert.throws(() => schedules.restore(idOf(schedules, 'often')))
  assert.equal(text(), SETTINGS)
  assert.deepEqual(names(schedules), [['daily-look', 'often', 'braces'], []])
  // A change then drops the copy, which would else show the entry as paused too.
  hooks.step = undefined
  await schedules.change('often', 'hourly')
  assert.deepEqual(names(schedules)[1], [])
})

test('a file that could not be read again is not written, and one that is a link to nothing, no file, no UTF-8 or not of the dashboard is not taken', (t) => {
  const { home, schedules, file, aside, text } = site(t)
  mkdirSync(join(aside, '..'))
  symlinkSync(join(home, 'gone', 'x'), aside)
  assert.throws(() => schedules.setAside('often', 'paused'), /link to nothing/, 'a file aside that is a link to nothing')
  assert.equal(lstatSync(aside).isSymbolicLink(), true, 'the link is not replaced')
  assert.equal(text(), SETTINGS, 'beside a link to nothing the settings stay')
  rmSync(aside)

  const one = {
    id: 'i',
    name: 'big',
    as: 'deleted',
    since: '2026-01-15T08:00:00.000Z',
    after: null,
    lead: '',
    trail: '',
    above: '',
    below: '',
    indent: 0,
    block: `- { name: big, at: ${'x'.repeat(1024 * 1024 - 300)} }\n`,
  }
  writeFileSync(aside, JSON.stringify({ aside: [one] }))
  assert.throws(() => schedules.setAside('often', 'deleted'), /would be over 1 MiB/, 'a file aside that would be too large')
  assert.equal(text(), SETTINGS, 'beside a file aside that would be too large the settings stay')
  assert.equal(schedules.view().failed, undefined, 'what is there can still be read')
  rmSync(aside)

  schedules.setAside('often', 'paused')
  const without = text()
  writeFileSync(aside, '{"aside":[{"id":1}]}')
  assert.match(schedules.view().failed!, /not as the dashboard wrote it/, 'a file aside of somebody else')
  assert.equal(text(), without, 'reading writes nothing')
  writeFileSync(aside, ' '.repeat(1024 * 1024 + 1))
  assert.match(schedules.view().failed!, /over 1 MiB/, 'a file aside that is too large')

  writeFileSync(file, Buffer.concat([Buffer.from(without), Buffer.from([0x23, 0xff, 0x0a])]))
  assert.throws(() => schedules.setAside('braces', 'paused'), /not UTF-8/, 'settings that are no UTF-8')
  rmSync(file)
  // A named pipe, which would hold a reader that waits for its writer.
  assert.equal(spawnSync('mkfifo', [file]).status, 0)
  assert.match(schedules.view().failed!, /not a file/, 'settings that are a pipe')
})

test('long runs of spaces in the file do not hold the page', (t) => {
  const { schedules } = site(t, `${LIST}${ENTRY('a', `        # c\n#${' '.repeat(100_000)}x\n`)}${ENTRY('b')}`)
  const start = performance.now()
  assert.deepEqual(names(schedules)[0], ['a', 'b'])
  schedules.setAside('b', 'paused')
  assert.ok(performance.now() - start < 5_000, `${performance.now() - start} ms`)
})

test('the server writes only with the setting, the login, the origin and the token; two presses at once both hold', linux, async (t) => {
  const { schedules, text } = site(t)
  let reads = 0
  const { port, token, press } = await served(t, { schedules, open: () => (reads++, nowhere()) })
  const view = (await ask(port, '/view.json', READER)).body
  assert.deepEqual(
    view.settings.entries.map((one: any) => [one.name, one.project, one.at]),
    [
      ['daily-look', 'System', '*-*-* 08:00:00'],
      ['often', 'shop', '*:0/15'],
      ['braces', 'shop', 'daily'],
    ],
  )
  const pause = { do: 'pause', name: 'often' }

  for (const [headers, status, more] of [...refusals(token), [WRITER, 400, { do: 'forget' }]] as const)
    assert.equal((await press({ ...pause, ...more }, headers)).status, status, JSON.stringify([headers, more]))
  assert.equal(text(), SETTINGS)

  const bad = await press({ do: 'change', name: 'often', at: 'never' })
  assert.deepEqual([bad.status, /never elapses/.test(bad.body.refused)], [422, true])
  assert.equal(text(), SETTINGS)
  assert.equal((await press({ do: 'check', at: 'daily' })).body.times.length, 3)
  // A check writes nothing, so it does not have System read again sooner than usual.
  await ask(port, '/view.json?refresh', READER)
  const before = reads
  await press({ do: 'check', at: 'daily' })
  await ask(port, '/view.json?refresh', READER)
  assert.equal(reads, before)

  // A press that does not say what it was shown changes nothing.
  assert.equal((await press({ do: 'change', name: 'often', at: 'hourly' })).status, 422)
  assert.equal(text(), SETTINGS)
  const both = await Promise.all([
    press({ do: 'change', name: 'often', at: 'hourly', was: { at: '*:0/15', reports: 4 } }),
    press({ do: 'delete', name: 'braces' }),
    press({ do: 'change', name: 'daily-look', at: 'weekly', was: { at: '*-*-* 08:00:00' } }),
  ])
  assert.deepEqual(
    both.map((one) => one.status),
    [200, 200, 200],
  )
  assert.doesNotMatch(text(), /at: '\*-\*-\* 08:00:00'/)
  assert.match(text(), /at: "hourly"/)
  assert.match(text(), /at: 'weekly'/)
  assert.doesNotMatch(text(), /name: braces/)
  await ask(port, '/view.json', READER)
  assert.equal(reads, before + 1, 'after a write System is read again, however soon')
  const id = (await ask(port, '/view.json', READER)).body.settings.aside[0].id
  assert.equal((await press({ do: 'restore', id })).status, 200)
  assert.match(text(), /name: braces/)

  for (const options of [{}, { schedules, platform: 'darwin' as const }]) {
    const { port: off } = await served(t, options)
    const shown = (await ask(off, '/view.json', READER)).body
    assert.equal(shown.settings?.token, undefined)
    assert.equal(shown.settings === undefined, options.schedules === undefined)
    const before = text()
    assert.equal((await ask(off, '/schedule', WRITER, JSON.stringify({ token, ...pause }))).status, 405)
    assert.equal(text(), before)
  }
})

test('a view asked for after a write is of a read that began after it', linux, async (t) => {
  const { schedules } = site(t)
  let reads = 0
  let time = 0
  let held: Promise<void> | undefined
  let fails = false
  // A read that succeeds, since a failed one keeps no view.
  const { port, press } = await served(t, {
    schedules,
    now: () => time,
    open: () => (
      reads++,
      {
        ask: async (op) => {
          await held
          if (fails) throw new Error('gone')
          return answered(op)
        },
        close: async () => {},
      }
    ),
  })
  const pause = async (name: string) => assert.equal((await press({ do: 'pause', name })).status, 200)
  let release!: () => void
  held = new Promise<void>((resolve) => (release = resolve))
  time = 60_000
  const view = async (path = '/view.json') => (await ask(port, path, READER)).body
  /** Ask as the page does, until nothing is being read. */
  const settled = async () => {
    while ((await view()).reading) await new Promise((done) => setTimeout(done, 5))
  }
  assert.equal((await view('/view.json?refresh')).reading, true)
  assert.equal(reads, 2)
  const { tag } = await view()
  await pause('often')
  // The change itself makes the view another one to a page that holds it.
  const changed = await view(`/view.json?have=${tag}`)
  assert.deepEqual([changed.reading, changed.tag === tag, !!changed.settings], [true, false, true])
  release()
  await settled()
  assert.equal(reads, 3)
  // Also when that read has ended by the time of the next ask.
  held = new Promise<void>((resolve) => (release = resolve))
  time = 120_000
  await view('/view.json?refresh')
  await pause('braces')
  fails = true
  release()
  await new Promise((done) => setTimeout(done, 50))
  fails = false
  // Nor does a read that fails hold up the one after the write.
  await settled()
  assert.equal(reads, 5)
  fails = true
  time = 180_000
  await view('/view.json?refresh')
  await settled()
  fails = false
  await pause('daily-look')
  await settled()
  assert.equal(reads, 7)
})

test('--schedules and --logins need a login to allow and a socket, and read no Host through a command; --changelog is no option', async () => {
  const needs = ['--schedules', '--logins'].flatMap(
    (option) =>
      [
        [[option], new RegExp(`${option} needs --allow`)],
        [[option, '--allow', LOGIN, '--', 'true'], new RegExp(`${option} .*command`)],
        [[option, '--allow', LOGIN], new RegExp(`${option} needs --socket`)],
      ] as const,
  )
  await Promise.all(
    [...needs, [['--changelog', 'example/shop', '--allow', ''], /Unknown option '--changelog'/] as const].map(async ([args, why]) => {
      const env = { PATH: process.env.PATH, SYSTEM_HOME: mkdtempSync(join(tmpdir(), 'system-ui-s-')) }
      await assert.rejects(promisify(execFile)(process.execPath, [UI, '--port', '0', ...args], { env, timeout: 120_000 }), { code: 2, stderr: why })
    }),
  )
})
