/** The Schedules of the settings as the page shows them, and that no request changes one. */
import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { test, type TestContext } from 'node:test'
import { createSchedules } from '../src/schedules.ts'
import type { Options } from '../src/server.ts'
import { ask, linux, listing, LOGIN, nowhere, READER, served, WRITER } from './support/press.ts'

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
  return { file, options: { schedules: createSchedules(home), open: listing(home) } }
}

test(
  'the page is given the Schedules of the settings, a paused one as paused, and a request to change one is answered as an unknown address',
  linux,
  async (t) => {
    const { options, file } = site(t)
    const { port, press } = await served(t, options)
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
    // While the Host does not answer, the page has what it answered last, and says why where that is nothing or a refusal.
    let { open }: Pick<Options, 'open'> = options
    const { port: other } = await served(t, { ...options, open: () => open() })
    const told = async () => (await ask(other, '/view.json', READER)).body.settings
    open = nowhere
    assert.equal((await told()).entries.length, 2)
    open = options.open
    writeFileSync(file, 'a: [')
    assert.match((await told()).failed, /not YAML/)
    open = nowhere
    assert.equal((await told()).failed, 'no Host')
    // Without the setting none is shown.
    assert.equal((await ask((await served(t, {})).port, '/view.json', READER)).body.settings, undefined)
  },
)

test('settings that are not one row schedule with a list, or cannot be read, are told by a reason that quotes none of them', linux, async (t) => {
  const viewOf = async (options: Partial<Options>) => {
    const { turns: _, ...view } = (await ask((await served(t, options)).port, '/view.json', READER)).body.settings
    return view
  }
  for (const [settings, why] of [
    [`${SETTINGS}- id: schedule\n  config: { schedules: [] }\n`, /one row schedule/],
    ['- id: schedule\n  config: { schedules: a@example.com }\n', /with a list/],
    ['- id: schedule\n  config: [a@example.com\n', /not YAML.* line \d/],
    [Buffer.concat([Buffer.from(SETTINGS), Buffer.from([0x23, 0xff, 0x0a])]), /not UTF-8/],
    [' '.repeat(1024 * 1024 + 1), /over 1 MiB/],
  ] as const) {
    const view = await viewOf(site(t, settings).options)
    assert.deepEqual(view.entries, [], why.source)
    assert.match(view.failed, why)
    assert.doesNotMatch(view.failed, /example\.com/)
  }
  // A named pipe would hold a reader that waits for its writer.
  const { file, options } = site(t)
  rmSync(file)
  assert.deepEqual(await viewOf(options), { entries: [] }, 'a home without settings')
  assert.equal(spawnSync('mkfifo', [file]).status, 0)
  assert.match((await viewOf(options)).failed, /not a file/)
})

test('--schedules, --logins and --feedback need a login to allow and a socket; --changelog is no option', async () => {
  const needs = ['--schedules', '--logins', '--feedback'].flatMap(
    (option) =>
      [
        [[option], new RegExp(`${option} needs --allow`)],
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
