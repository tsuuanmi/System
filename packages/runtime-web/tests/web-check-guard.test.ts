/**
 * web-3a: the `web` check (`pnpm test:web`) is for tests that start a browser, Xvfb or a Host-driven site, so each file its
 * script lists must use the shared helper packages/testing/support/headed.ts (CHROME, skipHeaded) or the marker packages/testing/support/browser-test.ts, directly or through chatgpt-support.ts,
 * which imports it. A logic-only test belongs in the unit run (a `*.unit.test.ts` file beside it, matched by `pnpm test`):
 * it runs in seconds on every change instead of waiting for the web check.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
/** The files `test:web` runs: the `web` set of scripts/test-sets.json, as scripts/test-sets.ts prints it. */
const webFiles = (): string[] =>
  execFileSync(process.execPath, ['scripts/test-sets.ts', 'web'], { cwd: repo, encoding: 'utf8' }).split(/\s+/).filter(Boolean).sort()

/** Whether the test file starts a browser through the shared helper: it imports it, or imports chatgpt-support.ts, which does. */
const usesHeadedHelper = (file: string): boolean =>
  /support\/(headed|browser-test)\.ts'/.test(readFileSync(join(repo, file), 'utf8')) ||
  (/from '\.\/chatgpt-support\.ts'/.test(readFileSync(join(repo, file), 'utf8')) && usesHeadedHelper('packages/runtime-web/tests/chatgpt-support.ts'))

test('test:web lists files, and every one exists', () => {
  const files = webFiles()
  assert.ok(files.length >= 5, `test:web matches ${files.length} files`)
  for (const file of files) assert.ok(existsSync(join(repo, file)), file)
})

test('every file the web check runs uses the shared headed-browser helper; a logic-only test belongs in the unit run', () => {
  const logicOnly = webFiles().filter((file) => !usesHeadedHelper(file))
  assert.deepEqual(
    logicOnly,
    [],
    'these files in test:web start no browser: move each to <name>.unit.test.ts, which `pnpm test` runs, or use packages/testing/support/headed.ts or browser-test.ts',
  )
})
