/**
 * The bundled Workflows' reader: where their files are and which names they have. The files are the data of this package;
 * no other package knows their directory.
 */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** This package's directory (`lib/` is one level below it): the Workflows of this checkout. */
const OWN = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '')

/** A Workflow's bare name: how a caller names a bundled Workflow without knowing where the install keeps it. */
export const isWorkflowName = (text: string): boolean => /^[a-z0-9][a-z0-9-]*$/.test(text)

/**
 * The bundled Workflows' directory: under `SYSTEM_CODE` (an install's `current` link, so a switched link reads the other release's Workflows)
 * when it is set, else this checkout's own package. It is the rule of `codeRoot` in `@system/host-protocol`, which sits above this package.
 */
export const bundledWorkflowsDir = (env: Record<string, string | undefined> = process.env): string =>
  env.SYSTEM_CODE === undefined ? OWN : join(env.SYSTEM_CODE, 'packages', 'workflows')

/** The names the bundled Workflows had before wf-1; a bare old name is refused, naming the new one (wf-4). */
const RENAMED: Record<string, string> = {
  hygiene: 'maintain',
  ship: 'integrate',
  'plan-items': 'plan',
  'code-checks': 'verify',
  checks: 'verify',
  critique: 'review',
  land: 'integrate',
}

/** The path of the bundled Workflow `name` (`develop` is `develop.yaml`); refused naming the bundled names when there is none, or the new name of an old one. */
export function bundledWorkflowPath(name: string): string {
  const dir = bundledWorkflowsDir()
  const file = `${name}.yaml`
  const names = (): string[] => {
    try {
      return readdirSync(dir)
        .filter((f) => f.endsWith('.yaml'))
        .map((f) => f.slice(0, -5))
        .sort()
    } catch {
      return []
    }
  }
  // An old name is refused even while its file stays one release (checks.yaml, for the update path: a path is not a name).
  const now = Object.hasOwn(RENAMED, name) ? RENAMED[name] : undefined
  if (now) throw new Error(`workflow "${name}" is now "${now}"; name ${now} instead`)
  if (isWorkflowName(name) && names().includes(name)) return join(dir, file)
  throw new Error(`unknown workflow "${name}": the bundled Workflows are ${names().join(', ')}; or give the path of a Workflow .yaml file`)
}
