/**
 * What every release of System gives a Worker beside its step and its Task: the common instructions, `.agents/shared/AGENTS.md`,
 * and the text of the skills that the step names, from `.agents/skills`. As text, since a Worker cannot open the Host home, and
 * a path of the Host is none on another machine.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { git, type GitTree } from '@system/git'

const agents = join(import.meta.dirname, '..', '..', '..', '.agents')
const COMMON = '.agents/shared/AGENTS.md'
const common = readFileSync(join(agents, 'shared', 'AGENTS.md'), 'utf8').trim()
/** The text of each skill of this release, by its name. */
const skills: ReadonlyMap<string, string> = new Map(
  readdirSync(join(agents, 'skills'))
    .map((name) => [name, join(agents, 'skills', name, 'SKILL.md')] as const)
    .filter(([, file]) => existsSync(file))
    .map(([name, file]) => [name, readFileSync(file, 'utf8').trim()]),
)

/** Whether this release has a skill of that name. */
export const hasSkill = (name: string): boolean => skills.has(name)

/** Which of the texts, the common one as `COMMON` and a skill by its name, `from` has itself. A link counts when it leads to a file of the commit. */
async function ownOf({ repository, commit }: Pick<GitTree, 'repository' | 'commit'>, names: readonly string[]): Promise<ReadonlySet<string>> {
  const asked = [[COMMON, COMMON], ...names.flatMap((name) => ['.agents', '.claude'].map((home) => [`${home}/skills/${name}/SKILL.md`, name]))]
  const said = await git(
    repository,
    ['cat-file', '--batch-check=%(objecttype) %(rest)', '--follow-symlinks'],
    {},
    { input: asked.map(([path, name]) => `${commit}:${path} ${name}\n`).join('') },
  )
  return new Set(said.split('\n').flatMap((line) => (line.startsWith('blob ') ? [line.slice('blob '.length)] : [])))
}

/**
 * What an Attempt that starts from `from`, or from no commit, is given of this release: empty when the commit has it all. A name
 * that this release lacks is passed over: only the pinned Workflow of a Work that another release admitted can hold one.
 */
export async function sharedText(names: readonly string[], from: Pick<GitTree, 'repository' | 'commit'> | undefined): Promise<string> {
  const own = from === undefined ? new Set<string>() : await ownOf(from, names)
  const texts = names.flatMap((name) => (own.has(name) ? [] : (skills.get(name) ?? [])))
  return [
    ...(own.has(COMMON)
      ? []
      : ['What follows is given by System to every Worker. The instructions of the step above, of the repository and the Task win over it.', common]),
    ...(texts.length === 0
      ? []
      : [
          'What follows are skills of System, given because the repository has none of these names: follow them too. The instructions of the step above, of the repository and the Task win over them, and a link in them to another file does not open here.',
          ...texts,
        ]),
  ].join('\n\n')
}
