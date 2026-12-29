#!/usr/bin/env node
/**
 * A `codex exec` that never finishes. It reads the prompt on stdin, starts a process of its own, and writes the file
 * `pids` of its line `FAKE {json}` once both run. It ends by itself after five minutes, so a failed test leaves nothing.
 */
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'

let prompt = ''
for await (const chunk of process.stdin) prompt += chunk
const { pids } = JSON.parse(
  prompt
    .split('\n')
    .find((l) => l.startsWith('FAKE '))
    .slice(5),
)
const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300_000)'], { stdio: 'ignore' })
await new Promise((started) => child.once('spawn', started))
writeFileSync(pids, '')
setTimeout(() => process.exit(1), 300_000)
