/**
 * "Clocks, one unit, one defaults table" (operator, 2026-12-02): every default of a timing value of the built packages is in
 * `packages/work/src/clocks.ts`, in milliseconds, with its class and why; a package reads it from there. This test holds the table to its
 * shape and finds a module that declares a timing constant of its own.
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { CLOCK_TABLE, CLOCKS } from '../../packages/work/src/clocks.ts'

test('every clock has a whole, positive number of milliseconds, a class and a reason', () => {
  for (const [name, clock] of Object.entries(CLOCK_TABLE)) {
    assert.ok(Number.isInteger(clock.ms) && clock.ms > 0, `${name}: ${clock.ms}`)
    assert.ok(['poll', 'stall', 'backstop'].includes(clock.kind), `${name}: ${clock.kind}`)
    assert.ok(clock.why.length >= 20 && !clock.why.endsWith('.'), `${name} says why in a line`)
    assert.ok(/Ms$/.test(name), `${name} is named in milliseconds`)
    assert.equal((CLOCKS as Record<string, number>)[name], clock.ms)
  }
})

/** Durations that are a domain rule (product behaviour, not a clock of the machinery), and so keep their value where the rule is. */
const DOMAIN = new Set(['DAY_MS', 'SIGN_IN_WARNING_MS', 'FAILED_WORKS_WINDOW_MS', 'HELD_FINDING_MS', 'PLAUSIBLE_MS'])
/** The web driver (src/driver of runtime-web, ported from System 1) does not read the table; its settings are the `settings` of its UI map. */
const OUTSIDE = /^packages\/runtime-web\/src\/driver\//

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    if (entry === 'node_modules' || entry === 'lib') return []
    if (statSync(path).isDirectory()) return sources(path)
    return path.endsWith('.ts') ? [path] : []
  })
}

test('no module of the built packages declares a timing constant of its own', () => {
  const declared = /^\s*(?:export )?const ([A-Za-z_]*(?:_MS|_SECONDS|_MINUTES|POLL|GRACE|RETRY|EVERY|TIMEOUT)[A-Za-z_]*) = [0-9_ *+/()]+\s*$/
  const found: string[] = []
  const src = (p: string) => {
    try {
      return sources(join('packages', p, 'src'))
    } catch {
      return []
    }
  }
  for (const package_ of readdirSync('packages').filter((p) => statSync(join('packages', p)).isDirectory())) {
    for (const file of src(package_)) {
      if (OUTSIDE.test(file) || file.endsWith('clocks.ts')) continue
      for (const [index, line] of readFileSync(file, 'utf8').split('\n').entries()) {
        const name = declared.exec(line)?.[1]
        if (name && !DOMAIN.has(name)) found.push(`${file}:${index + 1} ${name}`)
      }
    }
  }
  assert.deepEqual(found, [], 'move the default to packages/work/src/clocks.ts and read it from CLOCKS')
})

/** The delay of a timer or a sleep written as a number in place: `setTimeout(done, 100)`, `setTimeout(() => stop(), 1000)`, `sleep(25)`. A comment line is not read. */
function writesDelayInPlace(line: string): boolean {
  if (/^\s*(?:\/\/|\/?\*)/.test(line)) return false
  const inPlace = /\b(?:setTimeout|setInterval)\((?:[A-Za-z_][\w.]*|\(\)\s*=>\s*[^,()]*(?:\([^()]*\))?[^,()]*),\s*\d[\d_]*\s*\)|\bsleep\(\s*\d/
  return inPlace.test(line)
}

test('no module of the built packages writes the delay of a timer or a sleep as a number in place', () => {
  for (const line of ['setTimeout(done, 100)', 'setTimeout(() => stop(), 1000)', 'sleep(25)']) assert.ok(writesDelayInPlace(line), line)
  for (const line of ['// setTimeout(done, 100)', '  * sleep(25)', 'setTimeout(done, CLOCKS.vncPollMs)']) assert.ok(!writesDelayInPlace(line), line)
  const found: string[] = []
  for (const package_ of readdirSync('packages').filter((p) => statSync(join('packages', p)).isDirectory())) {
    let files: string[] = []
    try {
      files = sources(join('packages', package_, 'src'))
    } catch {}
    for (const file of files) {
      if (OUTSIDE.test(file) || file.endsWith('clocks.ts')) continue
      for (const [index, line] of readFileSync(file, 'utf8').split('\n').entries()) {
        if (writesDelayInPlace(line)) found.push(`${file}:${index + 1} ${line.trim()}`)
      }
    }
  }
  assert.deepEqual(found, [], 'name the delay in packages/work/src/clocks.ts and read it from CLOCKS')
})
