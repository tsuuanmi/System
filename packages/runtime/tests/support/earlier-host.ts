/** A Host of its own that runs one CLI Worker's Attempt until the contract test kills it. Arguments: the row, and `{config, request}` as JSON. */
import { join } from 'node:path'
import { boot } from '@deepseek-ai/dsh-app-boot'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { claudeCodeWorkers } from '../../src/claude-code.ts'
import { codexWorkers } from '../../src/codex.ts'
import { here } from './index.ts'

const [row, json] = process.argv.slice(2)
const { config, request } = JSON.parse(json!)
const ctx = await boot('runtime-test', join(here, 'subprocess.yml'), [])
const workers = row === 'codex' ? codexWorkers : claudeCodeWorkers
const [worker] = workers(config, { subprocess: ctx.get('subprocess') as SubprocessRuntime })
await worker!.run({ ...request, signal: new AbortController().signal })
