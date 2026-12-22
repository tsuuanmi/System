#!/usr/bin/env node
/** One run of the command, for a timer. It reaches the Host through the socket in `SYSTEM_HOME` (default `~/.system`). */
import { call, hostHome, socketPath } from '@system/api/socket'
import { run } from '../src/index.ts'

const home = hostHome()
process.exitCode = await run({
  home,
  call: (name, params) => call(socketPath(home), name, params),
  stdout: line => void process.stdout.write(`${line}\n`),
  stderr: line => void process.stderr.write(`${line}\n`),
})
