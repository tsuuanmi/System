/**
 * The `items` check (Items itemf-4, i-29; ADR-0033 decision 5), run as `node packages/work/bin/check-items.ts [repository-root]` (the
 * repository of the working directory by default; exit 1 on a problem): every Item file against `itemSchema`, its
 * file name and `id`, duplicate IDs, unknown `after`/`released` IDs and cycles, `.system/item.schema.json` against the generated
 * schema, a `develop` Item without `tests` or `files`, and the Anchor rule for the files added or changed against
 * `SYSTEM_CHECK_BASE`, read at the commit that last wrote the file. A missing `.system/items/` is one refusal; a directory holding only
 * `.gitkeep` has no Items and passes. Imports `zod` (through `item.ts`), so it needs an install. Importing the module does not run the command.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { gitSync, readAtSync, toplevelSync } from '../../git/src/index.ts'
import { entryTestsOf, itemFileAnchorProblems } from '../src/anchors.ts'
import { itemJsonSchema, itemSchema, type ItemFile } from '../src/item.ts'
import { dependencyProblems, type Item } from '../src/status-parse.ts'

const DIR = '.system/items'

export function itemsDirExists(top: string): boolean {
  return existsSync(join(top, DIR))
}

/** The problems of `.system/items/` in the repository at `top`, each starting with the file's path; the number of Items checked. */
export function checkItems(top: string): { problems: string[]; count: number } {
  const problems: string[] = []
  const files = new Map<string, ItemFile>()
  const names = readdirSync(resolve(top, DIR))
    .filter((n) => n.endsWith('.yaml'))
    .sort()
  const texts = new Map<string, string>()
  for (const name of names) {
    const path = `${DIR}/${name}`
    const text = readFileSync(resolve(top, path), 'utf8')
    texts.set(path, text)
    let raw: unknown
    try {
      raw = parseYaml(text)
    } catch (error) {
      problems.push(`${path}: ${(error as Error).message}`)
      continue
    }
    const parsed = itemSchema.safeParse(raw)
    if (!parsed.success) {
      problems.push(`${path}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'item'}: ${i.message}`).join('; ')}`)
      continue
    }
    const data = parsed.data
    if (name !== `${data.id}.yaml`) {
      problems.push(`${path}: file name does not match id ${data.id}`)
      continue
    }
    if (files.has(data.id)) {
      problems.push(`${path}: Item ${data.id} is listed already`)
      continue
    }
    files.set(data.id, data)
    if ((data.workflow ?? 'develop') === 'develop' && (!data.tests.length || !data.files.length))
      problems.push(`${path}: a develop Item names ${!data.tests.length ? 'no tests' : 'no files'} (tests[] and files[] are both required)`)
  }
  const items: Item[] = [...files.values()].map((f) => ({
    id: f.id,
    title: f.title,
    done: false,
    ...(f.after?.length ? { after: f.after } : {}),
    ...(f.released?.length ? { released: f.released } : {}),
  }))
  problems.push(...dependencyProblems(items, (id) => `${DIR}/${id}.yaml`))

  const schemaPath = resolve(top, '.system/item.schema.json')
  if (existsSync(schemaPath) && readFileSync(schemaPath, 'utf8') !== `${JSON.stringify(itemJsonSchema(), null, 2)}\n`)
    problems.push('.system/item.schema.json is out of date: run node packages/work/bin/item-schema.ts')

  const base = process.env.SYSTEM_CHECK_BASE
  if (base) {
    for (const [id, data] of files) {
      const path = `${DIR}/${id}.yaml`
      if (readAtSync(top, base, path) === texts.get(path)) continue
      const written = gitSync(top, ['log', '-1', '--format=%H', '--', path]).trim()
      // A file not yet committed, or changed in the tree, is read in the tree; otherwise at the commit that last wrote it.
      const atHead = written ? readAtSync(top, written, path) === texts.get(path) : false
      const read = atHead
        ? (p: string) => readAtSync(top, written, p)
        : (p: string) => (existsSync(resolve(top, p)) && !p.endsWith('/') ? safeRead(top, p) : undefined)
      for (const problem of itemFileAnchorProblems(data, read, entryTestsOf(read('.system/repository.yaml') ?? ''))) problems.push(`${path}: ${problem}`)
    }
  }
  return { problems, count: files.size }
}

function safeRead(top: string, p: string): string | undefined {
  try {
    return readFileSync(resolve(top, p), 'utf8')
  } catch {
    return undefined // a directory: the rule reads it as absent
  }
}

/** The command: 0 and a count summary, or 1 with the problems (one line when the directory is missing). */
function main(): number {
  const top = process.argv[2] ? resolve(process.argv[2]) : toplevelSync(process.cwd())
  if (!itemsDirExists(top)) {
    console.error(`${DIR}/ is missing in ${top}`)
    return 1
  }
  const { problems, count } = checkItems(top)
  if (problems.length) {
    console.error(`${DIR} has ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  ${p}`).join('\n')}`)
    return 1
  }
  console.log(`${DIR}: ${count} Item${count === 1 ? '' : 's'}, no problems`)
  return 0
}

if (import.meta.main) {
  try {
    process.exitCode = main()
  } catch (error) {
    console.error(`${DIR}: ${(error as Error).message}`)
    process.exitCode = 1
  }
}
