/**
 * Calls to a program of System on another machine that the operator names, through the installed `ssh`: one short call for
 * each request, with one JSON object on the program's stdin and one on its stdout. The other machine never calls.
 *
 * What the two sides say to each other is the caller's: its program, its protocol and the shape of each answer. The first
 * request of a protocol is `hello`, whose answer says in `protocol` which one the program speaks. No message of an error
 * holds output of ssh, which names addresses, so a caller may record it.
 */
import { git } from '@system/git'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { z } from 'zod'
import { ATTEMPT_ENV, endProcesses } from './processes.ts'

export const absolute = z.string().refine(isAbsolute, 'must be an absolute path')

/** The entry of a machine on a row, which the row extends with what it needs there. */
export const sshMachineSchema = z
  .object({
    /** What a record calls the machine. */
    name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'must be letters, digits, ".", "_" and "-"'),
    /** The destination as `ssh` takes it: `user@host`, or a name of the operator's ssh configuration. */
    ssh: z.string().regex(/^[^\s-]\S*$/, 'must be one ssh destination'),
    /** The checkout of System there. */
    checkout: absolute,
    /** The Node there. */
    node: absolute,
  })
  .strict()
export type SshMachine = z.infer<typeof sshMachineSchema>

/** What a caller and its program on the other machine agree on. */
export interface Protocol<Answers extends Record<string, z.ZodType>> {
  /** What a line on stderr about a failed call begins with. */
  label: string
  /** The program, as a path in the checkout there. */
  program: string
  version: number
  /** The shape of the answer to each request. */
  answers: Answers
  /** The longest answer taken. */
  answerBytes: number
}

/** Nothing is known of what the other machine did: the connection failed, was lost, or stayed silent. */
export class Silence extends Error {}
/** The program answered that it will not or cannot do what was asked. */
export class Refused extends Error {
  /** The program's own words, whole. */
  readonly refused: string
  constructor(message: string, refused: string) {
    super(message)
    this.refused = refused
  }
}
/** The Host's name for a repository on another machine: a digest, so no path of the Host travels. */
export const repositoryName = (repository: string) => createHash('sha256').update(repository).digest('hex').slice(0, 32)
/** The waits before asking again, without an end: each is twice the one before, up to `mostMs`. */
export function* pauses(firstMs: number, mostMs: number): Generator<number, never> {
  for (let pause = firstMs; ; pause = Math.min(pause * 2, mostMs)) yield pause
}
const refusal = z.object({ refused: z.string() })

/** The slowest link a bundle is given time for. */
export const BYTES_PER_MS = 256
/** A bundle is one string in the request, and Node holds no string of 512 MiB. */
const BUNDLE_BYTES = 256 * 1024 * 1024

