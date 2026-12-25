/** The dashboard's edits of the Schedules: what they leave in the settings and beside them, and who may ask for one. */
import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { request as httpRequest, type OutgoingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { test, type TestContext } from 'node:test'
import { createSchedules } from '../src/schedules.ts'
import { createUi, type Options } from '../src/server.ts'
import { hostStatus, researchList, status, workerList, workList, workShow } from './support/answers.ts'

const UI = join(import.meta.dirname, '..', 'bin', 'ui.ts')
const LOGIN = 'a@example.com'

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
const names = (schedules: ReturnType<typeof createSchedules>) => [schedules.view().entries.map((one: any) => one.name), schedules.view().aside.map((one: any) => `${one.name} ${one.as}`)]

test('a change of at and reports rewrites those values alone, in every form of an entry', async (t) => {
  const { schedules, text } = site(t)
  await schedules.change('daily-look', '*-*-* 0/3:00:00', 3)
  await schedules.change('often', '*:0/30', null)
  await schedules.change('braces', 'hourly')
  assert.equal(text(), SETTINGS
    .replace("'*-*-* 08:00:00'", "'*-*-* 0/3:00:00'")
    .replace('        tier: standard\n', '        tier: standard\n        reports: 3\n')
    .replace('"*:0/15"', '"*:0/30"')
    .replace('        reports: 4   # few\n', '')
    .replace('at: daily }', 'at: "hourly" }'))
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
  for (const text of [JSON.stringify({ next: 1, at: 'daily', nextAt: '2026-01-15T07:45:00.000Z' }), JSON.stringify({ next: 1, at: '*:0/15' }), JSON.stringify({ next: 1, at: '*:0/15', nextAt: 'soon' }), 'null', '{']) {
    state(text)
    assert.equal(due(), undefined, text)
    assert.equal(schedules.view().failed, undefined)
  }
  // The Host does not serve a Schedule whose state it refuses, for whichever field.
  for (const more of [{ next: undefined }, { settledFiring: '0' }, { gaps: {} }, { last: { firing: 0 } }]) {
    state(JSON.stringify({ next: 1, at: '*:0/15', nextAt: '2026-01-15T07:45:00.000Z', ...more }))
    assert.equal(due(), undefined, JSON.stringify(more))
    assert.equal(schedules.view().failed, undefined)
  }
  // A request still pending is sent as the Schedule is taken up, and a failed last Work is asked again.
  const told = (more: object) => {
    state(JSON.stringify({ next: 1, at: '*:0/15', ...more }))
    const { pending, retry } = schedules.view().aside[0] as { pending?: true; retry?: true }
    return [pending, retry]
  }
  const request = { project: 'shop' }
  const last = { firing: 0, file: 'a.yml', request, retry: false, work: 'w-0000000000000001' }
  assert.deepEqual(told({ pending: { firing: 1, file: 'a.yml', request, retry: false } }), [true, undefined])
  assert.deepEqual(told({ pending: { firing: 1, file: 'a.yml', request: { project: 'library' }, retry: false } }), [undefined, undefined])
  assert.deepEqual(told({ last }), [undefined, true])
  for (const more of [{ last, settledFiring: 0 }, { last: { ...last, retry: true } }, { last: { ...last, retryAsked: true } }, { last: { ...last, request: { project: 'library' } } }]) assert.deepEqual(told(more), [undefined, undefined], JSON.stringify(more))
  // A stored time that the pending request was made for is dropped as it is answered, so it is not told.
  const nextAt = '2026-01-15T07:45:00.000Z'
  for (const [pending, told] of [[{ due: nextAt, retry: false }, undefined], [{ due: '2026-01-15T07:30:00.000Z', retry: false }, nextAt], [{ due: nextAt, retry: true }, nextAt]] as const) {
    state(JSON.stringify({ next: 1, at: '*:0/15', nextAt, pending: { firing: 1, file: 'a.yml', request, ...pending } }))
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

test('a change is refused when the entry is no longer as the dialog showed it', async (t) => {
  const { schedules, text } = site(t)
  await assert.rejects(schedules.change('often', 'hourly', 4, { at: '*:0/30', reports: 4 }), /changed in the settings since the page read what this dialog shows/)
  await assert.rejects(schedules.change('often', 'hourly', 4, { at: '*:0/15' }), /changed in the settings since the page read what this dialog shows/)
  assert.equal(text(), SETTINGS)
  await schedules.change('often', 'hourly', 4, { at: '*:0/15', reports: 4 })
  await schedules.change('braces', 'hourly', undefined, { at: 'daily' })
  assert.equal(text().match(/"hourly"/g)?.length, 2)
})

test('pausing or deleting an entry and putting it back gives the file it was, byte by byte', (t) => {
  // Comments that belong to no entry, set off by an empty line or by a tab.
  const headed = SETTINGS.replace('\n      # Often.\n', '\n      # The frequent ones.\n\n').replace('      - { name: braces', '\t# In one line.\n\n      - { name: braces').replace('schedules:\n', 'schedules:\n      # Ours.\n\n')
  for (const settings of [SETTINGS, SETTINGS.replaceAll('\n', '\r\n'), SETTINGS.replace(/- id: ui[\s\S]*/, '').slice(0, -1), headed]) {
    for (const name of ['daily-look', 'often', 'braces']) {
      const { schedules, text, aside } = site(t, settings)
      schedules.setAside(name, 'paused')
      assert.doesNotMatch(text(), new RegExp(`name: ${name}`))
      assert.match(text(), /# Mine[\s\S]*workspaces: \[\]   # none yet/)
      assert.equal(statSync(aside).mode & 0o777, 0o600)
      assert.deepEqual(names(schedules)[1], [`${name} paused`])
      schedules.restore(idOf(schedules, name))
      assert.equal(text(), settings, name)
      assert.deepEqual(names(schedules)[1], [])
    }
  }
})

test('the last entry leaves an empty list, and entries are put back into it, in any order', (t) => {
  const { schedules, text } = site(t)
  for (const name of ['braces', 'daily-look', 'often']) schedules.setAside(name, 'deleted')
  assert.match(text(), /\n    schedules: \[\]\n- id: ui/)
  assert.deepEqual(names(schedules), [[], ['braces deleted', 'daily-look deleted', 'often deleted']])
  for (const name of ['often', 'daily-look', 'braces']) schedules.restore(idOf(schedules, name))
  assert.equal(text(), SETTINGS)
})

test('a file without an end of line at its end, and a list with lines of its own above the only entry, are kept so', async (t) => {
  const open = '- id: schedule\n  config:\n    schedules:\n      - name: a\n        project: p\n        workflow: research\n        at: daily'
  const last = site(t, open)
  await last.schedules.change('a', 'daily', 3)
  assert.equal(last.text(), `${open}\n        reports: 3`)
  const apart = `${open.replace('schedules:\n', 'schedules:\n      # Ours.\n\n')}\n`
  const only = site(t, apart)
  only.schedules.setAside('a', 'paused')
  assert.match(only.text(), /# Ours\.\n\n {6}\[\]\n/)
  only.schedules.restore(idOf(only.schedules, 'a'))
  assert.equal(only.text(), apart)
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

test('settings that are not one row schedule with a list are not written, and no reason quotes them', async (t) => {
  for (const [settings, why] of [
    ['- id: work\n  config: a@example.com\n', /one row schedule/],
    [`${SETTINGS}- id: schedule\n  config: { schedules: [] }\n`, /one row schedule/],
    ['- id: schedule\n  config: { schedules: a@example.com }\n', /no list/],
    ['- id: schedule\n  config: [a@example.com\n', /not YAML.* line \d/],
    ['[{"id":"schedule","config":{"schedules":[{"name":"often","project":"a@example.com","workflow":"research","at":"daily"}]}}]\n', /brackets/],
    [SETTINGS.replace('- name: often', '- name: daily-look'), /twice/],
    [SETTINGS.replace("at: '*-*-* 08:00:00'", "at: &when '*-*-* 08:00:00'").replace('at: daily', 'at: *when'), /by hand/],
  ] as const) {
    const { schedules, text, aside } = site(t, settings)
    const run = async () => {
      if (why.source === 'by hand') schedules.setAside('daily-look', 'paused')
      else if (why.source === 'brackets') schedules.setAside('often', 'paused')
      else await schedules.change('daily-look', 'hourly')
    }
    await assert.rejects(run, (error: Error) => why.test(error.message) && !error.message.includes('example.com'), why.source)
    assert.equal(text(), settings)
    assert.equal(existsSync(aside), false, why.source)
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
  const stop = (at: string) => (name: string) => { if (name === at) throw new Error('stopped') }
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

test('a name that has an entry again is not overwritten, and both entries kept aside stay', (t) => {
  const { schedules, file, text } = site(t)
  schedules.setAside('often', 'deleted')
  const again = text().replace('- { name: braces', '- { name: often, project: new, workflow: sort, at: daily }\n      - { name: braces')
  writeFileSync(file, again)
  assert.throws(() => schedules.restore(idOf(schedules, 'often')), /has an entry again/)
  assert.equal(text(), again)
  schedules.setAside('often', 'paused')
  assert.deepEqual(names(schedules)[1], ['often deleted', 'often paused'])
})

test('an at that is not valid or never elapses is refused before a write; a check gives the next three times', async (t) => {
  const { schedules, text, asked } = site(t)
  assert.deepEqual(await schedules.check('daily'), ['2026-01-15T09:00:00.000Z', '2026-01-16T09:00:00.000Z', '2026-01-17T09:00:00.000Z'])
  for (const [at, why] of [['wrong', /Failed to parse/], ['never', /never elapses/], ['--help', /not a calendar expression/], ['a\nb', /not a calendar expression/], ['x'.repeat(201), /not a calendar expression/], [7, /not a calendar expression/]] as const) {
    await assert.rejects(schedules.change('often', at), why)
    await assert.rejects(schedules.check(at), why)
  }
  assert.ok(!asked.includes('--help'))
  for (const [name, reports, why] of [['often', 1, /from 2 to 100/], ['often', 101, /from 2 to 100/], ['often', 2.5, /whole number/], ['often', '3', /whole number/], ['braces', 3, /only a research/]] as const) await assert.rejects(schedules.change(name, 'daily', reports), why)
  await assert.rejects(schedules.change('none', 'daily'), /no Schedule of this name/)
  assert.equal(text(), SETTINGS)
})

test('nothing is written that could not be read again', (t) => {
  const { schedules, aside, text } = site(t)
  mkdirSync(join(aside, '..'))
  const one = { id: 'i', name: 'big', as: 'deleted', since: '2026-01-15T08:00:00.000Z', after: null, lead: '', trail: '', above: '', below: '', indent: 0, block: `- { name: big, at: ${'x'.repeat(1024 * 1024 - 300)} }\n` }
  writeFileSync(aside, JSON.stringify({ aside: [one] }))
  assert.throws(() => schedules.setAside('often', 'deleted'), /would be over 1 MiB/)
  assert.equal(text(), SETTINGS)
  assert.equal(schedules.view().failed, undefined)
})

test('a file that is no file or no UTF-8, and a file aside that the dashboard did not write, are not taken', (t) => {
  const { schedules, file, aside, text } = site(t)
  schedules.setAside('often', 'paused')
  const without = text()
  writeFileSync(aside, '{"aside":[{"id":1}]}')
  assert.match(schedules.view().failed!, /not as the dashboard wrote it/)
  assert.equal(text(), without)
  writeFileSync(aside, ' '.repeat(1024 * 1024 + 1))
  assert.match(schedules.view().failed!, /over 1 MiB/)

  writeFileSync(file, Buffer.concat([Buffer.from(without), Buffer.from([0x23, 0xff, 0x0a])]))
  assert.throws(() => schedules.setAside('braces', 'paused'), /not UTF-8/)
  rmSync(file)
  // A named pipe, which would hold a reader that waits for its writer.
  assert.equal(spawnSync('mkfifo', [file]).status, 0)
  assert.match(schedules.view().failed!, /not a file/)
})

const ENTRY = (name: string, more = '') => `      - name: ${name}\n        project: p\n        workflow: research\n        at: daily\n${more}`
const LIST = '- id: schedule\n  config:\n    schedules:\n'

test('an entry whose lines do not stand alone, such as with an alias of another, is not taken out', (t) => {
  const { schedules, text, aside } = site(t, LIST + ENTRY('a', '        tier: &t standard\n') + ENTRY('b', '        tier: *t\n'))
  const before = text()
  assert.throws(() => schedules.setAside('b', 'paused'), /by hand/)
  assert.equal(text(), before)
  assert.equal(existsSync(aside), false)
})

test('an at in a form whose change would lose something or mean another thing is changed by hand', async (t) => {
  for (const at of ['|-\n          daily\n\n', '!!js "daily"\n']) {
    const settings = LIST + ENTRY('a').replace('daily\n', at)
    const { schedules, text } = site(t, settings)
    await assert.rejects(schedules.change('a', 'hourly'), /by hand/)
    assert.equal(text(), settings)
  }
  // The page cannot show such a `reports`, so its empty field does not mean that it is to go.
  for (const reports of ['!!js 4', '"4"', '.nan']) {
    const settings = `${LIST}${ENTRY('a')}        reports: ${reports}\n`
    const { schedules, text } = site(t, settings)
    const { at, reports: seen } = schedules.view().entries[0]!
    await assert.rejects(schedules.change('a', 'hourly', null, JSON.parse(JSON.stringify({ at, reports: seen }))), /reports of this entry .* by hand/)
    assert.equal(text(), settings)
  }
})

test('an entry goes back as far in as the list is by then', (t) => {
  const { schedules, file, text } = site(t, LIST + ENTRY('a') + ENTRY('b'))
  schedules.setAside('a', 'paused')
  const shallow = (entry: string) => entry.replace(/^ {2}/gm, '')
  writeFileSync(file, LIST + shallow(ENTRY('b')))
  schedules.restore(idOf(schedules, 'a'))
  assert.equal(text(), LIST + shallow(ENTRY('a') + ENTRY('b')))
})

test('a comment of a list in brackets, and one beside or between the fields that are left, is not lost', async (t) => {
  const own = site(t, `${LIST}      # Ours.\n\n${ENTRY('a')}`)
  own.schedules.setAside('a', 'paused')
  writeFileSync(own.file, own.text().replace('[]', '[]   # mine'))
  own.hooks.step = (name) => { if (name === 'aside') throw new Error('stopped') }
  assert.throws(() => own.schedules.restore(idOf(own.schedules, 'a')))
  assert.match(own.text(), /\n {6}# mine\n {6}- name: a\n/)
  // Stopped before the copy was dropped, and the comment now stands on the entry: it is still the same entry.
  assert.deepEqual(names(own.schedules), [['a'], []])

  const inside = site(t, LIST + ENTRY('a'))
  inside.schedules.setAside('a', 'paused')
  const typed = inside.text().replace('[]', '[ # mine\n    ]')
  writeFileSync(inside.file, typed)
  assert.throws(() => inside.schedules.restore(idOf(inside.schedules, 'a')), /by hand/)
  assert.equal(inside.text(), typed)

  const first = site(t, `${LIST}      - reports: 4   # few\n        # About the name.\n        name: a\n        workflow: research\n        at: daily\n`)
  await first.schedules.change('a', 'daily', null)
  assert.equal(first.text(), `${LIST}      - # few\n        # About the name.\n        name: a\n        workflow: research\n        at: daily\n`)
  const braced = site(t, `${LIST}      - { reports: 4, name: a, workflow: research, at: daily }\n`)
  await braced.schedules.change('a', 'daily', null)
  assert.equal(braced.text(), `${LIST}      - { name: a, workflow: research, at: daily }\n`)
  const between = `${LIST}      - { name: a, workflow: research, at: daily, # why\n          reports: 4 }\n`
  const later = site(t, between)
  await assert.rejects(later.schedules.change('a', 'daily', null), /by hand/)
  assert.equal(later.text(), between)
})

test('a file that begins with a byte order mark is edited, and keeps it', (t) => {
  const settings = `\uFEFF${LIST}${ENTRY('a')}${ENTRY('b')}`
  const { schedules, text } = site(t, settings)
  assert.deepEqual(names(schedules)[0], ['a', 'b'])
  schedules.setAside('a', 'paused')
  assert.equal(text(), `\uFEFF${LIST}${ENTRY('b')}`)
  schedules.restore(idOf(schedules, 'a'))
  assert.equal(text(), settings)
})

test('a file aside that is a link to nothing is not replaced', (t) => {
  const { home, aside, schedules, text } = site(t)
  mkdirSync(join(aside, '..'))
  symlinkSync(join(home, 'gone', 'x'), aside)
  assert.throws(() => schedules.setAside('often', 'paused'), /link to nothing/)
  assert.equal(lstatSync(aside).isSymbolicLink(), true)
  assert.equal(text(), SETTINGS)
})

test('long runs of spaces in the file do not hold the page', (t) => {
  const { schedules } = site(t, `${LIST}${ENTRY('a', `        # c\n#${' '.repeat(100_000)}x\n`)}${ENTRY('b')}`)
  const start = performance.now()
  assert.deepEqual(names(schedules)[0], ['a', 'b'])
  schedules.setAside('b', 'paused')
  assert.ok(performance.now() - start < 5_000, `${performance.now() - start} ms`)
})

/** One request of the page over TCP. */
const ask = (port: number, path: string, headers: OutgoingHttpHeaders, body?: string) => new Promise<{ status: number; body: any }>((resolve, reject) => {
  httpRequest({ host: '127.0.0.1', port, path, method: body === undefined ? 'GET' : 'POST', headers, agent: false }, (answer) => {
    let text = ''
    answer.setEncoding('utf8').on('data', (chunk) => (text += chunk)).on('end', () => resolve({ status: answer.statusCode!, body: text.startsWith('{') ? JSON.parse(text) : text }))
  }).on('error', reject).end(body)
})

async function served(t: TestContext, options: Partial<Options>) {
  const ui = createUi({ open: () => ({ ask: async () => { throw new Error('no Host') }, close: async () => {} }), ...options })
  await new Promise<void>((resolve) => ui.listen(0, '127.0.0.1', resolve))
  t.after(() => void ui.close())
  return (ui.address() as AddressInfo).port
}

const PAGE = 'machine.example.ts.net'
const READER = { 'Tailscale-User-Login': LOGIN, Host: PAGE }
const WRITER = { ...READER, 'X-Forwarded-Host': PAGE, Origin: `https://${PAGE}`, 'content-type': 'application/json' }

test('the server writes only with the setting, the login, the origin and the token; two presses at once both hold', { skip: process.platform !== 'linux' && 'a port writes on Linux alone' }, async (t) => {
  const { schedules, text } = site(t)
  let reads = 0
  const port = await served(t, { allow: LOGIN, schedules, open: () => (reads++, { ask: async () => { throw new Error('no Host') }, close: async () => {} }) })
  const view = (await ask(port, '/view.json', READER)).body
  assert.deepEqual(view.settings.entries.map((one: any) => [one.name, one.project, one.at]), [['daily-look', 'System', '*-*-* 08:00:00'], ['often', 'shop', '*:0/15'], ['braces', 'shop', 'daily']])
  const token = view.settings.token
  const press = (body: object, headers: OutgoingHttpHeaders = WRITER) => ask(port, '/schedule', headers, JSON.stringify({ token, ...body }))
  const pause = { do: 'pause', name: 'often' }

  for (const [body, headers, status] of [
    [pause, { ...WRITER, 'Tailscale-User-Login': 'b@example.com' }, 403],
    [pause, { ...WRITER, Origin: 'https://other.example.ts.net' }, 403],
    [pause, { ...WRITER, 'content-type': 'text/plain' }, 400],
    [{ ...pause, token: 'x'.repeat(token.length) }, WRITER, 403],
    [{ do: 'forget', name: 'often' }, WRITER, 400],
  ] as const) assert.equal((await press(body, headers)).status, status)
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
  const both = await Promise.all([press({ do: 'change', name: 'often', at: 'hourly', was: { at: '*:0/15', reports: 4 } }), press({ do: 'delete', name: 'braces' }), press({ do: 'change', name: 'daily-look', at: 'weekly', was: { at: '*-*-* 08:00:00' } })])
  assert.deepEqual(both.map((one) => one.status), [200, 200, 200])
  assert.doesNotMatch(text(), /at: '\*-\*-\* 08:00:00'/)
  assert.match(text(), /at: "hourly"/)
  assert.match(text(), /at: 'weekly'/)
  assert.doesNotMatch(text(), /name: braces/)
  await ask(port, '/view.json', READER)
  assert.equal(reads, before + 1, 'after a write System is read again, however soon')
  const id = (await ask(port, '/view.json', READER)).body.settings.aside[0].id
  assert.equal((await press({ do: 'restore', id })).status, 200)
  assert.match(text(), /name: braces/)

  for (const options of [{ allow: LOGIN }, { allow: LOGIN, schedules, platform: 'darwin' as const }]) {
    const off = await served(t, options)
    const shown = (await ask(off, '/view.json', READER)).body
    assert.equal(shown.settings?.token, undefined)
    assert.equal(shown.settings === undefined, options.schedules === undefined)
    const before = text()
    assert.equal((await ask(off, '/schedule', WRITER, JSON.stringify({ token, ...pause }))).status, 405)
    assert.equal(text(), before)
  }
})

test('a view asked for after a write is of a read that began after it', { skip: process.platform !== 'linux' && 'a port writes on Linux alone' }, async (t) => {
  const { schedules } = site(t)
  // A read that succeeds, since a failed one keeps no view.
  const answers: Record<string, () => unknown> = { status, 'host.status': hostStatus, 'worker.list': workerList, 'research.list': researchList, 'work.list': workList, 'work.show': () => workShow('w', []), 'todo.list': () => ({ project: 'shop', items: [], doneEarlier: 0 }) }
  let reads = 0
  let time = 0
  let held: Promise<void> | undefined
  let fails = false
  const port = await served(t, { allow: LOGIN, schedules, now: () => time, open: () => (reads++, { ask: async (op: string) => { await held; if (fails) throw new Error('gone'); return answers[op]!() as never }, close: async () => {} }) })
  const token = (await ask(port, '/view.json', READER)).body.settings.token
  let release!: () => void
  held = new Promise<void>((resolve) => (release = resolve))
  time = 60_000
  const view = async (path = '/view.json') => (await ask(port, path, READER)).body
  /** Ask as the page does, until nothing is being read. */
  const settled = async () => { while ((await view()).reading) await new Promise((done) => setTimeout(done, 5)) }
  assert.equal((await view('/view.json?refresh')).reading, true)
  assert.equal(reads, 2)
  assert.equal((await ask(port, '/schedule', WRITER, JSON.stringify({ token, do: 'pause', name: 'often' }))).status, 200)
  assert.equal((await view()).reading, true)
  release()
  await settled()
  assert.equal(reads, 3)
  // Also when that read has ended by the time of the next ask.
  held = new Promise<void>((resolve) => (release = resolve))
  time = 120_000
  await view('/view.json?refresh')
  assert.equal((await ask(port, '/schedule', WRITER, JSON.stringify({ token, do: 'pause', name: 'braces' }))).status, 200)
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
  assert.equal((await ask(port, '/schedule', WRITER, JSON.stringify({ token, do: 'pause', name: 'daily-look' }))).status, 200)
  await settled()
  assert.equal(reads, 7)
})

test('--schedules needs a login to allow and reads no Host through a command', async () => {
  await Promise.all(([[['--schedules'], /--schedules needs --allow/], [['--schedules', '--allow', LOGIN, '--', 'true'], /--schedules .*command/], [['--schedules', '--allow', LOGIN], /--schedules needs --socket/]] as const).map(async ([args, why]) => {
    const env = { PATH: process.env.PATH, SYSTEM_HOME: mkdtempSync(join(tmpdir(), 'system-ui-s-')) }
    await assert.rejects(promisify(execFile)(process.execPath, [UI, '--port', '0', ...args], { env, timeout: 20_000 }), { code: 2, stderr: why })
  }))
})
