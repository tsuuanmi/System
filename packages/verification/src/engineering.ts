/**
 * The program Workers of the `engineering` Workflow. `measure` and `faults` each run one command of a case, a file of
 * the repository at the pinned commit, in a checkout of that commit; `verdict` compares what they printed with the
 * limits of the case and puts the table before the report.
 */
import type { SubprocessHandle, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { addWorktree, git, removeWorktree, type GitTree } from '@system/git'
import type { Worker, WorkerRequest, WorkerResult } from '@system/work'
import { ATTEMPT_ENV, exitStatus, inNamespace, probeNamespace, settleAttempt } from '@system/work/processes'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parse } from 'yaml'
import { z } from 'zod'
import { unlock } from './checks.ts'

const line = z.string().regex(/^[^\r\n]*\S[^\r\n]*$/, 'expected one line of text')
const caseSchema = z.object({
  id: line,
  system: line,
  limits: z.array(z.object({ id: line, statement: line, unit: line, max: z.number().optional(), min: z.number().optional() }).strict()).min(1),
  measure: z.string().regex(/\S/, 'expected a command'),
  faults: z.string().regex(/\S/, 'expected a command'),
}).strict().superRefine(({ limits }, ctx) => limits.forEach((limit, index) => {
  if ((limit.max === undefined) === (limit.min === undefined)) ctx.addIssue({ code: 'custom', path: ['limits', index], message: `expected one of max and min, found ${limit.max === undefined ? 'neither' : 'both'}` })
  if (limits.findIndex(one => one.id === limit.id) !== index) ctx.addIssue({ code: 'custom', path: ['limits', index, 'id'], message: `repeated ID ${limit.id}` })
}))
type Case = z.infer<typeof caseSchema>
type Measurement = { value: number; source: string } | { unknown: string }

const TIMES = z.object({ since: z.iso.datetime({ offset: true, error: 'expected an ISO time, such as 2026-01-31T00:00:00Z' }), until: z.iso.datetime({ offset: true, error: 'expected an ISO time, such as 2026-01-31T00:00:00Z' }) })
/** The time limit of a command: a backstop for one that hangs, not a budget. */
const COMMAND_MS = 30 * 60_000
const GRACE_MS = 5_000
/** How long the processes of a command may take to be gone once they are killed. */
const GONE_MS = 30_000
const STDOUT_BYTES = 64 * 1024
/** How much of the end of each stream the report's Worker reads. */
const TAIL_CHARS = 8 * 1024

const one = (text: string) => text.replace(/\s+/g, ' ').trim()
const message = (error: unknown) => one(error instanceof Error ? error.message : String(error))
/** A zod path as an operator writes it: `limits[0].max`. */
const at = (path: readonly PropertyKey[]) => path.map(part => (typeof part === 'number' ? `[${part}]` : `.${String(part)}`)).join('').replace(/^\./, '')
const issues = (error: z.ZodError) => error.issues.flatMap(issue => issue.code === 'unrecognized_keys'
  ? issue.keys.map(key => `${at([...issue.path, key])}: unknown field`)
  : [`${at(issue.path)}: ${issue.message}`]).join('; ')

/** The environment of the git calls of an Attempt: its mark, and no replacement refs, which would change what the pinned commit holds. */
const gitEnv = (attempt: string) => ({ [ATTEMPT_ENV]: attempt, GIT_NO_REPLACE_OBJECTS: '1' })

/**
 * The file and the ID of the case a Task names: by its ID, for a file of `cases/`, or by the path of the file from the
 * root of the repository.
 */
function caseFile(named: string): { file: string; id: string } {
  const parts = named.includes('/') ? named.split('/') : ['cases', `${named}.yml`]
  const name = parts.at(-1)!
  const id = name.slice(0, -'.yml'.length)
  if (parts.some(part => ['', '.', '..'].includes(part)) || parts.at(-2) !== 'cases' || !name.endsWith('.yml') || !/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(id)) {
    throw new Error(`case: ${named} is neither the ID of a case, for the file cases/<id>.yml, nor the path of its file from the root of the repository, <directories>/cases/<id>.yml`)
  }
  return { file: parts.join('/'), id }
}

/** The case and the window a Task names, or an Error that names the file and the field. */
async function readSubject(request: WorkerRequest): Promise<{ base: GitTree; found: Case; since: string; until: string }> {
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
  return { base, found: parsed.data, since, until }
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)

/** What a command gave for one limit. Anything but a finite number with its source is unknown. */
function measurement(given: unknown): Measurement {
  if (given === undefined) return { unknown: 'gave nothing for it' }
  if (isObject(given)) {
    const { value, source, unknown } = given
    const fields = Object.keys(given).sort().join()
    if (fields === 'unknown' && typeof unknown === 'string' && unknown.trim()) return { unknown }
    if (fields === 'source,value' && typeof source === 'string' && source.trim()) return Number.isFinite(value) ? { value: value as number, source } : { unknown: 'gave a value that is not a finite number' }
  }
  return { unknown: 'gave something that is not a value with its source, nor a reason' }
}

