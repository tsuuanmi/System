/** The docs an Item's Task tells the Worker to keep in step, from `scripts/docs.py trace`. */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { listTree } from '@system/git'

/** The exit code of `scripts/docs.py trace` for a path or ID no document knows. */
const DOCS_UNKNOWN = 3

/**
 * Lines naming the docs to keep in step: for each word of the Item's line that is a tracked path
 * at the repository's HEAD, the docs `scripts/docs.py trace` lists for it (those whose `covers:` has
 * it). No model. A repository without scripts/docs.py (or, until DNA moves, tools/docs.py) adds nothing; a path the tool does not know
 * adds nothing for that path only; a failing tool adds nothing for it and is said on stderr.
 */
export async function docsToKeepInStep(repository: string, itemLine: string): Promise<string[]> {
  // N-1: DNA still keeps its docs checker at tools/docs.py (the layout before a4b63077 moved System's own to scripts/). Remove this fallback in the first System release made after DNA's tools/ has moved to scripts/ (DNA has no Item for that move yet; look for it in DNA's STATUS.md before each release).
  const script = ['scripts', 'tools'].map((dir) => `${dir}/docs.py`).find((file) => existsSync(join(repository, file)))
  if (!script) return []
  const lines: string[] = []
  try {
    const tracked = new Set((await listTree(repository, 'HEAD')).map((entry) => entry.path))
    const paths = [
      ...new Set(
        itemLine
          .split(/\s+/)
          .map((word) => word.replace(/^[`'"(]+|[`'",.;:)]+$/g, ''))
          .filter((word) => tracked.has(word)),
      ),
    ]
    const outputs = await Promise.all(
      paths.map(async (path) => {
        // docs.py exits DOCS_UNKNOWN (3) for a path no document knows: nothing to add for it, and nothing to say.
        const traced = await new Promise<{ code: unknown; stdout: string; stderr: string }>((done) =>
          execFile('python3', [script, 'trace', path], { cwd: repository, maxBuffer: 8 << 20 }, (error, stdout, stderr) =>
            done({ code: error ? ((error as { code?: unknown }).code ?? 1) : 0, stdout, stderr }),
          ),
        )
        if (traced.code === 0) return traced.stdout
        if (traced.code !== DOCS_UNKNOWN)
          process.stderr.write(`docs to keep in step not added for ${repository} (${path}): ${traced.stderr.trim() || `exit ${String(traced.code)}`}\n`)
        return ''
      }),
    )
    const seen = new Set<string>()
    for (let i = 0; i < paths.length; i += 1) {
      const path = paths[i]!
      const out = outputs[i]!
      for (const doc of out
        .split('\n')
        .map((line) => line.trim().split(/\s+/)[0]!)
        .filter(Boolean)) {
        if (seen.has(doc)) continue
        seen.add(doc)
        lines.push(`Keep ${doc} in step: it covers ${path}`)
      }
    }
  } catch (error) {
    process.stderr.write(`docs to keep in step not added for ${repository}: ${(error as Error).message}\n`)
    return []
  }
  return lines
}
