// Ported from System 1 (tsuuanmi/system @ f199a277): packages/ui-ops/src/site.ts. Changes: packages/runtime-web/README.md.
/** The shipped map of a website driver, read and validated once per process. */
import { readFileSync } from 'node:fs'
import { loadUiMap, type UiMap } from './map.ts'

/** Each shipped map file's text as it was when first read and validated, or why it is not valid: a map is part of the code, so it is read once per process (WW6f). */
const shipped = new Map<string, { text: string } | { problem: string }>()

/** Read and validate a shipped map file once; later calls give the same answer whatever the file has become. */
function shippedText(file: URL): { text: string } | { problem: string } {
  let found = shipped.get(file.href)
  if (!found) {
    try {
      const text = readFileSync(file, 'utf8')
      loadUiMap(text)
      found = { text }
    } catch (error) {
      found = { problem: (error as Error).message.split('\n')[0]! }
    }
    shipped.set(file.href, found)
  }
  return found
}

/** A driver's shipped map file as loaded once, with an optional local overlay merged after it. */
export function shippedMapOf(file: URL, overlay?: string): UiMap {
  const found = shippedText(file)
  if ('problem' in found) throw new Error(found.problem)
  return loadUiMap(found.text, overlay)
}

/** Why a shipped map file did not load (one line), if it did not. */
export const shippedMapProblemOf = (file: URL): string | undefined => {
  const found = shippedText(file)
  return 'problem' in found ? found.problem : undefined
}
