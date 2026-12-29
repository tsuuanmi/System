#!/usr/bin/env node
/**
 * A stand-in for the `ssh` command, put on PATH as `ssh`. It refuses what the runner must not leave out, and runs the
 * command line in another home on this machine, with nothing of the caller's environment. It knows the destinations
 * `checks@<host>` with a file `<host>.json` beside the link, which says which home, and what goes wrong: `faults` maps a
 * request to a fault for every call, or to a list, one for each call in turn. `env` is what the shell of that machine sets,
 * and `within` a command that runs the command line, as `bwrap` for a machine with processes of its own. A line for each
 * call, with its options, its command line, its environment, the config it asks with and the header of its bundle, goes to `<host>.log`.
 */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const here = dirname(process.argv[1])
const calls = () =>
  existsSync(log)
    ? readFileSync(log, 'utf8')
        .split('\n')
        .slice(0, -1)
        .map((line) => JSON.parse(line))
    : []
const fail = (why) => {
  process.stderr.write(`${why}\n`)
  process.exit(255)
}

const options = {}
const args = process.argv.slice(2)
while (args[0] !== '--') {
  const flag = args.shift()
  if (flag === '-T') continue
  if (flag !== '-o') fail(`unknown option ${flag}`)
  const [key, value] = args.shift().split('=')
  options[key] = value
}
const [, destination, command, ...rest] = args
if (options.BatchMode !== 'yes' || options.StrictHostKeyChecking !== 'yes' || options.ForwardAgent !== 'no' || options.GSSAPIDelegateCredentials !== 'no')
  fail('the options leave the peer unverified, may ask, or forward the agent or a ticket')
if (!(options.ConnectTimeout > 0) || !(options.ServerAliveInterval > 0) || !(options.ServerAliveCountMax > 0)) fail('no limit on connecting or on silence')
const host = /^checks@([a-z0-9-]+)$/.exec(destination)?.[1]
if (!existsSync(join(here, `${host}.json`)) || !command || rest.length) fail(`could not resolve ${destination}`)
const plan = JSON.parse(readFileSync(join(here, `${host}.json`), 'utf8'))
const log = join(here, `${host}.log`)

let input = ''
for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk
const { request, attempt, bundle, config } = JSON.parse(input)
const turn = calls().filter((call) => call.request === request).length
appendFileSync(
  log,
  `${JSON.stringify({ request, attempt, options: process.argv.slice(2, -2), command, sent: Object.keys(process.env), env: process.env, config, ...(bundle && { bundle: Buffer.from(bundle, 'base64').toString('latin1').split('\n\n')[0] }) })}\n`,
)
const planned = plan.faults?.[request]
const fault = Array.isArray(planned) ? planned[turn] : planned

if (fault === 'down') fail('connection refused')
if (fault === 'hang') await delay(600_000)
if (fault?.gather) {
  // The connection is lost when so many calls hang on it. A line says so for each that was still waiting then.
  while (calls().filter((call) => call.request === request).length < fault.gather) await delay(50)
  appendFileSync(log, `${JSON.stringify({ request: 'gathered' })}\n`)
  fail('connection reset')
}
if (fault?.answer !== undefined) {
  process.stdout.write(fault.answer)
  process.exit(0)
}
if (fault?.long) {
  process.stdout.write('x'.repeat(fault.long), () => process.exit(0))
  await delay(600_000)
}
const path = process.env.PATH.split(':')
  .filter((entry) => entry !== here)
  .join(':')
const [file, ...words] = [...(plan.within ?? []), '/bin/sh', '-c', command]
const child = spawn(file, words, { env: { PATH: path, HOME: plan.home, ...plan.env }, stdio: 'pipe', detached: true })
// Passed on, not shared: when this process is killed, what the command still holds is no output of ssh.
child.stderr.pipe(process.stderr)
child.stdin.on('error', () => {}).end(input)
let stdout = ''
child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk))
const [status] = await once(child, 'exit')
// The connection ends, and with it what the call left in its session. What still runs then holds none of its output.
try {
  process.kill(-child.pid, 'SIGKILL')
} catch {
  // Nothing was left.
}
for (const output of [child.stdout, child.stderr]) if (!output.readableEnded) await once(output, 'end')
if (fault === 'lost') fail('connection reset')
const patched = fault?.patch ? JSON.stringify(merge(JSON.parse(stdout), fault.patch)) : stdout
process.stdout.write(fault?.pad ? patched.padEnd(fault.pad) : patched)
process.exitCode = status ?? 255

function merge(value, patch) {
  for (const [key, change] of Object.entries(patch)) value[key] = change && typeof change === 'object' && value[key] ? merge(value[key], change) : change
  return value
}
