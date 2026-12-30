/** The Schedules of the settings as the page shows them, and that no request changes one. */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createSchedules } from '../src/schedules.ts'
import { answered, ask, linux, LOGIN, READER, served, WRITER } from './support/press.ts'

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
        paused: true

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

/** A home of its own with these settings. */
function site(t: TestContext, settings: string | Buffer = SETTINGS) {
  const home = mkdtempSync(join(tmpdir(), 'system-ui-s-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const file = join(home, 'cordis.patch.yml')
  writeFileSync(file, settings)
  return { file, schedules: createSchedules(home) }
}

test(
  'the page is given the Schedules of the settings, a paused one as paused, and a request to change one is answered as an unknown address',
  linux,
  async (t) => {
    const { schedules, file } = site(t)
    const { port, press } = await served(t, { schedules, open: () => ({ ask: answered, close: async () => {} }) })
    const { settings } = (await ask(port, '/view.json', READER)).body
    assert.deepEqual(settings.entries, [
      { name: 'daily-look', project: 'System', paused: true },
      { name: 'often', project: 'shop' },
      { name: 'braces', project: 'shop' },
    ])
    assert.deepEqual(Object.keys(settings).sort(), ['entries', 'turns'], 'nothing that a press would need')
    const unknown = await ask(port, '/nowhere', WRITER, '{}')
    for (const body of [
      { do: 'pause', name: 'often' },
      { do: 'rest', name: 'often', file: 'a.yml' },
      { do: 'ask', project: 'shop', schedule: 'often' },
    ])
      assert.deepEqual(await press(body), unknown, body.do)
    assert.deepEqual(await ask(port, '/schedule', READER), await ask(port, '/nowhere', READER))
    assert.equal(readFileSync(file, 'utf8'), SETTINGS)
    // A page that holds the view is given it again once the settings changed.
    const { tag } = (await ask(port, '/view.json', READER)).body
    const again = async () => (await ask(port, `/view.json?have=${tag}`, READER)).body.settings?.entries.length
    assert.equal(await again(), undefined)
    writeFileSync(file, SETTINGS.replace(/ *- \{ name: braces.*\n/, ''))
    assert.equal(await again(), 2)
    // Without the setting none is shown.
    assert.equal((await ask((await served(t, {})).port, '/view.json', READER)).body.settings, undefined)
  },
)

test('settings that are not one row schedule with a list, or cannot be read, are told by a reason that quotes none of them', (t) => {
  for (const [settings, why] of [
    [`${SETTINGS}- id: schedule\n  config: { schedules: [] }\n`, /one row schedule/],
    ['- id: schedule\n  config: { schedules: a@example.com }\n', /with a list/],
    ['- id: schedule\n  config: [a@example.com\n', /not YAML.* line \d/],
    [Buffer.concat([Buffer.from(SETTINGS), Buffer.from([0x23, 0xff, 0x0a])]), /not UTF-8/],
    [' '.repeat(1024 * 1024 + 1), /over 1 MiB/],
  ] as const) {
    const view = site(t, settings).schedules.view()
    assert.deepEqual(view.entries, [], why.source)
    assert.match(view.failed!, why)
    assert.doesNotMatch(view.failed!, /example\.com/)
  }
  // A named pipe would hold a reader that waits for its writer.
  const { file, schedules } = site(t)
  rmSync(file)
  assert.deepEqual(schedules.view(), { entries: [] }, 'a home without settings')
  assert.equal(spawnSync('mkfifo', [file]).status, 0)
  assert.match(schedules.view().failed!, /not a file/)
})

test('by hand --schedules and --logins are refused, also with a login to allow, and with the channel of the row they need that login; an option or a word that the program does not have is refused', async (t) => {
  const cases: [args: string[], channel: boolean, why: RegExp][] = [
    ...['--schedules', '--logins'].flatMap((option): [string[], boolean, RegExp][] => [
      [[option], false, new RegExp(`^ui: ${option} is of the row alone: `)],
      [[option, '--allow', LOGIN], false, new RegExp(`^ui: ${option} is of the row alone: `)],
      [[option], true, new RegExp(`^ui: ${option} needs --allow\n`)],
    ]),
    [['--approve', 'x'], false, /^ui: Unknown option '--approve'/],
    [['--', 'ssh', 'system-host'], false, /^ui: Unexpected argument 'ssh'/],
  ]
  const home = mkdtempSync(join(tmpdir(), 'system-ui-s-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  await Promise.all(
    cases.map(async ([args, channel, why]) => {
      const child = spawn(process.execPath, [UI, '--port', '0', ...args], {
        env: { PATH: process.env.PATH, SYSTEM_HOME: home },
        stdio: ['ignore', 'pipe', 'pipe', ...(channel ? (['ipc'] as const) : [])],
        timeout: 120_000,
      })
      // One that is not refused prints its address.
      child.stdout!.once('data', () => child.kill())
      let errors = ''
      child.stderr!.on('data', (chunk) => (errors += chunk))
      const [code] = await once(child, 'close')
      assert.equal(code, 2, `${args.join(' ')}: ${errors}`)
      assert.match(errors, why)
    }),
  )
})
