/**
 * The program Workers of the `engineering` Workflow. `measure` and `faults` each run one command of a case, a file of
 * the repository at the pinned commit, in a checkout of that commit; `verdict` compares what they printed with the
 * limits of the case and puts the table before the report.
 */
import type { SubprocessHandle, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { git, type GitTree } from '@system/git'
import type { Worker, WorkerRequest, WorkerResult } from '@system/work'
import { ATTEMPT_ENV, endProcesses, exitStatus, inNamespace, probeNamespace } from '@system/work/processes'
import { mkdirSync } from 'node:fs'
import { mkdir, readdir, realpath, symlink } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { checkOut, discardScratch, gitEnv, makeScratch, settleScratch } from './scratch.ts'

const line = z.string().regex(/^[^\r\n]*\S[^\r\n]*$/, 'expected one line of text')
const caseSchema = z
  .object({
    id: line,
    system: line,
    limits: z.array(z.object({ id: line, statement: line, unit: line, max: z.number().optional(), min: z.number().optional() }).strict()).min(1),
    measure: z.string().regex(/\S/, 'expected a command'),
    faults: z.string().regex(/\S/, 'expected a command'),
    /** Whether `faults` may run once more after a stop of the Host cut it off at any point. */
    faultsRepeatable: z.boolean().optional(),
  })
  .strict()
  .superRefine(({ limits }, ctx) =>
    limits.forEach((limit, index) => {
      if ((limit.max === undefined) === (limit.min === undefined))
        ctx.addIssue({ code: 'custom', path: ['limits', index], message: `expected one of max and min, found ${limit.max === undefined ? 'neither' : 'both'}` })
      if (limits.findIndex((one) => one.id === limit.id) !== index)
        ctx.addIssue({ code: 'custom', path: ['limits', index, 'id'], message: `repeated ID ${limit.id}` })
    }),
  )
type Case = z.infer<typeof caseSchema>
type Measurement = { value: number; source: string } | { unknown: string }

const TIMES = z.object({
  since: z.iso.datetime({ offset: true, error: 'expected an ISO time, such as 2026-01-31T00:00:00Z' }),
  until: z.iso.datetime({ offset: true, error: 'expected an ISO time, such as 2026-01-31T00:00:00Z' }),
})
/** The time limit of a command: a backstop for one that hangs, not a budget. */
const COMMAND_MS = 30 * 60_000
const GRACE_MS = 5_000
/** How long the subprocess service may take to end what is left of a command. */
const GONE_MS = 30_000
const STDOUT_BYTES = 64 * 1024
/** How much of the end of each stream the report's Worker reads. */
const TAIL_CHARS = 8 * 1024

const one = (text: string) => text.replace(/\s+/g, ' ').trim()
const message = (error: unknown) => one(error instanceof Error ? error.message : String(error))
/** A zod path as an operator writes it: `limits[0].max`. */
const at = (path: readonly PropertyKey[]) =>
  path
    .map((part) => (typeof part === 'number' ? `[${part}]` : `.${String(part)}`))
    .join('')
    .replace(/^\./, '')
const issues = (error: z.ZodError) =>
  error.issues
    .flatMap((issue) =>
      issue.code === 'unrecognized_keys' ? issue.keys.map((key) => `${at([...issue.path, key])}: unknown field`) : [`${at(issue.path)}: ${issue.message}`],
    )
    .join('; ')

/**
 * The file and the ID of the case a Task names: by its ID, for a file of `cases/`, or by the path of the file from the
 * root of the repository.
 */
function caseFile(named: string): { file: string; id: string } {
  const parts = named.includes('/') ? named.split('/') : ['cases', `${named}.yml`]
  const name = parts.at(-1)!
  const id = name.slice(0, -'.yml'.length)
  if (
    parts.some((part) => ['', '.', '..'].includes(part)) ||
    parts.at(-2) !== 'cases' ||
    !name.endsWith('.yml') ||
    !/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(id)
  ) {
    throw new Error(
      `case: ${named} is neither the ID of a case, for the file cases/<id>.yml, nor the path of its file from the root of the repository, <directories>/cases/<id>.yml`,
    )
  }
  return { file: parts.join('/'), id }
}

/** The case and the window a Task names, or an Error that names the file and the field. */
async function readSubject(request: WorkerRequest): Promise<{ base: GitTree; file: string; found: Case; since: string; until: string }> {
  const { base, task } = request
  if (!base || !task) throw new Error('an engineering step needs the Task and a pinned commit')
  const { file, id } = caseFile(String(task.case))
  const times = TIMES.safeParse(task)
  if (!times.success) throw new Error(issues(times.error))
  const { since, until } = times.data
  if (Date.parse(until) <= Date.parse(since)) throw new Error(`until: ${until} is not after since, ${since}`)
  let text: string
  try {
    text = await git(base.repository, ['show', `${base.commit}:${file}`], gitEnv(request.attempt))
  } catch (error) {
    throw new Error(`${file}: could not be read at the pinned commit: ${message(error)}`)
  }
  let data: unknown
  try {
    data = parse(text)
  } catch (error) {
    throw new Error(`${file}: not valid YAML: ${message(error)}`)
  }
  const parsed = caseSchema.safeParse(data)
  if (!parsed.success) throw new Error(`${file}: ${issues(parsed.error)}`)
  if (parsed.data.id !== id) throw new Error(`${file}: id: ${parsed.data.id} is not the name of the file`)
  return { base, file, found: parsed.data, since, until }
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)

/** Of a limit that a command leaves to the other one. */
const leftOut = 'gave nothing for it'

/** What a command gave for one limit. Anything but a finite number with its source is unknown. */
function measurement(given: unknown): Measurement {
  if (given === undefined) return { unknown: leftOut }
  if (isObject(given)) {
    const { value, source, unknown } = given
    const fields = Object.keys(given).sort().join()
    if (fields === 'unknown' && typeof unknown === 'string' && unknown.trim()) return { unknown }
    if (fields === 'source,value' && typeof source === 'string' && source.trim())
      return Number.isFinite(value) ? { value: value as number, source } : { unknown: 'gave a value that is not a finite number' }
  }
  return { unknown: 'gave something that is not a value with its source, nor a reason' }
}

/**
 * The measurement of every limit from the last line of a command's stdout. `failure` says why none of it counts: the one
 * given, or what is wrong with that line.
 */
function measurements(
  limits: Case['limits'],
  stdout: string,
  failure: string | undefined,
): { failure: string | undefined; results: Record<string, Measurement> } {
  let given: unknown
  try {
    given = JSON.parse(stdout.trimEnd().split('\n').at(-1)!)
  } catch {
    // Not JSON: said below.
  }
  let why = failure
  if (why === undefined && !isObject(given)) why = 'the last line of its output is no JSON object'
  const strange = why === undefined ? Object.keys(given as object).filter((id) => !limits.some((limit) => limit.id === id)) : []
  if (strange.length) why = `names ${strange.join(', ')}, which the case does not have`
  return {
    failure: why,
    results: Object.fromEntries(
      limits.map(({ id }) => [
        id,
        why === undefined ? measurement(Object.hasOwn(given as object, id) ? (given as Record<string, unknown>)[id] : undefined) : { unknown: why },
      ]),
    ),
  }
}

/**
 * The Host's PATH without the serving Host's own commands: without a directory in its home, also by a link, and without
 * one that cannot be listed. In place of a directory that holds links into that home stands one in `scratch` with a link
 * to each of its other entries. A relative directory is one of the checkout. A copy of a command, or a script that calls
 * one, is not recognized.
 */
async function pathWithoutHost(path: string, serving: string, scratch: string, worktree: string, signal: AbortSignal): Promise<string> {
  const homes = [serving, await realpath(serving).catch(() => serving)]
  const inHome = (file: string) => homes.some((home) => `${file}${sep}`.startsWith(`${home}${sep}`))
  const kept: string[] = []
  for (const [index, entry] of path.split(':').entries()) {
    const directory = resolve(worktree, entry)
    if (inHome(directory) || inHome(await realpath(directory).catch(() => directory))) continue
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => undefined)
    if (!entries) continue
    const own = new Set<string>()
    for (const { name } of entries.filter((one) => one.isSymbolicLink())) {
      signal.throwIfAborted()
      // A link to nothing is no command.
      if (inHome(await realpath(join(directory, name)).catch(() => ''))) own.add(name)
    }
    if (!own.size) {
      kept.push(entry)
      continue
    }
    const others = join(scratch, 'path', String(index))
    await mkdir(others, { recursive: true })
    for (const { name } of entries.filter((one) => !own.has(one.name))) {
      signal.throwIfAborted()
      await symlink(join(directory, name), join(others, name))
    }
    kept.push(others)
  }
  return kept.join(':')
}