/**
 * The measurement of every limit from the last line of a command's stdout. `failure` says why none of it counts: the one
 * given, or what is wrong with that line.
 */
function measurements(limits: Case['limits'], stdout: string, failure: string | undefined): { failure: string | undefined; results: Record<string, Measurement> } {
  let given: unknown
  try {
    given = JSON.parse(stdout.trimEnd().split('\n').at(-1)!)
  } catch {
    // Not JSON: said below.
  }
  let why = failure
  if (why === undefined && !isObject(given)) why = 'the last line of its output is no JSON object'
  const strange = why === undefined ? Object.keys(given as object).filter(id => !limits.some(limit => limit.id === id)) : []
  if (strange.length) why = `names ${strange.join(', ')}, which the case does not have`
  return { failure: why, results: Object.fromEntries(limits.map(({ id }) => [id, why === undefined ? measurement(Object.hasOwn(given as object, id) ? (given as Record<string, unknown>)[id] : undefined) : { unknown: why }])) }
}

/**
 * The environment of a command: the window, and nothing of the Host's but what a program needs to start. `measure` gets
 * the home of the serving Host. `faults` gets no way to it: an empty HOME, under which a Host started without a home
 * named makes its own, and a PATH without the serving Host's own commands.
 */
function environment(step: 'measure' | 'faults', scratch: string, since: string, until: string, attempt: string): Record<string, string | undefined> {
  const serving = process.env.DSH_HOME
  const path = process.env.PATH ?? '/usr/bin:/bin'
  return {
    // The subprocess service passes the parent's environment on; an undefined name is taken out.
    ...Object.fromEntries(Object.keys(process.env).map(key => [key, undefined])),
    LANG: process.env.LANG,
    TMPDIR: join(scratch, 'tmp'),
    SYSTEM_SINCE: since,
    SYSTEM_UNTIL: until,
    // As for the checkout: what a command reads through git is what the pinned commit holds.
    GIT_NO_REPLACE_OBJECTS: '1',
    ...(step === 'measure'
      ? { PATH: path, HOME: process.env.HOME, SYSTEM_HOME: serving }
      : { PATH: path.split(':').filter(entry => serving === undefined || !`${entry}${sep}`.startsWith(`${serving}${sep}`)).join(':'), HOME: join(scratch, 'home') }),
    [ATTEMPT_ENV]: attempt,
  }
}

/** The scratch directory of an Attempt, named by it so that a later Host finds it. */
const scratchOf = (attempt: string) => join(tmpdir(), `system-case-${attempt}`)

/** Remove what an Attempt left: its checkout, with the registration in the repository it names, and its scratch directory. */
async function removeScratch(attempt: string): Promise<void> {
  const scratch = scratchOf(attempt)
  if (!existsSync(scratch)) return
  unlock(scratch, gitEnv(attempt))
  // The files first: git does not remove a registration whose checkout is there and damaged.
  rmSync(join(scratch, 'work'), { recursive: true, force: true })
  const named = join(scratch, 'repository')
  if (existsSync(named)) await removeWorktree(readFileSync(named, 'utf8'), join(scratch, 'work'), gitEnv(attempt))
  // The directory last: it is what a later Host starts from.
  rmSync(scratch, { recursive: true, force: true })
}

/** End what an earlier Host left of an Attempt. What cannot be removed is reported and does not keep the Attempt. */
async function settle(attempt: string): Promise<boolean> {
  if (!(await settleAttempt(attempt))) return false
  await removeScratch(attempt).catch(error => process.stderr.write(`engineering: removing ${scratchOf(attempt)}: ${message(error)}\n`))
  return true
}

/** End a command and what it started: by the Attempt's mark, also outside its process group, then in what the subprocess service follows. */
async function end(handle: SubprocessHandle, attempt: string): Promise<boolean> {
  let settled = await settleAttempt(attempt)
  // On a busy machine its own time can pass before it has killed anything, so false is asked again, as the Work Controller does.
  for (const until = Date.now() + GONE_MS; !settled && Date.now() < until; settled = await settleAttempt(attempt)) await delay(100)
  const gone = (ms: number) => handle.waitForExit(AbortSignal.timeout(ms)).catch(() => false)
  if (await gone(GRACE_MS)) return settled
  handle.terminate()
  return await gone(GONE_MS) && settled
}

