#!/usr/bin/env node
/** The command line: `system <operation> ...`. It reaches the Host through the socket in `SYSTEM_HOME` (default `~/.system`). */
import { hostHome, request, socketPath } from '@system/api/socket'
import { run } from '../src/index.ts'

const status = await run(process.argv.slice(2), {
  call: (name, params, timeoutMs) => request(socketPath(hostHome()), name, params, timeoutMs),
  stdout: (text) => void process.stdout.write(text),
  stderr: (text) => void process.stderr.write(text),
  readStdin: async () => {
    const chunks: Buffer[] = []
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
    return Buffer.concat(chunks).toString('utf8')
  },
})
process.exitCode = status
