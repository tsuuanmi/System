/** The Projects of a Host that are no workspace: a directory `projects/<name>/` in the Host home, read afresh each time. */
import { lstat, opendir } from 'node:fs/promises'
import { join } from 'node:path'
import { projectName } from '@system/api'

/** Whether `projects/<name>` in this home is a directory itself, no link to one, under a name that a Project can have. */
export async function hasNotes(home: string | undefined, name: string): Promise<boolean> {
  if (home === undefined || !projectName.safeParse(name).success) return false
  return lstat(join(home, 'projects', name)).then(
    (entry) => entry.isDirectory(),
    () => false,
  )
}

/** The most names that a refusal gives. */
const NAMED = 50
const { compare } = new Intl.Collator('en')

/** These names and, with a `home`, those of its notes directories: each once, in alphabetical order, the first 50 and how many more. */
export async function projectsThere(workspaces: readonly string[], home?: string): Promise<string> {
  const first: string[] = []
  let count = 0
  // Only the names to give are kept, as the directory can hold very many.
  const add = (name: string) => {
    count++
    if (first.length === NAMED && compare(name, first.at(-1)!) > 0) return
    first.push(name)
    first.sort(compare)
    first.length = Math.min(first.length, NAMED)
  }
  workspaces.forEach(add)
  if (home !== undefined) {
    try {
      for await (const entry of await opendir(join(home, 'projects')))
        if (entry.isDirectory() && projectName.safeParse(entry.name).success && !workspaces.includes(entry.name)) add(entry.name)
    } catch {
      // Without the directory, or where it cannot be read, the names found so far are given.
    }
  }
  return count === 0 ? 'there is none' : `there are: ${first.join(', ')}${count > first.length ? ` and ${count - first.length} more` : ''}`
}
