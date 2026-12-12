#!/usr/bin/env node
// An offline agent for the capture hardening test (i-31). Before it behaves as the fake agent, it links the output slots named by
// `LINK:<slot>` and `LINK-OPTIONAL:<slot>` in the prompt to the file named by `TARGET:<path>`, and writes `SAFE:<slot>`. It never opens the target.
import { spawnSync } from 'node:child_process'
import { existsSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
// i-32: a Codex Worker replaces its staged auth.json with a link to `TARGET:<path>` (the prompt says so with `LINK-AUTH`); it never opens the target.
if (process.env.CODEX_HOME && args.join(' ').includes('LINK-AUTH')) {
  const auth = join(process.env.CODEX_HOME, 'auth.json')
  rmSync(auth, { force: true })
  symlinkSync(/TARGET:(\S+)/.exec(args.join(' '))[1], auth)
}
const prompt = args[0] === 'exec' ? args.at(-1) : args[args.indexOf('-p') + 1]
if (prompt) {
  const target = /TARGET:(\S+)/.exec(prompt)?.[1]
  const paths = new Map([...prompt.matchAll(/^- ([a-z][a-z0-9-]*) \((?:optional, )?the file (\/[^)]+)\)$/gm)].map(([, slot, path]) => [slot, path]))
  for (const [, slot] of prompt.matchAll(/LINK(?:-OPTIONAL)?:([a-z][a-z0-9-]*)/g)) symlinkSync(target, paths.get(slot))
  for (const [, slot] of prompt.matchAll(/SAFE:([a-z][a-z0-9-]*)/g)) writeFileSync(paths.get(slot), `safe ${slot}\n`)
}
// The Sandbox hides the checkout, so the test copies both scripts into one directory; a sibling `fake-agent.mjs` wins.
const here = dirname(fileURLToPath(import.meta.url))
const fake = existsSync(join(here, 'fake-agent.mjs')) ? join(here, 'fake-agent.mjs') : join(here, '..', '..', 'runtime-cli', 'tests', 'fake-agent.mjs')
process.exit(spawnSync(process.execPath, [fake, ...args], { stdio: 'inherit' }).status ?? 1)
