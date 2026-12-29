/**
 * The tests of `pnpm check`: the test files that `scripts/tests.ts` names when every file that differs from the common
 * ancestor with `origin/dev` is a document (`*.md`), and every test for any other change, also when nothing differs or
 * the choice fails or is empty. A renamed or deleted file counts by its old name, and a file not committed counts.
 */
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')

/** The arguments of Node that run the tests, and what the output says of them. */
async function tests(): Promise<[args: string[], said: string]> {
  const every = (why: string): [string[], string] => [['--run', 'test'], `every test: ${why}`]
  try {
    // Loaded here, so that a script of the choice that does not load runs every test too.
    const { differing, testFiles, testsOf } = await import('./tests.ts')
    const changed = differing()
    const other = changed.find((file) => !file.endsWith('.md'))
    if (other !== undefined) return every(`${other} differs from the common ancestor with origin/dev`)
    if (changed.length === 0) return every('nothing differs from the common ancestor with origin/dev')
    const chosen = testsOf(changed)
    if (chosen.length === 0) return every('no test file reaches the documents that differ')
    return [
      ['--test', ...chosen],
      `a choice, ${chosen.length} of ${testFiles().length} test files: only documents differ from the common ancestor with origin/dev`,
    ]
  } catch (error) {
    return every(`the choice failed: ${(error instanceof Error ? error.message : String(error)).trim().replace(/\s+/g, ' ')}`)
  }
}

const [args, said] = await tests()
console.log(`tests: ${said}`)
// The compile cache is the one that `pnpm test` names.
const env = { ...process.env, NODE_COMPILE_CACHE: join(root, 'node_modules', '.cache', 'compile') }
process.exitCode = spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' }).status ?? 1
// Again, since a Check keeps only the end of a long output.
console.log(`tests: ${said}`)
