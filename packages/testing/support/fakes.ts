/**
 * The scripted `fakes` plugin is not in the shipped bundle: a test that needs it inserts the row through its own profile patch.
 * `withFakes` is that patch, so no test writes the row itself.
 */

/** psi-2: the `work` row with the CPU-pressure limit off, so a test Host never holds a step for the machine's load (the shipped default stays 30). */
export const NO_CPU_LIMIT = `- id: work
  config:
    admission:
      maxCpuPressure: 100
`

/** A profile patch with `NO_CPU_LIMIT` added, unless it already sets `maxCpuPressure` (a test of the limit sets its own). */
export function withoutCpuLimit(patch: string): string {
  if (/maxCpuPressure/.test(patch)) return patch
  // The profile's empty patch is a `[]` line (after comments); it must go, or the list that follows is not one YAML document.
  const kept = patch.replace(/^\[\]\s*$/m, '')
  return `${kept === '' || kept.endsWith('\n') ? kept : `${kept}\n`}${NO_CPU_LIMIT}`
}

export interface FakesConfig {
  workers: string[]
  /** Refs of the fake Workers (default one, `fake-worker`); `a/x` is an Account of the Provider `a`. */
  workerRefs?: string[]
  verifiers?: string[]
  effects?: string[]
}

/** A profile patch that turns the real `verifiers` and `effects` rows off and inserts `fakes` with `config` (YAML flow lists, as the tests wrote them). */
export function withFakes(config: FakesConfig): string {
  const lines = Object.entries(config).map(([key, list]) => `        ${key}: [${(list as string[]).join(', ')}]`)
  return `- id: verifiers
  disabled: true
- id: effects
  disabled: true
${NO_CPU_LIMIT}- insert:
    - id: fakes
      name: '@system/testing'
      config:
${lines.join('\n')}
`
}
