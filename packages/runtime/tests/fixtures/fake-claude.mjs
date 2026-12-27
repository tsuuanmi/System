#!/usr/bin/env node
/** Stands in for the `claude` CLI in tests, as a program: `claude-answers.mjs` says what it does. */
import { claude } from './claude-answers.mjs'

const status = await claude({
  argv: process.argv.slice(2),
  env: process.env,
  cwd: process.cwd(),
  async input() {
    let prompt = ''
    for await (const chunk of process.stdin) prompt += chunk
    return prompt
  },
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
})
if (status !== undefined) process.exit(status)
