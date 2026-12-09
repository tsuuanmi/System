/**
 * Item entry-1 (AGENTS.md: a new CLI command or MCP tool has a smoke test through a real Host): every Host operation and every `system`
 * command is driven by a file under packages/testing/smoke. An operation is driven when a smoke file gives its quoted name to a call or an
 * MCP tool; a command when a run of the `system` entry (`systemCli(...).run([...])`) starts with its words. entry-exemptions.json holds
 * the names uncovered today, each with a reason; the list only shrinks: a listed name that is covered, or that names nothing, fails too.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Command } from 'commander'
import { buildProgram, type CliIo } from '../../cli/src/cli.ts'
import { buildHostProgram, type HostProcess } from '../../cli/src/host-program.ts'
import { itemsCommand } from '../../cli/src/items-command.ts'
import { tableOf } from '../../host-protocol/src/index.ts'
import { operations, type Services } from '../../host-protocol/src/operations.ts'

const here = dirname(fileURLToPath(import.meta.url))
const smokeDir = join(here, '..', 'smoke')
const smoke = readdirSync(smokeDir)
  .filter((f) => f.endsWith('.test.ts'))
  .map((f) => readFileSync(join(smokeDir, f), 'utf8'))
const exemptions = JSON.parse(readFileSync(join(here, 'entry-exemptions.json'), 'utf8')) as {
  operations: Record<string, string>
  commands: Record<string, string>
}

/** The leaf commands of a program, as `work show`. */
const leaves = (command: Command, prefix: string[] = []): string[] =>
  command.commands.flatMap((c) => (c.commands.length === 0 ? [[...prefix, c.name()].join(' ')] : leaves(c, [...prefix, c.name()])))

const none = {} as never
const noop = (): void => {}
const thin = leaves(buildProgram(none, { out: noop, err: noop } as unknown as CliIo, noop, undefined, [itemsCommand]))
const hostProcess = leaves(buildHostProgram(none as HostProcess, { out: noop }, noop))
// What packages/cli/src/bin.ts and client.ts handle before a program is built: `init`, `update`, `mcp` and the `bootstrap` program of @system/bootstrap.
const entry = ['init', 'update', 'mcp', 'bootstrap check', 'bootstrap plan']
const commands = [...new Set([...thin, ...hostProcess, ...entry])].sort()
const ops = Object.keys(tableOf(operations({} as Services))).sort()

/** The text of a source with its comments blanked (string and template literals are kept whole, so a `//` inside one stays). */
export const withoutComments = (text: string): string =>
  text.replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => (m.startsWith('/') ? ' ' : m))

/** The words each `run([...])`/`runAsync([...])`/`system([...])` of a source starts with (its leading string literals); a commented call is none. */
export const argvsOf = (text: string): string[][] =>
  [...withoutComments(text).matchAll(/\b(?:run|runAsync|system)\(\s*\[((?:\s*'[^'\n]*'\s*,?)*)/g)].map((m) =>
    [...m[1]!.matchAll(/'([^'\n]*)'/g)].map((w) => w[1]!),
  )
const argvs = smoke.flatMap(argvsOf)
const commandCovered = (name: string): boolean => {
  const words = name.split(' ')
  return argvs.some((argv) => words.every((w, i) => argv[i] === w))
}
const operationCovered = (name: string): boolean => {
  const quoted = String.raw`['"\`]${name.replaceAll('.', String.raw`\.`)}['"\`]`
  const given = new RegExp(String.raw`(?:\.call|callTool)\(\s*(?:\{\s*name:\s*)?${quoted}`)
  return smoke.some((text) => given.test(text))
}

test('every Host operation is driven by a smoke test, or listed with a reason in entry-exemptions.json', () => {
  assert.ok(ops.length > 20, `read ${ops.length} operations`)
  const missing = ops.filter((n) => !operationCovered(n) && exemptions.operations[n] === undefined)
  assert.deepEqual(
    missing,
    [],
    `operations no file under packages/testing/smoke drives (add a smoke test, or an exemption with a reason): ${missing.join(', ')}`,
  )
  for (const [name, reason] of Object.entries(exemptions.operations)) {
    assert.ok(ops.includes(name), `exemption ${name} names no operation`)
    assert.ok(reason.trim() !== '', `exemption ${name} has no reason`)
    assert.ok(!operationCovered(name), `operation ${name} is driven by a smoke test now: delete its exemption`)
  }
})

test('every system command is driven by a smoke test, or listed with a reason in entry-exemptions.json', () => {
  assert.ok(commands.length > 20, `read ${commands.length} commands`)
  const missing = commands.filter((n) => !commandCovered(n) && exemptions.commands[n] === undefined)
  assert.deepEqual(missing, [], `commands no file under packages/testing/smoke runs (add a smoke test, or an exemption with a reason): ${missing.join(', ')}`)
  for (const [name, reason] of Object.entries(exemptions.commands)) {
    assert.ok(commands.includes(name), `exemption ${name} names no command`)
    assert.ok(reason.trim() !== '', `exemption ${name} has no reason`)
    assert.ok(!commandCovered(name), `command ${name} is driven by a smoke test now: delete its exemption`)
  }
})

/** The number of exemptions entry-exemptions.json holds: lowered when one goes, so a new exemption means editing this in review. */
const exemptionCount = { operations: 24, commands: 6 }

test('the exemption lists hold no more than the pinned count', () => {
  assert.equal(Object.keys(exemptions.operations).length, exemptionCount.operations, 'operations exemptions: lower the constant when one goes')
  assert.equal(Object.keys(exemptions.commands).length, exemptionCount.commands, 'commands exemptions: lower the constant when one goes')
})

test('argvsOf sees a system([...]) call and ignores a commented one', () => {
  const text = [
    "const a = system(['task', 'new', '--text', 'x'])",
    "// system(['line', 'comment'])",
    "/* system(['block', 'comment']) */",
    "const url = 'http://x'; run(['after', 'url'])",
  ].join('\n')
  assert.deepEqual(argvsOf(text), [
    ['task', 'new', '--text', 'x'],
    ['after', 'url'],
  ])
})
