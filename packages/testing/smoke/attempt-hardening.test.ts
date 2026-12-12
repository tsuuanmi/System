/**
 * i-31 through a real Host and, when bubblewrap starts, the Sandbox: an offline Worker links required and optional output slots to a file only
 * the Host can read. Neither slot becomes an Artifact, no stored byte holds the file's content, and a safe sibling output is kept as partial.
 */
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fakeCodexHome } from '../support/accounts.ts'
import { after, before, test } from 'node:test'
import { layerSkip } from '../support/layer-gate.ts'
import { systemCli } from '../support/cli.ts'

const cli = systemCli('system-hardening')
const { home } = cli
const MARKER = 'HOST-ONLY-MARKER-i31'
const skip = layerSkip('bwrap', 'unprivileged user namespaces are off here (bubblewrap cannot start)')

type View = {
  events: unknown[]
  state: { status: string; reason?: string; steps: globalThis.Record<string, { outputs: Record<string, string>; partial?: Record<string, string> }> }
}
const system = (args: string[]) => cli.run(args)

const workflow = join(home, 'hardening.yaml')
const tools = join(home, 'tools')
const agent = join(tools, 'hardening-agent.mjs')
const target = join(home, 'host-only', 'marker')
const codexWorkflow = join(home, 'hardening-codex.yaml')
const codexHome = join(home, 'codex-account')

before(async () => {
  if (skip) return
  assert.equal(system(['init']).status, 0)
  mkdirSync(join(home, 'host-only'))
  mkdirSync(tools)
  copyFileSync(join(import.meta.dirname, '..', 'support', 'hardening-agent.mjs'), agent)
  copyFileSync(join(import.meta.dirname, '..', '..', 'runtime-cli', 'tests', 'fake-agent.mjs'), join(tools, 'fake-agent.mjs'))
  writeFileSync(target, MARKER)
  fakeCodexHome(codexHome, 'acct')
  writeFileSync(
    codexWorkflow,
    `schema: system.workflow/v1
id: hardening-codex
version: 1
steps:
  - id: write
    capabilities: [hardening.codex]
    inputs:
      brief: $work.input
    outputs: [result]
    instructions: write the output
`,
  )
  writeFileSync(
    workflow,
    `schema: system.workflow/v1
id: hardening
version: 1
steps:
  - id: write
    capabilities: [hardening.write]
    inputs:
      brief: $work.input
    outputs: [linked, safe]
    optionalOutputs: [extra]
    instructions: write the outputs
`,
  )
  writeFileSync(
    join(home, 'profiles', 'system', 'cordis.patch.yml'),
    `- id: runtime-cli\n  config: ${JSON.stringify({
      $patch: 'replace',
      accounts: [
        { ref: 'claude-code/1', runtime: 'claude-code', capabilities: ['hardening.write'], command: agent, tokenRef: 'CLAUDE_CODE_OAUTH_TOKEN', sandbox: true },
        { ref: 'codex/1', runtime: 'codex', capabilities: ['hardening.codex'], command: agent, codexHome, sandbox: true },
      ],
    })}\n`,
  )
  await cli.start()
  assert.equal(cli.run(['credentials', 'set', 'CLAUDE_CODE_OAUTH_TOKEN'], { input: 'fake-token\n', terminal: true }).status, 0)
  await cli.start()
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === 'attempts' ? [] : files(join(dir, e.name))) : e.isFile() ? [join(dir, e.name)] : [],
  )

test('i-31: a sandboxed Worker links output slots to a Host-only file and none of its bytes are stored', { skip, timeout: 300_000 }, () => {
  const brief = system(['task', 'new', '--text', `brief LINK:linked LINK-OPTIONAL:extra SAFE:safe TARGET:${target}`])
  assert.equal(brief.status, 0, brief.stderr)
  const ran = system(['work', 'submit', '--workflow', workflow, '--input', brief.stdout.trim()])
  const record = JSON.parse(system(['work', 'show', ran.stdout.trim().split('\n')[0]!]).stdout) as View
  assert.equal(record.state.status, 'failed', ran.stderr)
  assert.match(JSON.stringify(record.events), /wrote no output file for linked; refused: linked=symlink/)
  const step = record.state.steps.write!
  assert.deepEqual(Object.keys(step.outputs ?? {}), [])
  assert.deepEqual(Object.keys(step.partial ?? {}), ['safe'], 'the safe sibling stays available')
  assert.equal(system(['artifact', 'cat', step.partial!.safe!]).stdout, 'safe safe\n')
  for (const file of files(join(home, 'system'))) {
    if (statSync(file).size < 50_000_000) assert.equal(readFileSync(file).includes(MARKER), false, `${file} holds the marker`)
  }
})

test('i-32: a Codex Worker links staged auth.json to a Host file and the Account login stays unchanged', { skip, timeout: 300_000 }, () => {
  const login = readFileSync(join(codexHome, 'auth.json'))
  const brief = system(['task', 'new', '--text', `brief FAKE:outputs LINK-AUTH TARGET:${target}`])
  assert.equal(brief.status, 0, brief.stderr)
  const ran = system(['work', 'submit', '--workflow', codexWorkflow, '--input', brief.stdout.trim()])
  const shown = system(['work', 'show', ran.stdout.trim().split('\n')[0]!]).stdout
  assert.equal(JSON.parse(shown).state.status, 'succeeded', ran.stderr)
  assert.deepEqual(readFileSync(join(codexHome, 'auth.json')), login)
  for (const file of files(join(home, 'system'))) {
    if (statSync(file).size < 50_000_000) assert.equal(readFileSync(file).includes(MARKER), false, `${file} holds the marker`)
  }
})
