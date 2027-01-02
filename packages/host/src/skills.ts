/** The operation `skill.read`: the common skills and the pages that they name, from the release that the Host runs from. */
import { readFile, realpath } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { ApiError, type Params, type Result } from '@system/api'
import { commonSkills } from '@system/mcp/skills'
import { parse } from 'yaml'

/** A Markdown file under one of the directories of documents, written as the repository names it. */
const PAGE = /^(?:docs|packages|\.agents)\/(?:[^/\\\0]+\/)*[^/\\\0]+\.md$/
/** What is a step of a path and no name, and what the repository does not hold. */
const NO_NAME = ['.', '..', 'node_modules']

/** `root` is the release. Nothing outside it is read, and no link is followed, so that no file of the Host home is given. */
export async function readSkill(root: string, { page }: Params<'skill.read'>): Promise<Result<'skill.read'>> {
  const skills = commonSkills(root).map((dir) => ({ name: basename(dir), path: join(dir, 'SKILL.md') }))
  if (page === undefined)
    return {
      pages: await Promise.all(
        skills.map(async ({ name, path }) => {
          const [, head] = (await readFile(join(root, path), 'utf8')).split(/^---$/m)
          return { path, name, description: (parse(head!) as { description: string }).description }
        }),
      ),
    }
  const refused = () =>
    new ApiError(
      'refused',
      `page: give the name of a common skill (${skills.map(({ name }) => name).join(', ')}), or the path of a Markdown file under docs/, packages/ or .agents/, without .. and through no link, as System's repository names it: docs/operations/write-a-task.md`,
    )
  const path = skills.find(({ name }) => name === page)?.path ?? page
  if (!PAGE.test(path) || path.split('/').some((part) => NO_NAME.includes(part))) throw refused()
  const gone = () => new ApiError('not_found', `this release has no page ${path}`)
  const file = await realpath(join(root, path)).catch(() => {
    throw gone()
  })
  if (file !== join(await realpath(root), path)) throw refused()
  const text = await readFile(file, 'utf8').catch(() => {
    throw gone()
  })
  return { pages: [{ path, text }] }
}
