/** The verifiers row contributes the deterministic citation and engineering Workers through the Work registry. */
import type { Context } from '@deepseek-ai/cordis'
import type { Worker } from '@system/work'
import { settleAttempt } from '@system/work/processes'
import { checkCitations, writeQuotations, type ResolveAddress } from './citations.ts'
import { engineeringWorkers } from './engineering.ts'

/** The resolver seam is for tests; the Profile always uses the public-address resolver. */
export function citationWorkers(resolve?: ResolveAddress): Worker[] {
  return ['note', 'gate', 'quote'].map((mode) => ({
    ref: `citations/${mode}`,
    runtime: 'citations',
    capabilities: [`citations.${mode}`, 'tier.economy', 'tier.standard', 'tier.frontier'],
    // Of all a citation step starts, only the program that reads a PDF is a process of its own; the rest ends with the Host.
    settle: (attempt) => settleAttempt(attempt),
    async run(request) {
      if (request.signal.aborted) return { status: 'cancelled', reason: 'citation check cancelled' }
      if (mode === 'quote') {
        if (request.produces !== 'text' || (request.inputs?.length ?? 0) < 2)
          return { status: 'failed', reason: 'quoting needs the text to complete and at least one checked text' }
        const [text, ...checked] = request.inputs!
        const result = writeQuotations(text!, checked)
        return 'reason' in result ? { status: 'failed', reason: result.reason } : { status: 'succeeded', text: result.text }
      }
      const [text, ...earlier] = request.inputs ?? []
      if (request.produces !== 'text' || !text || (mode === 'gate' && earlier.length))
        return { status: 'failed', reason: mode === 'gate' ? 'citation check needs exactly one earlier text' : 'citation check needs an earlier text' }
      try {
        const result = await checkCitations(text, request.signal, resolve, earlier, request.attempt)
        return {
          status: mode === 'gate' && result.verdict === 'fail' ? 'failed' : 'succeeded',
          text: result.text,
          ...(mode === 'gate' && result.verdict === 'fail' ? { reason: result.reason } : {}),
        }
      } catch (error) {
        return request.signal.aborted
          ? { status: 'cancelled', reason: 'citation check cancelled' }
          : { status: 'failed', reason: `citation check failed: ${error instanceof Error ? error.message : String(error)}` }
      }
    },
  }))
}

export const name = 'verifiers'
export const inject = ['work', 'subprocess']

export function apply(ctx: Context): void {
  for (const worker of [...citationWorkers(), ...engineeringWorkers(ctx.subprocess)]) ctx.effect(() => ctx.work.registerWorker(worker))
}
