/** i-39: a real Host starts on a home whose Work row holds a key and an event type this release does not know. */
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
import { systemCli } from '../support/cli.ts'
import { mergedWork } from '../support/records.ts'

const cli = systemCli('system-newer-release')
const home = cli.home

before(async () => {
  assert.equal(cli.run(['init']).status, 0)
  // the Host has not run yet, so the table does not exist: start once to create the unit, then stop
  await cli.start()
  await cli.stop()
  const open = new DatabaseSync(join(home, 'system', 'state.sqlite'))
  const key = { ...JSON.parse(JSON.stringify(mergedWork('work:newkey'))), futureKey: 1 }
  const event = JSON.parse(JSON.stringify(mergedWork('work:newevent')))
  event.events.push({ type: 'from-the-future', seq: 99, at: '2027-01-01T00:00:00Z' })
  const put = open.prepare('INSERT OR REPLACE INTO u_system_work_work (key, value) VALUES (?, ?)')
  put.run('work:newkey', JSON.stringify(key))
  put.run('work:newevent', JSON.stringify(event))
  open.close()
  await cli.start()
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
