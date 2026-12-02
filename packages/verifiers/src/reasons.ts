/**
 * What a check needs besides its command (PROP-0007 decision 4): the fields and the one line saying why it failed. The Node the
 * repository asks for (decision 3) is `nodeBin` of `@system/runtime-cli/contract`, which a Worker's PATH uses too (fl-3).
 *
 * A check's free-form output is only quoted: its tail, unfiltered. No reporter glyph, package-manager noise or JUnit file is parsed:
 * a NODE_OPTIONS reporter would be inherited by every node child of the check (nested `node --test` runs, Hosts the smoke tests start).
 */
import { maskValues } from '@system/runtime-cli/contract'

export { nodeBin, satisfies } from '@system/runtime-cli/contract'

/** The most a check's own output adds to a verdict's reason. */
const OWN_ERROR_MAX = 300

/** The last non-empty lines of `text` that fit in `OWN_ERROR_MAX` characters, on one line, each `secrets` value masked. */
function lastLines(text: string, secrets: readonly string[] = []): string {
  const clean = maskValues(text, secrets)
  const lines = clean.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const picked: string[] = []
  let size = 0
  for (const line of lines.reverse()) {
    const next = size + line.length + (picked.length ? 3 : 0)
    if (next > OWN_ERROR_MAX) {
      if (!picked.length) picked.push(line.slice(-OWN_ERROR_MAX))
      break
    }
    picked.unshift(line)
    size = next
    if (picked.length >= 3) break
  }
  return picked.join(' | ')
}

/**
 * Why a check that exited non-zero failed, as a reason line: the tail of its stderr (else stdout), unfiltered, else `name (exit N)`.
 * The failing test is not read from the output: the check's own reporter is not the verifier's to parse.
 */
export function failureLine(name: string, exitCode: number | null, signal: string | null, own: { stderr: string; stdout: string } | string, secrets: readonly string[] = []): { reason: string } {
  const text = typeof own === 'string' ? own : own.stderr.trim() ? own.stderr : own.stdout
  const last = lastLines(text, secrets)
  return { reason: last ? `${name}: ${last}` : `${name} (exit ${exitCode ?? signal})` }
}