/**
 * The environment of a command: the window, and nothing of the Host's but what a program needs to start. `measure` gets
 * the home of the serving Host. `faults` gets no way to it: an empty HOME, under which a Host started without a home
 * named makes its own, and a PATH without the serving Host's own commands.
 */
async function environment(
  step: 'measure' | 'faults',
  scratch: string,
  worktree: string,
  since: string,
  until: string,
  { attempt, signal }: WorkerRequest,
): Promise<Record<string, string | undefined>> {
  const serving = process.env.DSH_HOME
  const path = process.env.PATH ?? '/usr/bin:/bin'
  return {
    // The subprocess service passes the parent's environment on; an undefined name is taken out.
    ...Object.fromEntries(Object.keys(process.env).map((key) => [key, undefined])),
    LANG: process.env.LANG,
    TMPDIR: join(scratch, 'tmp'),
    SYSTEM_SINCE: since,
    SYSTEM_UNTIL: until,
    // As for the checkout: what a command reads through git is what the pinned commit holds.
    GIT_NO_REPLACE_OBJECTS: '1',
    ...(step === 'measure'
      ? { PATH: path, HOME: process.env.HOME, SYSTEM_HOME: serving }
      : { PATH: serving === undefined ? path : await pathWithoutHost(path, serving, scratch, worktree, signal), HOME: join(scratch, 'home') }),
    [ATTEMPT_ENV]: attempt,
  }
}

