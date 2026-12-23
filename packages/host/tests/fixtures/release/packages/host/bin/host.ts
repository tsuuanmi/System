// A fake release of the Host: `check` and `serve` behave as the files `fail-check`, `unmounted-check`, `fail-serve` and
// `hang-serve` (it lives and never listens) and `error-serve` (it answers every ask with an error) in the release say. While the file `silent` in the home holds a number above 0, `serve` leaves that many asks unanswered
// for longer than a client waits, and counts them down.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = realpathSync(resolve(import.meta.dirname, '..', '..', '..'))
const home = process.env.SYSTEM_HOME ?? ''
const command = process.argv[2]

if (command === 'check') {
  if (existsSync(join(root, 'fail-check'))) {
    process.stderr.write('fake check: this release does not boot\n')
    process.exit(1)
  }
  if (existsSync(join(root, 'unmounted-check'))) {
    const rows = [{ id: 'row-down', name: 'private-name', state: 'not mounted' }, { id: 'row-up', name: 'private-name', state: 'mounted' }]
    console.log(JSON.stringify({ ready: false, rows, settings: 'private-setting' }))
    process.exit(1)
  }
  console.log(JSON.stringify({ ready: true, rows: [] }))
} else if (command === 'serve') {
  if (existsSync(join(root, 'fail-serve'))) process.exit(1)
  if (existsSync(join(root, 'hang-serve'))) {
    setInterval(() => {}, 1000)
    await new Promise(() => {})
  }
  const { serve, socketPath } = await import(process.env.FAKE_SOCKET_MODULE!)
  const running = () => (existsSync(join(home, 'running')) ? Number(readFileSync(join(home, 'running'), 'utf8')) : 0)
  const served = await serve(socketPath(home), async () => {
    if (existsSync(join(root, 'error-serve'))) throw new Error('fake serve: this release answers with an error')
    const silent = existsSync(join(home, 'silent')) ? Number(readFileSync(join(home, 'silent'), 'utf8')) : 0
    if (silent > 0) {
      writeFileSync(join(home, 'silent'), String(silent - 1))
      await new Promise((done) => setTimeout(done, 5000))
    }
    return { ready: true, ...(existsSync(join(home, 'legacy')) ? {} : { root, pid: process.pid }), rows: [], slots: 1, unconfirmed: [], schedules: [], works: { total: running(), running: running() } }
  })
  process.on('SIGTERM', () => void served.close().then(() => process.exit(0)))
  setInterval(() => {}, 1000)
} else {
  console.log(JSON.stringify({ bin: 'host', args: process.argv.slice(2), root, home }))
}
