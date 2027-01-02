/**
 * What a Host and the program on another machine that runs Attempts of the row `claude-code` (`bin/worker-machine.ts`) say
 * to each other: one JSON request on the program's stdin, one JSON answer on its stdout.
 *
 * The two sides are updated apart, so `PROTOCOL` is raised in the change that alters a request or an answer, what one
 * means, or how the program runs an Attempt.
 */
import { gitTree, quota, tier, unavailable, usage, workerReport } from '@system/api'
import type { WorkerRequest, WorkerResult } from '@system/work'
import { plain, sha } from '@system/work/elsewhere'
import { z } from 'zod'

export const PROTOCOL = 6
/** The most of a log, and of a prompt, that an answer has, in bytes. What else a result says has to fit in as much. */
export const TEXT_BYTES = 8 * 1024 * 1024
/** The largest bundle of a change that an answer has, in bytes. */
export const CHANGE_BYTES = 32 * 1024 * 1024
/** The shortest token that is taken: every place that holds the token is found by its text, and a short one is in others too. */
const TOKEN_CHARS = 20

/** An Attempt ID, which names refs too: git refuses these. Those of a Host end in `.<number>`. */
const attempt = plain.refine((name) => !/\.\.|\.$|\.lock$/.test(name), 'not a plain name')

/** The config of the row for that machine, with the one Account the Attempt runs on. The row itself checks the rest. */
const config = z.looseObject({ accounts: z.array(z.looseObject({ ref: z.string(), configDir: z.string().optional() })).length(1), root: z.string().optional() })

/** What tells the place where a program keeps its Attempts from every other one, whatever address leads there. */
const id = z.string().min(1)
/** What the program answers to a request about an Attempt with another `id` than its own, before it looks at the rest or does anything. */
export const ANOTHER_MACHINE = 'the request is for another machine'

/** The `WorkerRequest` without its signal and its Attempt, which `start` names, and without the path of the repository. */
const worker = z
  .object({
    work: z.string(),
    step: z.string(),
    instructions: z.string(),
    task: z.record(z.string(), z.union([z.string(), z.array(z.string()), z.array(z.object({ id: z.string(), requirement: z.string() }).strict())])).optional(),
    criteria: z.array(z.string()).optional(),
    stepInstructions: z.string().optional(),
    memory: z.string().optional(),
    base: gitTree.omit({ repository: true }).optional(),
    continues: z.object({ attempt: z.string(), commit: sha, say: z.string().optional() }).strict().optional(),
    record: z.object({ works: z.string(), reviews: z.string() }).strict().optional(),
    stoppedBefore: z.literal(true).optional(),
    kept: sha.optional(),
    evidence: z.string().optional(),
    check: z.object({ name: z.string(), run: z.string(), timeoutSeconds: z.number() }).strict().optional(),
    produces: z.enum(['text', 'change']).optional(),
    inputs: z.array(z.object({ step: z.string(), text: z.string() }).strict()).optional(),
    tier: tier.optional(),
  } satisfies Record<Exclude<keyof WorkerRequest, 'attempt' | 'signal'>, z.ZodType>)
  .strict()
  .refine(({ base, produces }) => base !== undefined || produces === 'text', { path: ['base'], message: 'a change needs one' })

export const requestSchema = z.discriminatedUnion('request', [
  /** Its answer has the `id` that every other request names. `repository` is the Host's name for a repository: a digest, so no path of the Host travels. */
  z.object({ request: z.literal('hello'), protocol: z.literal(PROTOCOL), repository: plain, config }).strict(),
  z
    .object({
      request: z.literal('start'),
      id,
      attempt,
      repository: plain,
      config,
      token: z.string().min(TOKEN_CHARS),
      worker,
      /** A git bundle in base64 with a ref at each commit that `worker` names and the other machine lacks; absent when it lacks none. */
      bundle: z.string().optional(),
    })
    .strict(),
  z.object({ request: z.literal('status'), id, attempt }).strict(),
  z.object({ request: z.literal('stop'), id, attempt }).strict(),
  z.object({ request: z.literal('fetch'), id, attempt }).strict(),
  z.object({ request: z.literal('remove'), id, attempt }).strict(),
])
export type Request = z.infer<typeof requestSchema>
export type Start = Extract<Request, { request: 'start' }>

export const answers = {
  hello: z
    .object({
      protocol: z.literal(PROTOCOL),
      id,
      platform: z.string(),
      /** What `git --version` and the CLI's `--version` print there; empty without one. */
      git: z.string(),
      claude: z.string(),
      /** The version of the Node there. */
      node: z.string(),
      /** Why no Attempt can run there; absent when one can. */
      unable: z.string().optional(),
      /** Commits the repository kept there has, newest first: a bundle leaves out what they reach. */
      has: z.array(sha).max(100),
    })
    .strict(),
  start: z.object({ state: z.literal('started') }).strict(),
  /** `gone`: its runner ended and left no result. `unknown`: nothing of this Attempt is there. */
  status: z.object({ state: z.enum(['running', 'done', 'gone', 'unknown']) }).strict(),
  stop: z.object({ state: z.literal('stopped') }).strict(),
  fetch: z
    .object({
      /** The `WorkerResult`, whose change names no repository. The version of the CLI is in the `hello`. */
      result: z
        .object({
          status: z.enum(['succeeded', 'failed', 'cancelled']),
          report: workerReport.optional(),
          change: gitTree.omit({ repository: true }).optional(),
          text: z.string().optional(),
          reason: z.string().optional(),
          unavailable: unavailable.optional(),
          blocked: z.boolean().optional(),
          timedOut: z.boolean().optional(),
          summary: z.string().optional(),
          log: z.string().optional(),
          prompt: z.string().optional(),
          quota: quota.optional(),
          usage: usage.optional(),
          model: z.string().optional(),
        } satisfies Record<Exclude<keyof WorkerResult, 'cliVersion'>, z.ZodType>)
        .strict(),
      /** The commit of `change` as a git bundle on its parent, in base64; absent when there is none or it is the base itself. */
      bundle: z.string().optional(),
    })
    .strict(),
  remove: z.object({ state: z.literal('removed') }).strict(),
}
export type Outcome = z.infer<typeof answers.fetch>
