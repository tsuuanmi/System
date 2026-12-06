/**
 * Shared by the attempt-*.test.ts files: the fake site, the account and request builders and the scratch directory.
 * The tests are split over files so the runner runs them in separate processes at the same time (web-2).
 * An attempt always runs on a private Xvfb the Account's browser session starts, so no file needs a display of its own.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after } from 'node:test'
import type { Artifacts } from '@system/artifacts/contract'
import { CONVERSATION_KIND, TASK_KIND, conversationSchema, taskSchema, type Conversation, type WorkerRequest, type WorkerResult } from '@system/work'
import { CHROME, skipHeaded } from '../../testing/support/headed.ts'
import { memoryArtifacts } from '../../testing/support/memory.ts'
import { realSubprocess } from '../../testing/support/process.ts'
import { TIMEOUT_DEFAULTS, webDefaults, type WebConfig } from '../src/config.ts'
import type { Display } from '../src/display.ts'
import { BrowserSession } from '../src/session.ts'
import type { launch } from '../src/launch.ts'
import { webWorker, type WebAccount } from '../src/worker.ts'
import { FakeChatGpt, type FakeOptions } from './fake-chatgpt.ts'
import { CHATGPT } from './chatgpt-site.ts'

export const skip = skipHeaded
export const root = mkdtempSync(join(tmpdir(), 'system-attempt-'))
const fakes: FakeChatGpt[] = []
/**
 * The fake site with these options, stopped after the file's tests. The Procedures never press Copy: the page shows the code widget
 * with its labelled header, as the live site does.
 */
export async function site(options: FakeOptions = {}): Promise<FakeChatGpt> {
  const fake = new FakeChatGpt({ thinkMs: 100, codeWidget: true, ...options })
  await fake.start()
  fakes.push(fake)
  return fake
}
after(async () => {
  await Promise.all(fakes.map((fake) => fake.stop()))
  rmSync(root, { recursive: true, force: true })
})

/** An answer that fills each of `slots` with a labelled block, as the prompt asks. */
export const blocks = (...slots: string[]) =>
  ['Here is the **answer**.', '', ...slots.flatMap((slot) => ['```' + slot, `content of ${slot}`, 'second line', '```', ''])].join('\n')

let count = 0
const next = () => count++
export const memory = () => memoryArtifacts({ ...TASK_KIND, content: taskSchema }, { ...CONVERSATION_KIND, content: conversationSchema })

export function web(fake: FakeChatGpt, extra: Partial<WebConfig> = {}): WebConfig {
  return {
    ...webDefaults(join(root, `profile-${next()}`), CHATGPT.map),
    url: `${fake.origin}/`,
    executablePath: CHROME,
    timeouts: { load: 10, answer: 20, stable: 0.5 },
    ...extra,
  }
}
export const account = (config: WebConfig, extra: Partial<WebAccount> = {}): WebAccount => ({
  ref: 'web/chatgpt/default',
  capabilities: ['research'],
  command: CHROME,
  version: async () => 'fake',
  site: CHATGPT,
  web: config,
  subprocess: realSubprocess(),
  ...extra,
})
export function request(inputs: Record<string, string>, outputs: string[], signal = new AbortController().signal, tier?: string): WorkerRequest {
  return {
    workId: 'work:test',
    attemptId: `attempt:${next()}`,
    stepId: 'research',
    capabilities: tier ? ['research', `tier.${tier}`] : ['research'],
    inputs,
    outputs,
    signal,
  }
}
export async function task(artifacts: Artifacts, instructions: string, note?: string): Promise<string> {
  const producer = { type: 'operator' as const, ref: 'tester' }
  const context =
    note === undefined
      ? []
      : [
          (
            await artifacts.putBytes({
              kind: 'file',
              schemaVersion: 1,
              data: new TextEncoder().encode(note),
              mediaType: 'text/plain',
              classification: 'local-private',
              producer,
            })
          ).id,
        ]
  return (
    await artifacts.put({
      ...TASK_KIND,
      content: { instructions, ...(context.length ? { context } : {}) },
      ...(context.length ? { inputs: context } : {}),
      classification: 'local-private',
      producer,
    })
  ).id
}
/** One attempt on a fake site with `options`; `answer` defaults to a block for each of `outputs`. */
export async function run(
  options: FakeOptions = {},
  outputs = ['report'],
  more: {
    config?: Partial<WebConfig>
    signal?: AbortSignal
    tier?: string
    extra?: Partial<WebAccount>
    instructions?: string
    note?: string
    started?: (fake: FakeChatGpt) => void
  } = {},
) {
  const fake = await site({ answer: blocks(...outputs), ...options })
  more.started?.(fake)
  const { artifacts } = memory()
  const config = web(fake, more.config)
  const worker = webWorker(account(config, more.extra), artifacts, join(root, 'attempts'))
  const result = await worker.run(
    request({ task: await task(artifacts, more.instructions ?? 'Explain the fake topic.', more.note) }, outputs, more.signal, more.tier),
  )
  return { artifacts, result, fake, config }
}
export const text = async (artifacts: Artifacts, id: string) => Buffer.from(await artifacts.readBytes(id)).toString('utf8')
export const conversationOf = (artifacts: Artifacts, result: WorkerResult, slot: 'outputs' | 'partial' = 'outputs') => {
  const read = artifacts.get(result[slot]!.conversation!)
  if (read.state !== 'stored') throw new Error('not stored')
  return { occurrences: read.occurrences, content: read.envelope.content as Conversation }
}
export const evidenceOf = async (artifacts: Artifacts, result: WorkerResult) => JSON.parse(await text(artifacts, result.partial!.evidence!))
/** Polls a condition: the way a test waits, never a fixed sleep. */
export const eventually = async (what: () => boolean | Promise<boolean>, message: string) => {
  for (let i = 0; i < 400; i++) {
    if (await what()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail(message)
}

/**
 * An Account's browser session on stand-ins: no Chrome and no Xvfb start. `launcher` is what starts Chrome (the default
 * throws, so a test that must not reach it fails there); `stopped` counts the displays that were ended.
 */
export function standInSession(config: WebConfig, launcher?: typeof launch) {
  const state = { launches: 0, stopped: 0 }
  const session = new BrowserSession({
    web: config,
    subprocess: realSubprocess(),
    display: async (): Promise<Display> => ({
      display: ':stand-in',
      pid: 0,
      env: {},
      stop: async () => {
        state.stopped += 1
      },
    }),
    launcher: async (...args) => {
      state.launches += 1
      if (!launcher) throw new Error('the launcher must not be called')
      return launcher(...args)
    },
  })
  return { session, state }
}
/** A launch config for a test that starts no Chrome. */
export const idleConfig = (name: string): WebConfig => ({
  ...webDefaults(join(root, name), CHATGPT.map),
  timeouts: { ...TIMEOUT_DEFAULTS },
})

/** A stand-in for a Chrome the launcher started: a process of its own group that holds the profile's lock, as Chrome's SingletonLock does. */
export function standInChrome(profileDir: string): number {
  const child = spawn('sleep', ['300'], { detached: true, stdio: 'ignore' })
  child.unref()
  mkdirSync(profileDir, { recursive: true })
  symlinkSync(`host-${child.pid}`, join(profileDir, 'SingletonLock'))
  return child.pid!
}
export const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
