/** The macOS implementation for a test: on macOS with its real programs, elsewhere with stand-ins for them (fixtures/macos). */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { macos, TOOLS, type Tools } from '../../src/macos.ts'

/** `state` is the directory of the stand-ins; undefined on macOS. */
export function macosHere(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'system-macos-')))
  // A program of a job that has just ended can still write its last file there: Node tries again when the directory is not empty.
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const records = join(root, 'home', 'namespaces')
  if (process.platform === 'darwin') return { root, records, tools: TOOLS, platform: macos({ tools: TOOLS, records }), state: undefined }
  const state = join(root, 'tools')
  mkdirSync(state)
  writeFileSync(join(state, 'boot'), 'A-BOOT')
  const tools = Object.fromEntries(
    Object.entries(TOOLS).map(([key, path]) => {
      const link = join(state, path.split('/').at(-1)!)
      symlinkSync(join(import.meta.dirname, '..', 'fixtures', 'macos', 'tool.py'), link)
      return [key, link]
    }),
  ) as unknown as Tools
  return { root, records, tools, platform: macos({ tools, records }), state }
}
