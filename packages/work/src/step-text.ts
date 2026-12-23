import type { WorkerRequest } from './ports.ts'

/** The ordered step, Memory, Task, earlier texts and evidence for a text Worker. */
export function textStepContent(request: WorkerRequest): string[] {
  return [
    `Step: ${request.step}`,
    ...(request.stepInstructions ? ['', request.stepInstructions.trimEnd()] : []),
    ...(request.memory ? ['', 'Memory of this Project: facts about it that stay true, written by the operator and by coordinators.', '', request.memory.trimEnd()] : []),
    '',
    'Instructions:',
    request.instructions,
    ...(request.inputs ?? []).flatMap((input) => ['', `Text of step ${input.step}:`, input.text]),
    ...(request.evidence ? ['', 'Evidence:', request.evidence.trimEnd()] : []),
  ]
}
