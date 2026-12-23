import type { WorkerRequest } from '@system/work'

/** The shared prompt: the role, step, Memory, Task and the instructions for its kind of result. */
export function prompt(request: WorkerRequest, worktree: string): string {
  if (request.produces === 'text') return [
    'You are a Worker for System, a work control plane, that writes a text. Complete this one step, then stop.',
    'You change no repository, and nothing you write to disk is kept.',
    ...(request.base ? [`Your working directory is a git checkout of commit ${request.base.commit}; what you change there is thrown away.`] : []),
    '',
    ...textStepContent(request),
    '',
    `Your working directory is ${worktree}.`,
    'Do not read or change anything outside the working directory.',
    'A command you run may write to the system\'s temporary directory: leave `TMPDIR` as it is.',
    'Run each command in the foreground and wait for it, however long it takes while it keeps printing; do not start background jobs or monitors.',
    '',
    'End with the structured result: status "done" when the text is complete, or "blocked" with the reason when you cannot complete it.',
    'Put the whole text in text of the final result, in Markdown, and reason is one line saying what it is.',
  ].join('\n')
  return [
    'You are a Worker for System, a work control plane. Complete this one step, then stop.',
    '',
    `Step: ${request.step}`,
    ...(request.stepInstructions ? ['', request.stepInstructions.trimEnd()] : []),
    ...(request.memory ? ['', 'Memory of this Project: facts about it that stay true, written by the operator and by coordinators.', '', request.memory.trimEnd()] : []),
    '',
    'Instructions:',
    request.instructions,
    '',
    `Your working directory is ${worktree}.`,
    `It is a git checkout of commit ${request.kept ?? request.base!.commit}. Make your changes there and leave them in the working tree: System captures the working tree as one commit.`,
    ...(request.kept === undefined ? [] : [
      `An earlier Worker of this step was stopped midway, and its files are in the working tree, as commit ${request.kept} on the base commit ${request.base!.commit}. They may be half written or wrong. See them with \`git diff ${request.base!.commit}\` before you go on.`,
      'You are responsible for the whole result and every acceptance criterion, whoever wrote which part: keep, correct or remove what you find.',
    ]),
    'Committing is not needed, and the sandbox may refuse it. Do not push, stash or open pull requests.',
    '',
    'Do not read or change anything outside the working directory.',
    'A command you run may write to the system\'s temporary directory: leave `TMPDIR` as it is.',
    'Run each command in the foreground and wait for it, however long it takes while it keeps printing; do not start background jobs or monitors.',
    `Run this Check in your working directory before you report: \`${request.check!.run}\`. Fix your change until it passes. If you cannot make it pass, report the affected criteria as unmet or blocked and say what failed. This is a Preflight; System still runs the Check on the exact candidate, and only that run is a Verdict.`,
    '',
    'End with the structured result: status "done" when the change is complete, or "blocked" with the reason when you cannot complete it.',
    'Include criteria: exactly one entry for every acceptance criterion, with its id, status (met, unmet or blocked) and nonempty evidence. Evidence for met names something a reader can open: a test, a file and line, or a command with its output. Name a file by its path in the repository.',
  ].join('\n')
}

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
