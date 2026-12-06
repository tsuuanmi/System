/**
 * The `.system/checks.yaml` format: the one place that defines it (its keys, its schema, its parser) and the criteria names the
 * `code.required-checks` verifier pins from it. `gatesOf`, `lateChecks`, `system bootstrap`, the merge queue and the verifiers all read the
 * file through `parseChecksFile`, so a file the parser refuses yields nothing anywhere, not gates here and a refusal there.
 * (`packages/install/bin/update.mjs` keeps its own YAML read: it runs unbuilt, before any package is loaded.)
 */
import { parse } from 'yaml'
import { z } from 'zod'

export const CHECKS_FILE = '.system/checks.yaml'
/** The criteria names, pinned in the `checks@1` Artifact, and what each verdict means; any other name refuses admission. */
export const REPO_CHECKS = 'repo-checks-v1'
/** `repo-checks-v1` with one difference: a run where no check ran (every one filtered out by `paths`) is `inconclusive`, not `pass`. */
export const REPO_CHECKS_V2 = 'repo-checks-v2'
/** `repo-checks-v2` for a release checked against the running one (`system update`): the event of its run is `release`. */
export const REPO_CHECKS_RELEASE = 'repo-checks-release-v1'
/** The events a check can name with `on:` (GitHub Actions' `on:`): a Work's checks step, the merge queue's re-check, a release check by `system update`. */
export const CHECK_EVENTS = ['pull_request', 'merge_group', 'release'] as const

/** The top-level keys of a checks file and the keys of one check: the one place that lists them. The schemas below must have exactly these keys (`satisfies`), and criteria-pins.test.ts reads them from `main` (Escaped defect 7: a file uses only keys the last release knows). */
export const CHECKS_FILE_KEYS = ['checks', 'afterInstall', 'gates', 'parallel'] as const
export const CHECK_KEYS = ['name', 'run', 'timeoutSeconds', 'paths', 'on', 'red', 'setup', 'reads', 'preflight'] as const
export const checkSchema = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9-]*$/),
    run: z.string().min(1),
    /** A hung check's backstop, not a budget: no ceiling, default 600. */
    timeoutSeconds: z.number().int().positive().default(600),
    /** Globs (GitHub Actions' `paths`, with `!` exclusions: the last pattern matching a file decides): the check runs only when the change touches an included file or it failed earlier in the Work; without it, always. */
    paths: z.array(z.string().min(1)).min(1).optional(),
    /** The events the check runs on (GitHub Actions' `on:`); without it, on every event. */
    on: z.array(z.enum(CHECK_EVENTS)).min(1).optional(),
    /** Accepted only so DNA's `.system/checks.yaml` (and `checks@1` pinned from it) still parses; read by nothing. Remove with DNA's Item that drops `red:` from its file. */
    red: z.enum(['pass', 'fail']).optional(),
    /** The check makes what later checks use (node_modules, dist): it runs first and once, never reused, and a later check waits for it. A file with no `setup` key at all keeps the names `install` and `build` as setup (compatibility, see work's `withSetup`). */
    setup: z.boolean().optional(),
    /** What the check's result depends on besides its files: `base` (the base and commit IDs: it compares them, `SYSTEM_CHECK_BASE`), `release` (the last release commit); both go into the reuse key. A file with no `reads` key at all keeps the text scan of `run` and the files it names (compatibility, see the verifiers' reuse index). */
    reads: z
      .array(z.enum(['base', 'release']))
      .min(1)
      .optional(),
    /** ADR-0027 decision 4 (Preflight): a cheap check a Worker runs inside its Attempt with `system checks preflight` before it hands over the change; it never replaces the check of the checks step. Do not use it in this repository's own file until the release after the one that adds it (Escaped defect 7). */
    preflight: z.boolean().optional(),
  } satisfies Record<(typeof CHECK_KEYS)[number], z.ZodTypeAny>)
  .strict()
export const checksFileSchema = z
  .object({
    checks: z.array(checkSchema).min(1).max(40),
    /** Item fl-5: checks `system update` runs on the installed release (`release.install-check`); same schema as `checks`. */
    afterInstall: z.array(checkSchema).min(1).max(20).optional(),
    /** Item gate-1: globs of paths whose change is held for the Operator's Approval after its checks pass (read from the base commit by the merge queue, packages/effects). */
    gates: z.array(z.string().min(1)).optional(),
    /** Item chk-par-2: how many checks run at once (make's `-j`); without it, 1: one after another in file order, as before. */
    parallel: z.number().int().min(1).max(16).optional(),
  } satisfies Record<(typeof CHECKS_FILE_KEYS)[number], z.ZodTypeAny>)
  .strict()

/** One check of a checks file, as the schema reads it (`timeoutSeconds` defaulted). */
export type CheckSpec = z.infer<typeof checkSchema>
export type ParsedChecksFile = { checks: CheckSpec[]; afterInstall?: CheckSpec[]; gates?: string[]; parallel?: number }

/** The checks of a `.system/checks.yaml` text (and its `afterInstall` list, `gates` and `parallel` when it has them), or why the schema refuses it (it throws on text that is not YAML; `checks.yaml` as `bootstrap check` and admission both read it). */
export function parseChecksFile(text: string): ParsedChecksFile | { problem: string } {
  const parsed = checksFileSchema.safeParse(parse(text))
  if (!parsed.success) return { problem: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }
  const { checks, afterInstall, gates, parallel } = parsed.data
  return { checks, ...(afterInstall ? { afterInstall } : {}), ...(gates ? { gates } : {}), ...(parallel ? { parallel } : {}) }
}
