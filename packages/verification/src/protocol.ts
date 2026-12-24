/**
 * What the Host and the program on another machine (`bin/check-machine.ts`) say to each other: one JSON request on the
 * program's stdin, one JSON answer on its stdout.
 *
 * The two sides are updated apart, so `PROTOCOL` is raised in the change that alters a request or an answer, what one
 * means, or how the program runs a Check. The Host then takes no Check from a machine until its checkout is moved.
 */
import { isAbsolute } from 'node:path'
import { z } from 'zod'

export const PROTOCOL = 3
/** The ref a bundle carries its commit under. */
export const BUNDLE_REF = 'refs/system/check'
/** The end of each output stream that a Check keeps, in bytes, so never more characters. */
const TAIL = 16 * 1024

/** A name that is one plain path segment: no separator, no `..`, no leading dot or dash. `~` is left for the program's own names. */
const plain = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/, 'not a plain name')
export const absolute = z.string().refine(isAbsolute, 'must be an absolute path')
/** The containment the Check needs, absent when it needs none. `readable` names paths of the other machine: no path of the Host's travels. */
const sandbox = z.object({ network: z.boolean(), readable: z.array(absolute) }).strict().optional()
const sha = z.string().regex(/^[0-9a-f]{40}$/, 'not a commit')

export const requestSchema = z.discriminatedUnion('request', [
  /** `repository` is the Host's name for a repository: a digest, so no path of the Host travels. */
  z.object({ request: z.literal('hello'), protocol: z.number(), repository: plain, sandbox }).strict(),
  z
    .object({
      request: z.literal('start'),
      attempt: plain,
      repository: plain,
      commit: sha,
      check: z.object({ name: z.string(), run: z.string(), timeoutSeconds: z.number().int().positive() }).strict(),
      env: z.record(z.string(), z.string()),
      sandbox,
      /** A git bundle in base64, absent when the other machine has the commit. */
      bundle: z.string().optional(),
    })
    .strict(),
  z.object({ request: z.literal('status'), attempt: plain }).strict(),
  z.object({ request: z.literal('fetch'), attempt: plain }).strict(),
  z.object({ request: z.literal('stop'), attempt: plain }).strict(),
])
export type Request = z.infer<typeof requestSchema>
export type Start = Extract<Request, { request: 'start' }>

export const answers = {
  hello: z.object({
    protocol: z.literal(PROTOCOL),
    /** What `git --version` prints there; empty without a git. */
    git: z.string(),
    /** The version of the Node there. */
    node: z.string(),
    platform: z.string(),
    /** Why no Check can run there; absent when one can. */
    unable: z.string().optional(),
    /** Commits the repository kept there has, newest first: a bundle leaves out what they reach. */
    has: z.array(sha).max(100),
  }),
  start: z.object({ state: z.literal('started') }),
  /** `gone`: its runner ended and left no result. `unknown`: nothing of this Attempt is there. */
  status: z.object({ state: z.enum(['running', 'done', 'gone', 'unknown']) }),
  fetch: z.object({
    result: z.object({
      name: z.string(),
      run: z.string(),
      commit: sha,
      exitCode: z.number().int().min(0).max(255).nullable(),
      signal: z.string().nullable(),
      timedOut: z.boolean(),
      durationMs: z.number().int().nonnegative(),
      stdout: z.string().max(TAIL),
      stderr: z.string().max(TAIL),
    }),
  }),
  stop: z.object({ state: z.literal('stopped') }),
}
/** What the program answers instead when it will not or cannot do what was asked, and `fetch` when the Check could not be run. */
export const refusal = z.object({ refused: z.string() })
/** How a refused stop begins when files of the Attempt cannot be deleted; the directory they stay in and the error follow. */
export const LEFT = 'files cannot be deleted there and stay in '
