#!/usr/bin/env node
/** One answer about one pull request into `dev`, asked from a checkout of its repository. It reaches the Host through the socket in `SYSTEM_HOME` (default `~/.system`). */
import { call, hostHome, socketPath } from '@system/api/socket'
import { run } from '../src/index.ts'

process.exitCode = await run(process.argv.slice(2), {
  directory: process.cwd(),
  call: (name, params) => call(socketPath(hostHome()), name, params),
  stdout: line => void process.stdout.write(`${line}\n`),
  stderr: line => void process.stderr.write(`${line}\n`),
})
