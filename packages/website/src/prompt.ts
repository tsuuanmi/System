import type { WorkerRequest } from '@system/work'
import { textStepContent } from '@system/work/step-text'

/**
 * A website returns the text directly, without a coding CLI's result envelope. It is not given the Memory of the Project,
 * whose facts of the machine and the repository would go to an outside company.
 */
export function websitePrompt({ memory: _, ...request }: WorkerRequest): string {
  return [
    'You are a Worker for System, a work control plane, that writes a text. Complete this one step, then stop.',
    '',
    ...textStepContent(request),
    '',
    'Answer with the text itself, in Markdown. Do not wrap it in JSON or in a code block.',
  ].join('\n')
}
