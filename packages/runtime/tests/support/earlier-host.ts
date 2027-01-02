/** A Host of its own that runs one CLI Worker's Attempt until the contract test kills it. Arguments: the row, and `{config, request}` as JSON. */
import { join } from 'node:path'
import { boot } from '@deepseek-ai/dsh-app-boot'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { antigravityWorkers, type Deps } from '../../src/antigravity.ts'
import { claudeCodeWorkers } from '../../src/claude-code.ts'
import { codexWorkers } from '../../src/codex.ts'
import { standInCredentials } from './claude.ts'
import { agyModeOf } from './index.ts'

const [row, json] = process.argv.slice(2)
const { config, request } = JSON.parse(json!)
const ctx = await boot('runtime-test', join(import.meta.dirname, '..', 'subprocess.yml'), [])
const agy = (config: unknown, deps: Deps) => antigravityWorkers(config, { ...deps, modeOf: agyModeOf })
const workers = row === 'antigravity' ? agy : row === 'codex' ? codexWorkers : claudeCodeWorkers
const [worker] = workers(config, { subprocess: ctx.get('subprocess') as SubprocessRuntime, credentials: standInCredentials })
await worker!.run({ ...request, signal: new AbortController().signal })
