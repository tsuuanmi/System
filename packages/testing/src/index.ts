/**
 * The `fakes` row: a scripted Worker and verifier for offline tests and
 * demonstrations. Disabled in the System bundle; a profile patch enables it.
 *
 * Environment hooks for tests and the fake publisher's state file: see
 * the package README, their one home.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import type { Artifacts } from '@system/artifacts/contract'
import type { FailureFields, VerifyResult, WorkerRequest } from '@system/work'
import { CLOCKS, systemPath, type Capabilities } from '@system/work/contract'
import { z } from 'zod'

export const name = 'system-fakes'
export const inject = ['capabilities', 'artifacts']

export interface Config {
  workers?: string[]
  /** Refs of the fake Workers (default `fake-worker`); `a/x` is an Account of the Provider `a`. Each has the capabilities of `workers`. */
  workerRefs?: string[]
  verifiers?: string[]
  effects?: string[]
}

const VERDICTS = ['pass', 'fail', 'inconclusive', 'error'] as const

export function apply(ctx: Context, config: Config = {}): void {
  const capabilities = ctx.get('capabilities') as Capabilities
  const artifacts = ctx.get('artifacts') as Artifacts
  const dispose = [
    artifacts.registerKind({
      kind: 'fake-output',
      schemaVersion: 1,
      content: z
        .object({
          stepId: z.string(),
          slot: z.string(),
          inputs: z.record(z.string(), z.string()),
          attemptId: z.string(),
          state: z.enum(['complete', 'partial']),
        })
        .strict(),
    }),
    artifacts.registerKind({ kind: 'fake-criteria', schemaVersion: 1, content: z.object({ capability: z.string(), name: z.string() }).strict() }),
  ]
  /** A `fake-criteria@1` Artifact: the fake verifier's criteria and evidence. */
  const note = async (capability: string, name: string) =>
    (
      await artifacts.put({
        kind: 'fake-criteria',
        schemaVersion: 1,
        content: { capability, name },
        classification: 'public',
        producer: { type: 'verifier', ref: 'fake-verifier' },
      })
    ).id
  const put = async (request: WorkerRequest, slot: string, state: 'complete' | 'partial') =>
    (
      await artifacts.put({
        kind: 'fake-output',
        schemaVersion: 1,
        content: { stepId: request.stepId, slot, inputs: request.inputs, attemptId: request.attemptId, state },
        inputs: Object.values(request.inputs),
        classification: 'public',
        producer: { type: 'worker', ref: 'fake-worker' },
        workId: request.workId,
        attemptId: request.attemptId,
      })
    ).id
  const ending: ((report: { signedIn: boolean; detail: string }) => void)[] = []
  const workerRun = (ref: string): Parameters<Capabilities['registerWorker']>[0] => ({
    ref,
    // It runs no process: a lost attempt of it is gone at once.
    async gone() {
      return true
    },
    capabilities: config.workers ?? [],
    // SYSTEM_FAKE_SIGNIN_LOG: a sign-in `wait` that stays until a `cancel` ends it; each call is a line of the file.
    ...(process.env.SYSTEM_FAKE_SIGNIN_LOG
      ? {
          async signIn(step: { step: string; cancel?: boolean }) {
            const log = process.env.SYSTEM_FAKE_SIGNIN_LOG!
            if (step.step !== 'wait') throw new Error('the fake sign-in only waits')
            appendFileSync(log, `${step.cancel ? 'cancel' : 'wait'} ${ref}\n`)
            const report = { signedIn: false, detail: 'cancelled' }
            if (step.cancel) {
              for (const end of ending) end(report)
              ending.length = 0
              return report
            }
            return new Promise<typeof report>((resolve) => ending.push(resolve))
          },
        }
      : {}),
    async run(request) {
      if (process.env.SYSTEM_FAKE_LOG) appendFileSync(process.env.SYSTEM_FAKE_LOG, `${request.workId} ${request.stepId} ${request.attemptId}\n`)
      if (process.env.SYSTEM_FAKE_CRASH_AT === request.stepId) process.kill(process.pid, 'SIGKILL')
      if (process.env.SYSTEM_FAKE_FAIL === request.stepId && (!process.env.SYSTEM_FAKE_FAIL_REF || ref.split('/')[0] === process.env.SYSTEM_FAKE_FAIL_REF)) {
        // SYSTEM_FAKE_FAIL_KIND scripts the failure fields (`failure@1`) the failed attempt carries; without it none.
        const kind = process.env.SYSTEM_FAKE_FAIL_KIND
        return { status: 'failed', outputs: {}, reason: 'scripted failure', ...(kind ? { failure: { kind } as FailureFields } : {}) }
      }
      const held = process.env.SYSTEM_FAKE_HOLD_AT === request.stepId && process.env.SYSTEM_FAKE_HOLD_FILE
      if (held) {
        while (!existsSync(held) && !request.signal.aborted) await new Promise((resolve) => setTimeout(resolve, CLOCKS.holdFilePollMs))
      }
      if (process.env.SYSTEM_FAKE_SLEEP_AT === request.stepId || (held && request.signal.aborted)) {
        await new Promise<void>((resolve) => {
          if (request.signal.aborted) resolve()
          else request.signal.addEventListener('abort', () => resolve(), { once: true })
        })
        const partial = await put(request, request.outputs[0]!, 'partial')
        return { status: 'cancelled', outputs: {}, partial: { [request.outputs[0]!]: partial }, reason: 'stopped when cancelled' }
      }
      const outputs: Record<string, string> = {}
      for (const slot of request.outputs) outputs[slot] = await put(request, slot, 'complete')
      const logBytes = Number(process.env.SYSTEM_FAKE_LOG_BYTES ?? 0)
      const log =
        logBytes > 0
          ? (
              await artifacts.putBytes({
                kind: 'file',
                schemaVersion: 1,
                data: Uint8Array.from({ length: logBytes }, (_, i) => i % 251),
                mediaType: 'application/octet-stream',
                classification: 'public',
                producer: { type: 'worker', ref: 'fake-worker' },
                workId: request.workId,
                attemptId: request.attemptId,
              })
            ).id
          : undefined
      return { status: 'succeeded', outputs, executor: { ref }, ...(log ? { log } : {}) }
    },
  })
  for (const ref of config.workerRefs ?? ['fake-worker']) dispose.push(capabilities.registerWorker(workerRun(ref)))
  dispose.push(
    capabilities.registerVerifier({
      ref: 'fake-verifier',
      version: '1',
      capabilities: config.verifiers ?? [],
      accepts: ['fake-output'],
      environment: () => 'test',
      async criteria(request) {
        return note(request.capability, request.name)
      },
      async verify(request): Promise<VerifyResult> {
        const verdict = (VERDICTS as readonly string[]).includes(process.env.SYSTEM_FAKE_VERDICT ?? '')
          ? (process.env.SYSTEM_FAKE_VERDICT as VerifyResult['verdict'])
          : 'pass'
        const evidence = await note(request.capability, `evidence for ${request.subject}`)
        return { verdict, reason: `scripted ${verdict}`, subject: request.subject, criteria: request.criteria, evidence: [evidence] }
      },
    }),
  )
  const published = systemPath(ctx, 'fake-effects.json')
  const read = (): Record<string, string> => (existsSync(published) ? (JSON.parse(readFileSync(published, 'utf8')) as Record<string, string>) : {})
  dispose.push(
    capabilities.registerEffect({
      ref: 'fake-publisher',
      version: '1',
      capabilities: config.effects ?? [],
      accepts: ['fake-output'],
      validate: () => undefined,
      approval: () => undefined,
      async apply(intent) {
        writeFileSync(published, JSON.stringify({ ...read(), [intent.operationId]: intent.subject }))
        return { state: 'applied', reason: 'published (fake)', detail: { subject: intent.subject } }
      },
      async reconcile(intent) {
        const subject = read()[intent.operationId]
        return subject ? { state: 'applied', reason: 'found (fake)', detail: { subject } } : { state: 'absent', reason: 'not published (fake)' }
      },
    }),
  )
  ctx.effect(
    () => () => {
      for (const d of dispose) d()
    },
    'fake registrations',
  )
}
