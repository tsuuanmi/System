/** i-39: a real Host starts on a home whose Work row holds a key and an event type this release does not know. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
import { stringify } from 'yaml'
import { systemCli } from '../support/cli.ts'
import { withFakes } from '../support/fakes.ts'
import { mergedWork } from '../support/records.ts'
import { gitIn } from '../support/repo.ts'

const cli = systemCli('system-newer-release')
const home = cli.home
const hold = join(home, 'hold')
const held = { SYSTEM_FAKE_HOLD_AT: 'task', SYSTEM_FAKE_HOLD_FILE: hold }
const until = async (what: string, ok: () => boolean) => {
  for (const end = Date.now() + 120_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (ok()) return
  assert.fail(`timed out waiting for ${what}`)
}

before(async () => {
  assert.equal(cli.run(['init']).status, 0)
  writeFileSync(join(home, 'profiles', 'system', 'cordis.patch.yml'), withFakes({ workers: ['repo.write'] }))
  // the Host has not run yet, so the table does not exist: start once to create the unit, then stop
  await cli.start({ env: held })
  await cli.stop()
  const open = new DatabaseSync(join(home, 'system', 'state.sqlite'))
  const key = { ...JSON.parse(JSON.stringify(mergedWork('work:newkey'))), futureKey: 1 }
  const event = JSON.parse(JSON.stringify(mergedWork('work:newevent')))
  event.events.push({ type: 'from-the-future', seq: 99, at: '2027-01-01T00:00:00Z' })
  const put = open.prepare('INSERT OR REPLACE INTO u_system_work_work (key, value) VALUES (?, ?)')
  put.run('work:newkey', JSON.stringify(key))
  put.run('work:newevent', JSON.stringify(event))
  open.close()
  await cli.start({ env: held })
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

test('a Host starts on a home whose Work row holds a key and an event type it does not know, and doctor --store names both Works', () => {
  const ran = cli.run(['doctor', '--store'])
  assert.equal(ran.status, 1, ran.stdout + ran.stderr)
  assert.match(ran.stdout, /work:newkey/)
  assert.match(ran.stdout, /work:newevent/)
  const json = JSON.parse(cli.run(['doctor', '--store', '--json']).stdout) as { ok: boolean; unreadable: string[] }
  assert.equal(json.ok, false)
  assert.deepEqual([...json.unreadable].sort(), ['work:newevent', 'work:newkey'])
})

const row = (id: string): string => {
  const open = new DatabaseSync(join(home, 'system', 'state.sqlite'))
  try {
    return (open.prepare('SELECT value FROM u_system_work_work WHERE key = ?').get(id) as { value: string }).value
  } finally {
    open.close()
  }
}
const writeRow = (id: string, value: string) => {
  const open = new DatabaseSync(join(home, 'system', 'state.sqlite'))
  open.prepare('UPDATE u_system_work_work SET value = ? WHERE key = ?').run(value, id)
  open.close()
}

let project = ''
let workId = ''
let task = ''
let frozenText = ''

test('through a real Host, an Item whose Work a newer release wrote is doing, a second Work for it is refused, status prints a note, and cancel refuses', {
  timeout: 180_000,
}, async () => {
  project = realpathSync(mkdtempSync(join(home, 'project-')))
  const git = (...args: string[]) => gitIn(project, args)
  git('init', '-q', '-b', 'dev')
  writeFileSync(join(project, 'README.md'), 'a project\n')
  mkdirSync(join(project, '.system', 'items'), { recursive: true })
  writeFileSync(
    join(project, '.system', 'items', 'p-2.yaml'),
    stringify({
      id: 'p-2',
      title: 'Second',
      goal: 'Carry out p-2',
      anchors: [{ path: 'README.md', excerpt: 'a project' }],
      files: [{ path: 'README.md', why: 'already there' }],
      tests: [],
      entryNone: 'smoke fixture',
      doneWhen: [{ text: 'it runs' }],
    }),
  )
  git('add', '.')
  git('commit', '-qm', 'items')
  const made = cli.run(['task', 'new', '--text', 'do p-2', '--repo', project, '--ref', 'dev', '--item', 'p-2'])
  assert.equal(made.status, 0, made.stderr)
  task = made.stdout.trim()
  rmSync(hold, { force: true })
  const run = cli.runAsync(['work', 'submit', '--capability', 'repo.write', '--input', task])
  await until('the Work ID', () => run.stdout().includes('\n'))
  workId = run.stdout().split('\n')[0]!
  await until('the Worker to hold', () =>
    (JSON.parse(cli.run(['work', 'show', workId]).stdout) as { events: { type: string }[] }).events.some((e) => e.type === 'dispatched'),
  )
  const before = JSON.parse(cli.run(['status', '--repo', project, '--item', 'p-2', '--json']).stdout) as { items: Record<string, unknown>[]; notes: string[] }
  run.child.kill('SIGINT')
  await run.done
  // a newer release wrote the Work with a key this one does not know
  await cli.stop()
  frozenText = JSON.stringify({ ...JSON.parse(row(workId)), futureKey: 1 })
  writeRow(workId, frozenText)
  await cli.start({ env: held })

  const data = JSON.parse(cli.run(['status', '--repo', project, '--item', 'p-2', '--json']).stdout) as { items: Record<string, unknown>[]; notes: string[] }
  const item = data.items[0]!
  assert.equal(item.state, 'doing')
  assert.equal(item.workId, workId)
  assert.match(item.line as string, new RegExp(`doing: ${workId} needs a newer release$`))
  assert.deepEqual(
    Object.keys(item).filter((k) => k !== 'since' && k !== 'idleSince'),
    Object.keys(before.items[0]!).filter((k) => k !== 'since' && k !== 'idleSince'),
  )
  assert.deepEqual(Object.keys(data).sort(), Object.keys(before).sort())
  assert.ok(data.notes.includes(`${workId} needs a newer release`), data.notes.join('\n'))
  assert.ok(cli.run(['status', '--repo', project, '--item', 'p-2']).stdout.includes(`note: ${workId} needs a newer release`))

  const second = cli.run(['work', 'submit', '--capability', 'repo.write', '--input', task, '--no-run'])
  assert.equal(second.status, 1)
  assert.match(second.stderr, new RegExp(`Item p-2 already has Work ${workId} \\(needs a newer release\\)`))
  for (const args of [
    ['work', 'cancel', workId],
    ['work', 'run', workId],
    ['work', 'show', workId],
  ]) {
    const refused = cli.run(args)
    assert.equal(refused.status, 1, args.join(' '))
    assert.match(refused.stderr, new RegExp(`Work ${workId} was written by a newer release`))
    assert.doesNotMatch(refused.stderr, /\n\s+at /)
  }
  assert.equal(row(workId), frozenText, 'the stored record is unchanged')
  assert.ok(!cli.run(['work', 'list']).stdout.includes(workId), 'a frozen Work has no work list row')
})

test('after the store is readable again the Host resumes the Work that was frozen', { timeout: 180_000 }, async () => {
  await cli.stop()
  const whole = JSON.parse(frozenText) as Record<string, unknown>
  delete whole.futureKey
  writeRow(workId, JSON.stringify(whole))
  writeFileSync(hold, '')
  await cli.start({ env: held })
  await until('the Work to finish', () => (JSON.parse(cli.run(['work', 'show', workId]).stdout) as { state: { status: string } }).state.status === 'succeeded')
  assert.ok(cli.run(['work', 'list']).stdout.includes(workId))
})