/** End a command and what it started: by the Attempt's mark, also outside its process group, then in what the subprocess service follows. */
async function end(handle: SubprocessHandle, attempt: string): Promise<boolean> {
  const settled = await endProcesses(attempt)
  const gone = (ms: number) => handle.waitForExit(AbortSignal.timeout(ms)).catch(() => false)
  if (await gone(GRACE_MS)) return settled
  handle.terminate()
  return (await gone(GONE_MS)) && settled
}

async function runCommand(subprocess: SubprocessRuntime, limitMs: number, step: 'measure' | 'faults', request: WorkerRequest): Promise<WorkerResult> {
  const { base, file, found, since, until } = await readSubject(request)
  if (step === 'faults' && request.stoppedBefore && !found.faultsRepeatable) {
    throw new Error(
      `${file}: faults is not run again: a stop of the Host cut this step off, the command may have run in part, and the case does not say \`faultsRepeatable: true\`; look at what it left, then submit the Task again`,
    )
  }
  const scratch = makeScratch('case', request.attempt)
  const worktree = join(scratch, 'work')
  try {
    for (const name of ['home', 'tmp']) mkdirSync(join(scratch, name))
    await checkOut(base.repository, worktree, base.commit, request.attempt, request.signal)
    // Without it bubblewrap itself would fail as the command, and its exit status would be read as the command's.
    await probeNamespace({ [ATTEMPT_ENV]: request.attempt })
    const env = await environment(step, scratch, worktree, since, until, request)
    request.signal.throwIfAborted()
    const limit = AbortSignal.timeout(limitMs)
    const handle = subprocess.spawn({
      argv: inNamespace(['/bin/sh', '-c', found[step]]),
      cwd: worktree,
      env,
      signal: AbortSignal.any([limit, request.signal]),
      graceMs: GRACE_MS,
      stdio: { stdin: 'ignore', stdout: { maxBytes: STDOUT_BYTES }, stderr: { maxBytes: STDOUT_BYTES } },
    })
    let settled = false
    const { exitCode, signal, timedOut } = await handle.done
      .then((outcome) => ({ ...outcome, timedOut: limit.aborted }))
      .finally(async () => {
        settled = await end(handle, request.attempt)
      })
    request.signal.throwIfAborted()
    const { text: stdout, lossy } = handle.collected.stdout!.readFrom(0)
    const stderr = handle.collected.stderr?.readFrom(0).text ?? ''
    const failure = timedOut
      ? `ran longer than ${limitMs / 1000} s`
      : // No exit status: something outside ended bubblewrap itself. A signal the command gets is in its status.
        exitCode !== 0
        ? `ended with ${exitCode === null ? `signal ${signal}` : exitStatus(exitCode)}`
        : !settled
          ? 'left processes that could not be ended'
          : // Without the line break before it, the start of the last line may be what was dropped.
            lossy && !stdout.trimEnd().includes('\n')
            ? 'the last line of its output was not kept whole'
            : undefined
    return {
      status: 'succeeded',
      text: JSON.stringify(
        {
          case: found.id,
          commit: base.commit,
          since,
          until,
          command: found[step],
          exitCode,
          timedOut,
          ...measurements(found.limits, stdout, failure),
          stdout: stdout.slice(-TAIL_CHARS),
          stderr: stderr.slice(-TAIL_CHARS),
        },
        undefined,
        2,
      ),
    }
  } finally {
    await discardScratch('case', request.attempt, base.repository)
  }
}

