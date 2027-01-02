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

/** The description in the header of the skill `name`. It throws with the reason when there is none, or the header is not that of `name`. */
function descriptionOf(name: string, text: string): string {
  const [before, head, ...rest] = text.split(/^---$/m)
  if (before !== '' || rest.length === 0) throw new Error('it does not begin with a header')
  let header: { name?: unknown; description?: unknown } | null
  try {
    header = parse(head!)
  } catch (error) {
    throw new Error(`its header is no YAML: ${(error as Error).message.split('\n')[0]}`)
  }
  if (typeof header?.description !== 'string' || header.description === '') throw new Error('its header has no description')
  if (typeof header.name !== 'string') throw new Error('its header has no name')
  if (header.name !== name) throw new Error(`its header has the name ${header.name}`)
  return header.description
}

/** `root` is the release. Nothing outside it is read, and no link is followed, so that no file of the Host home is given. */
export async function readSkill(root: string, { page }: Params<'skill.read'>): Promise<Result<'skill.read'>> {
  const skills = commonSkills(root).map((dir) => ({ name: basename(dir), path: join(dir, 'SKILL.md') }))
  const refused = () =>
    new ApiError(
      'refused',
      `page: give the name of a common skill (${skills.map(({ name }) => name).join(', ')}), or the path of a Markdown file under docs/, packages/ or .agents/, without .. and through no link, as System's repository names it: docs/operations/write-a-task.md`,
    )
  const read = async (path: string): Promise<string> => {
    if (!PAGE.test(path) || path.split('/').some((part) => NO_NAME.includes(part))) throw refused()
    const gone = () => new ApiError('not_found', `this release has no page ${path}`)
    const file = await realpath(join(root, path)).catch(() => {
      throw gone()
    })
    if (file !== join(await realpath(root), path)) throw refused()
    return readFile(file, 'utf8').catch(() => {
      throw gone()
    })
  }
  if (page !== undefined) {
    const path = skills.find(({ name }) => name === page)?.path ?? page
    return { pages: [{ path, text: await read(path) }] }
  }
  const pages: Result<'skill.read'>['pages'] = []
  const unreadable: NonNullable<Result<'skill.read'>['unreadable']> = []
  for (const { name, path } of skills)
    try {
      pages.push({ path, name, description: descriptionOf(name, await read(path)) })
    } catch (error) {
      unreadable.push({ path, name, reason: (error as Error).message })
    }
  return { pages, ...(unreadable.length > 0 && { unreadable }) }
}
