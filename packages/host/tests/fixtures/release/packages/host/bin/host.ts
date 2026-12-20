// A fake release of the Host: `check` and `serve` behave as the files `fail-check` and `fail-serve` in the release say.
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = realpathSync(resolve(import.meta.dirname, '..', '..', '..'))
const home = process.env.SYSTEM_HOME ?? ''
const command = process.argv[2]

if (command === 'check') {
  if (existsSync(join(root, 'fail-check'))) {
    process.stderr.write('fake check: this release does not boot\n')
    process.exit(1)
  }
  console.log(JSON.stringify({ ready: true, rows: [] }))
} else if (command === 'serve') {
  if (existsSync(join(root, 'fail-serve'))) process.exit(1)
  const { serve, socketPath } = await import(process.env.FAKE_SOCKET_MODULE!)
  const running = () => (existsSync(join(home, 'running')) ? Number(readFileSync(join(home, 'running'), 'utf8')) : 0)
  const served = await serve(socketPath(home), async () => ({ ready: true, ...(existsSync(join(home, 'legacy')) ? {} : { root, pid: process.pid }), rows: [], slots: 1, unconfirmed: [], works: { total: running(), running: running() } }))
  process.on('SIGTERM', () => void served.close().then(() => process.exit(0)))
  setInterval(() => {}, 1000)
} else {
  console.log(JSON.stringify({ bin: 'host', args: process.argv.slice(2), root, home }))
}