async function runCommand(subprocess: SubprocessRuntime, limitMs: number, step: 'measure' | 'faults', request: WorkerRequest): Promise<WorkerResult> {
  const { base, found, since, until } = await readSubject(request)
  const scratch = scratchOf(request.attempt)
  const worktree = join(scratch, 'work')
  mkdirSync(scratch, { mode: 0o700 })
  try {
    writeFileSync(join(scratch, 'repository'), base.repository)
    for (const name of ['home', 'tmp']) mkdirSync(join(scratch, name))
    await addWorktree(base.repository, worktree, base.commit, gitEnv(request.attempt))
    // Without it bubblewrap itself would fail as the command, and its exit status would be read as the command's.
    await probeNamespace({ [ATTEMPT_ENV]: request.attempt })
    request.signal.throwIfAborted()
    const limit = AbortSignal.timeout(limitMs)
    const handle = subprocess.spawn({
      argv: inNamespace(['/bin/sh', '-c', found[step]]),
      cwd: worktree,
      env: environment(step, scratch, since, until, request.attempt),
      signal: AbortSignal.any([limit, request.signal]),
      graceMs: GRACE_MS,
      stdio: { stdin: 'ignore', stdout: { maxBytes: STDOUT_BYTES }, stderr: { maxBytes: STDOUT_BYTES } },
    })
    let settled = false
    const { exitCode, signal, timedOut } = await handle.done
      .then(outcome => ({ ...outcome, timedOut: limit.aborted }))
      .finally(async () => { settled = await end(handle, request.attempt) })
    request.signal.throwIfAborted()
    const { text: stdout, lossy } = handle.collected.stdout!.readFrom(0)
    const stderr = handle.collected.stderr?.readFrom(0).text ?? ''
    const failure = timedOut ? `ran longer than ${limitMs / 1000} s`
      // No exit status: something outside ended bubblewrap itself. A signal the command gets is in its status.
      : exitCode !== 0 ? `ended with ${exitCode === null ? `signal ${signal}` : exitStatus(exitCode)}`
        : !settled ? 'left processes that could not be ended'
          // Without the line break before it, the start of the last line may be what was dropped.
          : lossy && !stdout.trimEnd().includes('\n') ? 'the last line of its output was not kept whole' : undefined
    return { status: 'succeeded', text: JSON.stringify({
      case: found.id, commit: base.commit, since, until, command: found[step], exitCode, timedOut,
      ...measurements(found.limits, stdout, failure), stdout: stdout.slice(-TAIL_CHARS), stderr: stderr.slice(-TAIL_CHARS),
    }, undefined, 2) }
  } finally {
    await removeScratch(request.attempt)
  }
}

/** A text of a case or a command as one table cell: it can open no other cell and no other row. */
const cell = (text: string) => one(text).replace(/[\\|]/g, '\\$&')

async function judge(request: WorkerRequest): Promise<WorkerResult> {
  const { base, found, since, until } = await readSubject(request)
  const input = (step: string) => {
    const text = request.inputs?.find(one => one.step === step)?.text
    if (text === undefined) throw new Error(`the verdict needs the text of the step ${step}`)
    return text
  }
  const outputs = ['measure', 'faults'].map(step => ({ step, ...JSON.parse(input(step)) as { results: Record<string, unknown>; failure?: string } }))
  const count = { met: 0, broken: 0, 'not measured': 0 }
  const rows = found.limits.map(({ id, statement, unit, max, min }) => {
    const given = outputs.map(({ step, results }) => ({ step, ...measurement(results[id]) }))
    const values = given.filter(one => 'value' in one).map(one => ({ ...one, met: max === undefined ? one.value >= min! : one.value <= max }))
    // Of two values, the one that breaks the limit counts.
    const judged = values.find(one => !one.met) ?? values[0]
    const result = judged === undefined ? 'not measured' : judged.met ? 'met' : 'broken'
    count[result]++
    const why = given.map(one => ('unknown' in one ? `${one.step}: ${one.unknown}` : '')).join('; ')
    return `| ${cell(`${id}: ${statement} (${max === undefined ? `min ${min}` : `max ${max}`} ${unit})`)} | ${cell(judged === undefined ? why : `${judged.value} ${unit}`)} | ${judged === undefined ? '—' : cell(`${judged.step}: ${judged.source}`)} | ${result} |`
  })
  // A command that failed as a whole may have left out what would break a limit, whatever the other one measured.
  const failed = outputs.flatMap(({ step, failure }) => (failure === undefined ? [] : [` The ${step} command failed: ${one(failure)}.`]))
  return { status: 'succeeded', text: [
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
  ].join('\n') }
}

/** The time limit is an argument for tests; the Profile has no setting for it. */
export function engineeringWorkers(subprocess: SubprocessRuntime, limitMs = COMMAND_MS): Worker[] {
  return (['measure', 'faults', 'verdict'] as const).map(mode => ({
    ref: `engineering/${mode}`, runtime: 'engineering', capabilities: [`engineering.${mode}`, 'tier.economy', 'tier.standard', 'tier.frontier'],
    settle,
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
