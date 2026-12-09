/**
 * The `verifiers` row: registers `code.required-checks`, `release.install-check` and
 * `research.citation-check` and the Artifact kinds of their criteria and
 * evidence (ADR-0003 decisions 6-8, ADR-0004 decisions 12-13).
 */
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { subprocessSpawner, type Confiner } from '@system/attempt'
import type { Artifacts } from '@system/artifacts/contract'
import type { Capabilities } from '@system/work/contract'
import { CHECKS_KIND, CHECK_RUN_KIND, DEFAULT_NAMED_TEST_TIMEOUT_SECONDS, checkRunSchema, checksSchema, requiredChecks } from './checks.ts'
import { installCheck } from './install-check.ts'
import { CITATION_CHECK_KIND, CITATION_CRITERIA_KIND, citationCheck, citationCheckSchema, citationCriteriaSchema } from './citations.ts'
import { PLAN_ITEMS_CHECK_KIND, PLAN_ITEMS_CRITERIA_KIND, planItemsCheck, planItemsCheckSchema, planItemsCriteriaSchema } from './plan-items.ts'

export * from './checks.ts'
export { inDependencyOrder, outputTail, stopLeftovers } from './check-run.ts'
export * from './citations.ts'
export * from './install-check.ts'
export * from './plan-items.ts'
export { checkEnvironment, runningRelease } from './environment.ts'

export const name = 'system-verifiers'
export const inject = ['capabilities', 'artifacts', 'subprocess']

const DEFAULT_MAX_CONCURRENT_CHECKS = 2

export interface Config {
  /** Variables (names `[A-Z_][A-Z0-9_]*`, not HOME, PATH or CI) given to every `code.required-checks` check, e.g. RUSTUP_HOME. */
  checkEnv?: Record<string, string>
  /** Names of `checkEnv` whose path a check may write in the Sandbox; every other path `checkEnv` names is read-only. Default none. */
  checkWritable: string[]
  /** How many `code.required-checks` runs go at once on the machine; the others wait for a check slot. Default 2. */
  maxConcurrentChecks: number
  /** Seconds a single test named by `satisfied-tests-v1` may run (a backstop for a hang, not a budget). Default 1800. */
  namedTestTimeoutSeconds: number
  /** Host names or addresses `research.citation-check` may fetch although internal (loopback, private, link-local); empty by default. Only a test profile sets it. */
  citationInternalHosts: string[]
}
export const Config: Schema<Config> = Schema.object({
  checkEnv: Schema.dict(Schema.string()).description(
    'Additional environment variables (UPPER_SNAKE_CASE, excluding HOME, PATH, and CI) passed to every code.required-checks command.',
  ),
  checkWritable: Schema.array(Schema.string())
    .default([])
    .description(
      'Names of checkEnv variables whose path a check may write in the Sandbox (a cache directory); the other paths checkEnv names are read-only. A writable path persists, is shared by every Work and repository, and must hold no program the Host runs.',
    ),
  maxConcurrentChecks: Schema.number()
    .min(1)
    .step(1)
    .default(DEFAULT_MAX_CONCURRENT_CHECKS)
    .description('Maximum number of code.required-checks runs allowed to execute concurrently on this Host.'),
  namedTestTimeoutSeconds: Schema.number()
    .min(1)
    .step(1)
    .default(DEFAULT_NAMED_TEST_TIMEOUT_SECONDS)
    .description('Backstop timeout in seconds for a single test run under satisfied-tests-v1.'),
  citationInternalHosts: Schema.array(Schema.string())
    .default([])
    .description('Host names or IP addresses that research.citation-check may fetch even when they resolve to internal addresses.'),
})

export function apply(ctx: Context, config: Config): void {
  const capabilities = ctx.get('capabilities') as Capabilities
  const artifacts = ctx.get('artifacts') as Artifacts
  // `ctx.sandbox` is DSH's (the `sandbox-local` row); read when a check runs, so a check with none mounted is refused, never run unconfined.
  const sandbox = () => ctx.get('sandbox') as Confiner | undefined
  const dispose = [
    artifacts.registerKind({ ...CHECKS_KIND, content: checksSchema }),
    artifacts.registerKind({ ...CHECK_RUN_KIND, content: checkRunSchema }),
    artifacts.registerKind({ ...CITATION_CRITERIA_KIND, content: citationCriteriaSchema }),
    artifacts.registerKind({ ...CITATION_CHECK_KIND, content: citationCheckSchema }),
    artifacts.registerKind({ ...PLAN_ITEMS_CRITERIA_KIND, content: planItemsCriteriaSchema }),
    artifacts.registerKind({ ...PLAN_ITEMS_CHECK_KIND, content: planItemsCheckSchema }),
    capabilities.registerVerifier(
      requiredChecks({
        artifacts,
        spawner: subprocessSpawner(ctx.get('subprocess') as SubprocessRuntime),
        checkEnv: config.checkEnv,
        checkWritable: config.checkWritable,
        maxConcurrentChecks: config.maxConcurrentChecks,
        sandbox,
        namedTestTimeoutSeconds: config.namedTestTimeoutSeconds,
      }),
    ),
    capabilities.registerVerifier(installCheck(artifacts, subprocessSpawner(ctx.get('subprocess') as SubprocessRuntime))),
    capabilities.registerVerifier(citationCheck(artifacts, { internalHosts: config.citationInternalHosts })),
    capabilities.registerVerifier(planItemsCheck(artifacts)),
  ]
  ctx.effect(
    () => () => {
      for (const d of dispose) d()
    },
    'verifier registrations',
  )
  ctx.provide('verifiers', { refs: ['code.required-checks', 'release.install-check', 'research.citation-check', 'plan.items-check'] })
}
