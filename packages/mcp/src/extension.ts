/** The common skills as the Skills extension of MCP gives them: `skills/list`, `skills/get` and `resources/read`. */
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { skillEntry, SkillCatalogError, SkillsExtension, type Skill } from '@modelcontextprotocol/server/ext/skills'
import { commonSkills } from './skills.ts'

/** The skills of one release, whole: a session keeps them also when the directory of the release is gone. */
export interface Skills {
  entries: Skill[]
  /** The text of each file of the skills, by its URI. A common skill is made of Markdown files. */
  texts: Map<string, string>
}

/**
 * The common skills of the release that holds this file. It throws when one lacks its file or is not of the form.
 * Contract between releases: an open session of an earlier or a later release calls this export and takes what it gives.
 */
export async function loadSkills(): Promise<Skills> {
  return gather((name, reason) => {
    throw new Error(`the skill ${name}: ${reason}`)
  })
}

/** The common skills that a server starts with: one that cannot be served is left out and named on stderr, so that it takes no tool from a session. */
export const startingSkills = (): Promise<Skills> => gather((name, reason) => void process.stderr.write(`mcp: the skill ${name} is not served: ${reason}\n`))

/** The common skills of the release that holds this file. `unserved` is told of each that lacks its file or is not of the form. */
async function gather(unserved: (name: string, reason: string) => void): Promise<Skills> {
  const root = join(import.meta.dirname, '..', '..', '..')
  const entries: Skill[] = []
  const texts = new Map<string, string>()
  for (const dir of commonSkills(root)) {
    const name = basename(dir)
    const files: Record<string, string> = {}
    try {
      for (const entry of readdirSync(join(root, dir), { withFileTypes: true, recursive: true })) {
        if (!entry.isFile()) continue
        const path = join(entry.parentPath, entry.name)
        files[path.slice(join(root, dir).length + 1)] = readFileSync(path, 'utf8')
      }
      entries.push(await skillEntry(name, files))
    } catch (error) {
      const reason = error instanceof SkillCatalogError ? error.problems.map(({ message }) => message).join('; ') : (error as Error).message
      unserved(name, reason.replace(/\s+/g, ' '))
      continue
    }
    for (const [path, text] of Object.entries(files)) texts.set(`skill://${name}/${path}`, text)
  }
  return { entries, texts }
}

/** The extension that serves what `skills` gives at each request, so that a session can take those of another release at once. */
export const skillsExtension = (skills: () => Skills) =>
  new SkillsExtension({
    source: {
      list: async () => ({ skills: skills().entries }),
      get: async (uri) => skills().entries.find((entry) => entry.uri === uri),
      read: async (uri) => {
        const text = skills().texts.get(uri)
        return text === undefined ? undefined : { text, mimeType: 'text/markdown' }
      },
    },
  })
