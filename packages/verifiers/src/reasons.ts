/**
 * What a check needs besides its command (PROP-0007 decision 4): the fields and the one line saying why it failed. The Node the
 * repository asks for (decision 3) is `nodeBin` of `@system/attempt`, which a Worker's PATH uses too (fl-3).
 *
 * A check's free-form output is only quoted: its tail, unfiltered. No reporter glyph, package-manager noise or JUnit file is parsed:
 * a NODE_OPTIONS reporter would be inherited by every node child of the check (nested `node --test` runs, Hosts the smoke tests start).
 */
import { maskValues } from '@system/attempt'

export { nodeBin, satisfies } from '@system/attempt'

/** The most a check's own output adds to a verdict's reason. */
const OWN_ERROR_MAX = 300

/** The last non-empty lines of `text` that fit in `max` characters, on one line, each `secrets` value masked. */
function lastLines(text: string, secrets: readonly string[] = [], max = OWN_ERROR_MAX): string {
  if (max <= 0) return ''
  const clean = maskValues(text, secrets)
  const lines = clean
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const picked: string[] = []
  let size = 0
  for (const line of lines.reverse()) {
    const next = size + line.length + (picked.length ? 3 : 0)
    if (next > max) {
      if (!picked.length) picked.push(line.slice(-max))
      break
    }
    picked.unshift(line)
    size = next
    if (picked.length >= 3) break
  }
  return picked.join(' | ')
}

/** Format `stdout` and `stderr` when both have text, sharing `OWN_ERROR_MAX` between them. */
function bothStreams(stdout: string, stderr: string, secrets: readonly string[]): string {
  const sep = ' | '
  const avail = OWN_ERROR_MAX - 'stdout: '.length - sep.length - 'stderr: '.length
  const half = Math.floor(avail / 2)
  const outShort = lastLines(stdout, secrets, half)
  const errShort = lastLines(stderr, secrets, avail - half)
  const out = outShort.length < half ? outShort : lastLines(stdout, secrets, avail - errShort.length)
  const err = errShort.length < avail - half ? errShort : lastLines(stderr, secrets, avail - out.length)
  return `stdout: ${out}${sep}stderr: ${err}`
}

/**
 * Why a check that exited non-zero failed, as a reason line: the tail of its stderr and stdout (labelled `stdout:` and
 * `stderr:` when both have text, unlabelled when one does), unfiltered, else `name (exit N)`.
 * The failing test is not read from the output: the check's own reporter is not the verifier's to parse.
 */
export function failureLine(
  name: string,
  exitCode: number | null,
  signal: string | null,
  own: { stderr: string; stdout: string } | string,
  secrets: readonly string[] = [],
): { reason: string } {
  const last =
    typeof own === 'string'
      ? lastLines(own, secrets)
      : own.stderr.trim() && own.stdout.trim()
        ? bothStreams(own.stdout, own.stderr, secrets)
        : lastLines(own.stderr.trim() ? own.stderr : own.stdout, secrets)
  return { reason: last ? `${name}: ${last}` : `${name} (exit ${exitCode ?? signal})` }
}