/** A text of a case or a command as one table cell: it can open no other cell and no other row. */
const cell = (text: string) => one(text).replace(/[\\|]/g, '\\$&')

async function judge(request: WorkerRequest): Promise<WorkerResult> {
  const { base, found, since, until } = await readSubject(request)
  const input = (step: string) => {
    const text = request.inputs?.find((one) => one.step === step)?.text
    if (text === undefined) throw new Error(`the verdict needs the text of the step ${step}`)
    return text
  }
  const outputs = ['measure', 'faults'].map((step) => ({ step, ...(JSON.parse(input(step)) as { results: Record<string, unknown>; failure?: string }) }))
  const count = { met: 0, broken: 0, 'not measured': 0 }
  const rows = found.limits.map(({ id, statement, unit, max, min }) => {
    const given = outputs.map(({ step, results, failure }) => ({ step, failure, ...measurement(results[id]) }))
    const values = given.filter((one) => 'value' in one).map((one) => ({ ...one, met: max === undefined ? one.value >= min! : one.value <= max }))
    // Of two values, the one that breaks the limit counts.
    const judged = values.find((one) => !one.met) ?? values[0]
    const result = judged === undefined ? 'not measured' : judged.met ? 'met' : 'broken'
    count[result]++
    const why = given.map((one) => ('unknown' in one ? `${one.step}: ${one.unknown}` : '')).join('; ')
    // Beside a value of the other command. The reason of a command that failed as a whole is in the summary.
    const without = given
      .map((one) => ('unknown' in one && one.failure === undefined && one.unknown !== leftOut ? `; ${one.step} did not measure it: ${one.unknown}` : ''))
      .join('')
    return `| ${cell(`${id}: ${statement} (${max === undefined ? `min ${min}` : `max ${max}`} ${unit})`)} | ${cell(judged === undefined ? why : `${judged.value} ${unit}`)} | ${judged === undefined ? '—' : cell(`${judged.step}: ${judged.source}${without}`)} | ${result} |`
  })
  // A command that failed as a whole may have left out what would break a limit, whatever the other one measured.
  const failed = outputs.flatMap(({ step, failure }) => (failure === undefined ? [] : [` The ${step} command failed: ${one(failure)}.`]))
  return {
    status: 'succeeded',
    text: [
      `Verdict of case ${found.id} at commit ${base.commit}, from ${since} to ${until}.`,
      `System: ${found.system}`,
      '',
      `The case ${count.met === rows.length && !failed.length ? 'holds' : 'does not hold'}: ${count.met} met, ${count.broken} broken, ${count['not measured']} not measured.${failed.join('')}`,
      '',
      '| Limit | Value | Source | Result |',
      '| --- | --- | --- | --- |',
      ...rows,
      '',
      'A program made this table from the outputs of the steps measure and faults; the report below does not change it.',
      '',
      '---',
      'A Worker wrote the report below.',
      '',
      input('report'),
    ].join('\n'),
  }
}

/** The time limit is an argument for tests; the Profile has no setting for it. */
export function engineeringWorkers(subprocess: SubprocessRuntime, limitMs = COMMAND_MS): Worker[] {
  return (['measure', 'faults', 'verdict'] as const).map((mode) => ({
    ref: `engineering/${mode}`,
    runtime: 'engineering',
    capabilities: [`engineering.${mode}`, 'tier.economy', 'tier.standard', 'tier.frontier'],
    settle: (attempt, { base }) => settleScratch('case', attempt, base?.repository),
    async run(request) {
      try {
        request.signal.throwIfAborted()
        return await (mode === 'verdict' ? judge(request) : runCommand(subprocess, limitMs, mode, request))
      } catch (error) {
        return request.signal.aborted ? { status: 'cancelled', reason: 'cancelled; the step was stopped' } : { status: 'failed', reason: message(error) }
      }
    },
  }))
}
