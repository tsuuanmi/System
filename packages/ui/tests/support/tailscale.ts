/**
 * A stand-in for `tailscale`, as the row runs it: `<node> tailscale.ts <record> <mode> serve --https=<n> <url>`. It adds
 * a line to `<record>` for each start: its process, its arguments and environment, and whether the address of `<url>`
 * answered then. It stays until it is ended. `ends` ends at once with an error, as for a port that something else
 * serves; `ids` with one that differs at each start; `cut` with its target far enough back that only the end of the
 * target is left in what is kept of its output; `pieces` with its target written in two pieces, cut within the path;
 * `stubborn` takes no SIGTERM. One that stays prints its target, as
 * `tailscale serve` does.
 */
import { appendFileSync } from 'node:fs'
import { connect } from 'node:net'

const [record, mode, ...args] = process.argv.slice(2)
const listens = await new Promise<boolean>((done) => {
  const socket = connect(Number(new URL(args.at(-1)!).port), '127.0.0.1', () => done(true)).on('error', () => done(false))
  socket.on('connect', () => socket.destroy())
})
if (mode === 'stubborn') process.on('SIGTERM', () => {})
const started = () => appendFileSync(record!, `${JSON.stringify({ pid: process.pid, args, env: Object.keys(process.env).sort(), listens })}\n`)
if (mode === 'ends') {
  started()
  process.stderr.write(`${'long '.repeat(2000)}\n`)
  process.stderr.write('foreground listener already exists for port; signed in as a@example.com, owner b@example.com\n')
  process.exit(1)
}
if (mode === 'ids') {
  started()
  process.stderr.write(`request ${process.pid} failed\n`)
  process.exit(1)
}
if (mode === 'cut') {
  started()
  // The row keeps the last 2000 characters: they begin 16 characters before the end of the target.
  process.stderr.write(`${args.at(-1)}${'\n'.repeat(2000 - 16 - 'bye\n'.length)}bye\n`)
  process.exit(1)
}
if (mode === 'pieces') {
  started()
  const line = `proxy ${args.at(-1)}\nbye\n`
  const at = line.indexOf('\nbye') - 16
  process.stdout.write(line.slice(0, at))
  // Long enough for the first piece to be read by itself.
  await new Promise((done) => setTimeout(done, 500))
  process.stdout.write(line.slice(at))
  process.exitCode = 1
} else {
  process.stdout.write(`Available within your tailnet\n|-- proxy ${args.at(-1)}\n`)
  started()
  setInterval(() => {}, 60_000)
}
