import type { WorkerRequest } from '@system/work'
import { textStepContent } from '@system/work/step-text'

/** A website returns the text directly, without a coding CLI's result envelope. */
export function websitePrompt(request: WorkerRequest): string {
  return [
    'You are a Worker for System, a work control plane, that writes a text. Complete this one step, then stop.',
    '',
    ...textStepContent(request),
    '',
    'Answer with the text itself, in Markdown. Do not wrap it in JSON or in a code block.',
  ].join('\n')
}