const OPTIONS = {
  BatchMode: 'yes',
  StrictHostKeyChecking: 'yes',
  UpdateHostKeys: 'no',
  ConnectTimeout: 10,
  ConnectionAttempts: 1,
  ServerAliveInterval: 5,
  ServerAliveCountMax: 3,
  ForwardAgent: 'no',
  GSSAPIDelegateCredentials: 'no',
  ForwardX11: 'no',
  ClearAllForwardings: 'yes',
  PermitLocalCommand: 'no',
  // Each call has a connection of its own: a shared one would outlive the call that made it.
  ControlMaster: 'no',
  ControlPath: 'none',
}
const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`

/**
 * Sends one request and gives the answer, checked for its shape. It fails with `Silence` when nothing is known of what the
 * program did, with `Refused` when it refused, and with a plain error for every other answer, one of another protocol among them.
 * A call that failed is told on stderr, unless it is `quiet`.
 */
export function callMachine<Answers extends Record<string, z.ZodType>, Name extends keyof Answers & string>(
  machine: SshMachine,
  protocol: Protocol<Answers>,
  request: { request: Name },
  options: { timeoutMs: number; signal?: AbortSignal | undefined; attempt?: string; quiet?: boolean },
): Promise<z.infer<Answers[Name]>> {
  const command = `exec ${quoted(machine.node)} ${quoted(`${machine.checkout}/${protocol.program}`)}`
  const args = ['-T', ...Object.entries(OPTIONS).flatMap(([key, value]) => ['-o', `${key}=${value}`]), '--', machine.ssh, command]
  // ssh sends variables that its configuration names (`SendEnv LANG LC_*` is common), so it is given only what it needs.
  const env = Object.fromEntries(['PATH', 'HOME', 'SSH_AUTH_SOCK'].flatMap((key) => (process.env[key] === undefined ? [] : [[key, process.env[key]]])))
  // The mark lets the next Host end a call that this one left behind.
  if (options.attempt !== undefined) env[ATTEMPT_ENV] = options.attempt
  return new Promise((done, fail) => {
    const { timeoutMs, signal } = options
    const child = execFile(
      'ssh',
      args,
      { env, maxBuffer: protocol.answerBytes, timeout: Math.max(1, Math.ceil(timeoutMs)), killSignal: 'SIGKILL', signal },
      (error, stdout, stderr) => {
        if (signal?.aborted) return fail(signal.reason)
        if (error) {
          const { code } = error as { code?: number | string | null }
          if (!options.quiet)
            process.stderr.write(
              `${protocol.label}: ${machine.name}: ${request.request}: ${stderr.trim().slice(-500) || `no answer (${code ?? error.signal})`}\n`,
            )
          if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return fail(new Error(`its answer to ${request.request} was too long`))
          // 255 is ssh's own status; every other one is the program's.
          if (code === 255 || error.killed || error.signal) return fail(new Silence(`it did not answer ${request.request}`))
          return fail(new Error(typeof code === 'number' ? `its program ended with exit status ${code} on ${request.request}` : 'ssh could not be started'))
        }
        let answer: unknown
        try {
          answer = JSON.parse(stdout)
        } catch {
          return fail(new Error(`its answer to ${request.request} was no JSON`))
        }
        const refused = refusal.safeParse(answer).data?.refused
        if (refused !== undefined) {
          // A program of an earlier protocol may know no field that `hello` has now, and then it does not say which protocol it speaks.
          const unknown = request.request === 'hello' && refused.startsWith('the request is not valid')
          return fail(
            new Refused(
              `${unknown ? `it does not take the hello of protocol ${protocol.version}` : `it refused ${request.request}`}: ${refused.slice(0, 500)}`,
              refused,
            ),
          )
        }
        const spoken = (answer as { protocol?: unknown } | null)?.protocol
        if (request.request === 'hello' && spoken !== protocol.version)
          return fail(new Error(`it speaks protocol ${String(spoken).slice(0, 20)}, and this Host ${protocol.version}`))
        const parsed = protocol.answers[request.request]!.safeParse(answer)
        if (!parsed.success) return fail(new Error(`its answer to ${request.request} was not a clean one`))
        done(parsed.data as z.infer<Answers[Name]>)
      },
    )
    // ssh may end before it has read the request; its exit says what happened.
    child.stdin!.on('error', () => {})
    child.stdin!.end(JSON.stringify(request))
  })
}

/** The bundle of a commit is over the limit. */
export class TooLarge extends Error {
  readonly bytes: number
  constructor(bytes: number, limit: number) {
    super(`the commit needs ${Math.ceil(bytes / 1024 / 1024)} MiB sent, over the limit of ${limit / 1024 / 1024}`)
    this.bytes = bytes
  }
}

/**
 * `commit` as a git bundle that carries it under `ref`, without what `has` reaches, or undefined when that is all of it.
 * Nothing is written to the repository. The bundle is made in a directory of its own in `within`. One of more than `limit`
 * bytes is `TooLarge`. An abort of `signal`, which rejects with its reason, and `limitMs` for all of it end git and what it
 * started, which carry the mark of `attempt`.
 */
export async function bundle(
  repository: string,
  commit: string,
  has: string[],
  ref: string,
  {
    attempt,
    signal,
    limitMs,
    limit = BUNDLE_BYTES,
    within = tmpdir(),
  }: { attempt: string; signal?: AbortSignal; limitMs: number; limit?: number; within?: string },
): Promise<Buffer | undefined> {
  const options = { signal: AbortSignal.any([AbortSignal.timeout(limitMs), ...(signal ? [signal] : [])]) }
  const env = { [ATTEMPT_ENV]: attempt }
  let scratch: string | undefined
  try {
    const listed = await git(repository, ['cat-file', '--batch-check=%(objecttype) %(objectname)'], env, {
      ...options,
      input: has.map((sha) => `${sha}\n`).join(''),
    })
    const known = listed.split('\n').flatMap((line) => (line.startsWith('commit ') ? [`^${line.slice('commit '.length)}`] : []))
    if (!(await git(repository, ['rev-list', '--max-count=1', commit, ...known], env, options)).trim()) return undefined
    scratch = mkdtempSync(join(within, 'system-bundle-'))
    // A bundle needs a ref. It is made in a repository of its own that borrows the objects.
    const borrowing = join(scratch, 'borrowing.git')
    await git(scratch, ['init', '--quiet', '--bare', borrowing], env, options)
    const objects = resolve(repository, (await git(repository, ['rev-parse', '--git-path', 'objects'], env, options)).replace(/\n$/, ''))
    writeFileSync(join(borrowing, 'objects', 'info', 'alternates'), `${objects}\n`)
    await git(borrowing, ['update-ref', ref, commit], env, options)
    const file = join(scratch, 'bundle')
    await git(borrowing, ['bundle', 'create', '--quiet', file, ref, ...known], env, options)
    const { size } = statSync(file)
    if (size > limit) throw new TooLarge(size, limit)
    return readFileSync(file)
  } catch (error) {
    if (options.signal.aborted) {
      // Git's own processes, such as the one that packs, outlive it and still write.
      await endProcesses(attempt)
      signal?.throwIfAborted()
      throw new Error(`the commit was not bundled within ${limitMs / 1000} s`)
    }
    throw error
  } finally {
    if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true })
  }
}
