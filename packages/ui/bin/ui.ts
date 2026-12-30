#!/usr/bin/env node
/**
 * The dashboard, on 127.0.0.1 only. It reads the Host of `SYSTEM_HOME` (default `~/.system`) through its socket.
 * `--names` is the operator's file of what to call each Account. The login of `--allow` can come in `SYSTEM_UI_ALLOW` instead, which no other user of the machine can
 * read, as they can the arguments. Started with a channel to the process that started it, as the row of the Profile
 * does, it ends when that channel does.
 * With `SYSTEM_UI_PATH`, which the row gives with `serve` and which is read only with a channel, the port answers only
 * what is asked under that path.
 * `--schedules` shows the Schedules and Questions of the Host home. It needs `--allow` and is taken only with a channel: by hand, the address of the
 * port can stay when the page has ended, and another user of the machine then serve a page of the same origin.
 * `--logins` lets the page store the login of a website Account, and needs what `--schedules` needs.
 */
import type { AddressInfo } from 'node:net'
import { parseArgs } from 'node:util'
import { hostHome } from '@system/api/socket'
import { hostSession } from '../src/read.ts'
import { createSchedules } from '../src/schedules.ts'
import { createUi } from '../src/server.ts'

const PORT = 8787

function options(argv: string[]): {
  schedules?: boolean
  logins?: boolean
  port: number
  allow?: string
  names?: string
} {
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        port: { type: 'string' },
        allow: { type: 'string' },
        names: { type: 'string' },
        schedules: { type: 'boolean' },
        logins: { type: 'boolean' },
      },
    })
    const { port = String(PORT), allow = process.env.SYSTEM_UI_ALLOW, names } = values
    if (!/^\d+$/.test(port) || Number(port) > 65535) throw new Error('a port is a number from 0 to 65535')
    if (allow === '') throw new Error('--allow needs a login')
    if (names === '') throw new Error('--names needs a file')
    for (const option of ['schedules', 'logins'] as const) {
      if (!values[option]) continue
      // A proxy to a port can stay when the page has ended, and then serve the page of whoever listens there. The row, which has a channel, gives it only with `serve`, whose address goes with the page.
      if (!process.send)
        throw new Error(`--${option} is of the row alone: by hand, the address of the page can stay when it has ended, for another user to serve`)
      // Without a login anybody of this machine could ask.
      if (allow === undefined) throw new Error(`--${option} needs --allow`)
    }
    return {
      ...(values.schedules ? { schedules: true } : {}),
      ...(values.logins ? { logins: true } : {}),
      port: Number(port),
      ...(allow === undefined ? {} : { allow }),
      ...(names === undefined ? {} : { names }),
    }
  } catch (error) {
    process.stderr.write(`ui: ${(error as Error).message}\nusage: node packages/ui/bin/ui.ts [--port <n>] [--allow <login>] [--names <file>]\n`)
    process.exit(2)
  }
}

const { port, allow, names, schedules, logins } = options(process.argv.slice(2))
const shown = schedules ? createSchedules(hostHome()) : undefined
// Loaded only for this: it brings the code of the websites.
const signing = logins ? (await import('../src/logins.ts')).createLogins(hostHome()) : undefined
// What a page that was killed in a check left behind.
await signing?.stop()
/** A check of a login leads a group of its own, so neither a signal to this process nor its end reaches it, and has the login on disk until it ends. */
const stopAll = async () => void (await signing?.stop())
// However the process that started this one ends, a kill included, the channel closes.
if (process.send)
  process.on('disconnect', async () => {
    await stopAll()
    process.exit(0)
  })
// The row's: a request without it did not come through the address the row serves.
const path = process.send ? process.env.SYSTEM_UI_PATH : undefined
const server = createUi({
  ...(path === undefined ? {} : { path }),
  open: () => hostSession(hostHome()),
  ...(allow === undefined ? {} : { allow }),
  ...(names === undefined ? {} : { names }),
  ...(shown ? { schedules: shown } : {}),
  ...(signing ? { logins: signing } : {}),
})
if (signing) {
  const signals = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const
  const stop = async (signal: NodeJS.Signals) => {
    await stopAll()
    for (const one of signals) process.removeListener(one, stop)
    process.kill(process.pid, signal)
  }
  for (const one of signals) process.on(one, stop)
}
const fail = async (error: Error) => {
  process.stderr.write(`ui: ${error.message}\n`)
  await stopAll()
  process.exit(1)
}
server.on('error', fail)
server.listen(port, '127.0.0.1', () => void process.stdout.write(`ui: http://127.0.0.1:${(server.address() as AddressInfo).port}/\n`))
