// A fake release of the Host: `check` and `serve` behave as the files `fail-check`, `unmounted-check`, `fail-serve` and
// `hang-serve` (it lives and never listens) in the release say. `check` also refuses settings that hold
// `refused-setting`. With `hang-check`, `check` goes on until it is ended or a second after its parent is gone, writing its
// pid and that of a `sleep` it leaves, which shares its output, to `check.pid` in the home and making the home again when it
// is missing. With `error-serve`, `serve` answers with an error; the file `erred` in the release is there once it listens
// and has a line for each ask.
// While the file `not-ready` is in the home, `serve` answers that it is not ready. While the file `silent` in the home holds a number above 0,
// `serve` leaves that many asks unanswered for longer than a client waits, and counts them down. With `FAKE_HOST_SRC`
// naming the real `src/` of this package, as the test of `install.sh` sets it, `update` and `unit` are the real ones, run
// from this code; while the home holds the file `no-unit`, `unit` fails, and with `old-release` it is that of a release that does not
// put `tools/bin` of the home on PATH. On macOS, or with `FAKE_MACOS` set, `unit` prints
// the property list.
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join, resolve } from 'node:path'

const root = realpathSync(resolve(import.meta.dirname, '..', '..', '..'))
const home = process.env.SYSTEM_HOME ?? ''
const command = process.argv[2]

if (command === 'check') {
  if (existsSync(join(root, 'fail-check'))) {
    process.stderr.write('fake check: this release does not boot\n')
    process.exit(1)
  }
  const settings = join(home, 'cordis.patch.yml')
  if (existsSync(settings) && readFileSync(settings, 'utf8').includes('refused-setting')) {
    process.stderr.write('fake check: this release refuses the settings\n')
    process.exit(1)
  }
  if (existsSync(join(root, 'unmounted-check'))) {
    const rows = [
      { id: 'row-down', name: 'private-name', state: 'not mounted' },
      { id: 'row-up', name: 'private-name', state: 'mounted' },
    ]
    console.log(JSON.stringify({ ready: false, rows, settings: 'private-setting' }))
    process.exit(1)
  }
  if (existsSync(join(root, 'hang-check'))) {
    const parent = process.ppid
    const left = spawn('sleep', ['30'], { stdio: 'inherit' })
    left.unref()
    for (let orphaned = 0; orphaned < 50; orphaned += process.ppid === parent ? 0 : 1) {
      mkdirSync(home, { recursive: true })
      writeFileSync(join(home, 'check.pid'), `${process.pid} ${left.pid}`)
      await new Promise((done) => setTimeout(done, 20))
    }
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
  const errs = existsSync(join(root, 'error-serve'))
  const served = await serve(socketPath(home), async () => {
    if (errs) {
      appendFileSync(join(root, 'erred'), 'asked\n')
      throw new Error('fake serve: this release answers with an error')
    }
    const silent = existsSync(join(home, 'silent')) ? Number(readFileSync(join(home, 'silent'), 'utf8')) : 0
    if (silent > 0) {
      writeFileSync(join(home, 'silent'), String(silent - 1))
      await new Promise((done) => setTimeout(done, 5000))
    }
    return {
      ready: !existsSync(join(home, 'not-ready')),
      ...(existsSync(join(home, 'legacy')) ? {} : { root, pid: process.pid }),
      rows: [],
      slots: 1,
      unconfirmed: [],
      schedules: [],
      works: { total: running(), running: running() },
    }
  })
  if (errs) appendFileSync(join(root, 'erred'), '')
  process.on('SIGTERM', () => void served.close().then(() => process.exit(0)))
  setInterval(() => {}, 1000)
} else if (command === 'update' && process.env.FAKE_HOST_SRC) {
  const { update } = await import(join(process.env.FAKE_HOST_SRC, 'release.ts'))
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const to = process.argv[3] === '--to' ? process.argv[4] : undefined
  console.log(JSON.stringify(await update({ home: realpathSync(home), root, to })))
} else if (command === 'unit' && process.env.FAKE_HOST_SRC) {
  if (existsSync(join(home, 'no-unit'))) process.exit(1)
  const { plistText, unitText } = await import(join(process.env.FAKE_HOST_SRC, 'unit.ts'))
  const tools = resolve(root, '..', '..', 'tools', 'bin')
  const old = !existsSync(tools) || existsSync(join(home, 'old-release'))
  const input = {
    node: process.execPath,
    launcher: join(realpathSync(home), 'current', 'packages', 'host', 'bin', 'host.ts'),
    path: `${old ? '' : `${tools}:`}${process.env.PATH ?? ''}`,
    home,
  }
  process.stdout.write(
    process.platform === 'darwin' || process.env.FAKE_MACOS ? plistText({ ...input, user: userInfo().username, logs: join(home, 'logs') }) : unitText(input),
  )
} else {
  console.log(JSON.stringify({ bin: 'host', args: process.argv.slice(2), root, home }))
}
