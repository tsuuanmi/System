/**
 * The Artifact kinds Work admits as inputs, registered by the `work` row.
 *
 * - `task@1`: what to do, and optionally the exact repository commit to do it on.
 * - `git-tree@1`: one commit in one repository, with its tree; the subject of
 *   a code change (ADR-0003: a branch name or path is never the identity).
 */
import { contentIdSchema } from '@system/artifacts/contract'
import { z } from 'zod'
import { failureSchema, flakySchema } from './failure.ts'
import { ITEM_ID } from './status-parse.ts'
import { BRANCH_NAME } from './repository.ts'

const sha = z.string().regex(/^[0-9a-f]{40}$/)

export { ITEM_ID }

export const TASK_KIND = { kind: 'task', schemaVersion: 1 } as const
export const taskSchema = z
  .object({
    instructions: z
      .string()
      .min(1)
      .max(64 * 1024),
    /** A `git-tree@1` Artifact the Worker starts from. */
    base: contentIdSchema.optional(),
    /** Artifacts the Worker reads as data, such as a stored conversation. */
    context: z.array(contentIdSchema).min(1).max(16).optional(),
    /** The Item of the repository's STATUS.md this Task is for; absent in Tasks stored before Items. */
    item: z.string().regex(ITEM_ID).optional(),
    /** ckt-7: the milestone branch (`m/<name>`) the Item's Work merges into; its `base` is that branch's tip. Absent: the Work merges into the configured base (`dev`). */
    branch: z.string().regex(BRANCH_NAME).optional(),
  })
  .strict()
export type Task = z.infer<typeof taskSchema>

export const GIT_TREE_KIND = { kind: 'git-tree', schemaVersion: 1 } as const
export const gitTreeSchema = z
  .object({
    repository: z.string().startsWith('/'),
    commit: sha,
    tree: sha,
    parent: sha.optional(),
  })
  .strict()
export type GitTreeContent = z.infer<typeof gitTreeSchema>

/** A verdict, stored by the controller and bound to its exact subject and criteria. */
export const VERDICT_KIND = { kind: 'verdict', schemaVersion: 1 } as const
export const verdictSchema = z
  .object({
    subject: contentIdSchema,
    criteria: contentIdSchema,
    capability: z.string(),
    verifier: z.object({ ref: z.string(), version: z.string() }).strict(),
    verdict: z.enum(['pass', 'fail', 'inconclusive', 'error']),
    reason: z.string(),
    evidence: z.array(contentIdSchema),
    /** Why the verdict is not a pass, as fields (failure.ts); an additive field, so verdicts stored before it load unchanged and class `unknown`. */
    failure: failureSchema.optional(),
    /** The verdict is a pass that followed a failed run of the same change (failure.ts `flakySchema`); additive, so verdicts stored before it load unchanged. */
    flaky: flakySchema.optional(),
  })
  .strict()
export type Verdict = z.infer<typeof verdictSchema>
