/**
 * Which skills of a release are common: the ones that a client gets, by the links of an update, over MCP and through
 * `skill.read`. It loads no code of the MCP SDK, since the Host and an update read it.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The directory of each common skill of the release at `root`, from there: what `packages/mcp/skills` holds, and the
 * skills that the steps of the Workflow `development` name. An earlier release can lack either.
 */
export function commonSkills(root: string): string[] {
  const own = join('packages', 'mcp', 'skills')
  const workflow = join(root, 'packages', 'work', 'workflows', 'development.yml')
  // The steps name them on one line each, `skills: [a, b]`.
  const steps = existsSync(workflow) ? [...readFileSync(workflow, 'utf8').matchAll(/^ +skills: \[([^\]]+)\]/gm)] : []
  return [
    ...(existsSync(join(root, own))
      ? readdirSync(join(root, own), { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => join(own, entry.name))
      : []),
    ...steps.flatMap(([, names]) => names!.split(',')).map((name) => join('.agents', 'skills', name.trim())),
  ]
}
