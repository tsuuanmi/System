import type { WorkerRequest } from '@system/work'
import { textStepContent } from '@system/work/step-text'

/** What either prompt says of the time limit; nothing for an Attempt without one. */
const timeLimit = (limit: string | undefined) => (limit === undefined ? [] : [
  `This Attempt started just now and is stopped after ${limit}, whatever it is doing. Use the time the step needs, its tests included; before the limit, finish what you are on, leave the change or the text coherent and report what remains.`,
])

/**
 * The prompt of the CLI Workers: the role, the earlier session a repair goes on in, step, Memory, Task and the instructions for its kind of result.
 * `limit` is the time limit of the Attempt in words.
 */
export function prompt(request: WorkerRequest, worktree: string, limit: string | undefined): string {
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
    ...timeLimit(limit),
    '',
    'End with the structured result: status "done" when the text is complete, or "blocked" with the reason when you cannot complete it.',
    'Put the whole text in text of the final result, in Markdown, and reason is one line saying what it is.',
  ].join('\n')
  return [
    'You are a Worker for System, a work control plane. Complete this one step, then stop.',
    '',
    ...(request.continues ? [
      'This goes on from your earlier work in this session: you wrote the change that the Task below repairs.',
      `Your directory of that time is gone; use only the one named below. Others may have changed files since: \`git diff ${request.continues.commit} HEAD\` shows what differs from what you left.`,
      'Check each finding against the code before you act on it. Where one is wrong, change nothing for it and say why in the evidence of its criterion.',
      '',
    ] : []),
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
    ...timeLimit(limit),
    `Before you report, run the tests your change can affect and the typecheck, where the repository has one, and fix your change until they pass. If you cannot make them pass, report the affected criteria as unmet or blocked and say what failed. Do not run the whole Check, \`${request.check!.run}\`, unless that command is the only way to run the tests: System runs it on the exact candidate, and only that run is a Verdict.`,
    '',
    'End with the structured result: status "done" when the change is complete, or "blocked" with the reason when you cannot complete it.',
    'Include criteria: exactly one entry for every acceptance criterion, with its id, status (met, unmet or blocked) and nonempty evidence. Evidence for met names something a reader can open: a test, a file and line, or a command with its output. Name a file by its path in the repository.',
  ].join('\n')
}
