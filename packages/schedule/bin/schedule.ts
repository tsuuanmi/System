#!/usr/bin/env node
/** The schedule client: `schedule fire|check|install --file <declaration>`. It reaches the Host through the socket in `SYSTEM_HOME` (default `~/.system`). */
import { hostHome, request, socketPath } from '@system/api/socket'
import { run } from '../src/index.ts'

const home = hostHome()
const status = await run(process.argv.slice(2), {
  call: (name, params) => request(socketPath(home), name, params),
  home,
  stdout: (text) => void process.stdout.write(text),
  stderr: (text) => void process.stderr.write(text),
})
process.exitCode = status
