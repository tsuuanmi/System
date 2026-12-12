/**
 * i-31 through a real Host and, when bubblewrap starts, the Sandbox: an offline Worker links required and optional output slots to a file only
 * the Host can read. Neither slot becomes an Artifact, no stored byte holds the file's content, and a safe sibling output is kept as partial.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { gitIn } from '../support/repo.ts'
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

/**
 * i-33: the Host's real dependency install (`corepack pnpm install --frozen-lockfile`, no stand-in). The repository's `preinstall` script is the
 * controlled installer: it creates a ready file, then waits for a release file the test writes at the end.
 */
test('i-33: failed dependency preparation removes its worktree and cancellation reaches an active installer', { skip, timeout: 300_000 }, async () => {
  const bin = dirname(process.execPath)
  const scratch = mkdtempSync(join(home, 'i33-'))
  const ready = join(scratch, 'ready')
  const release = join(scratch, 'release')
  const hold = `import { existsSync, writeFileSync } from 'node:fs'
writeFileSync(${JSON.stringify(ready)}, 'x')
const end = Date.now() + 120_000
while (!existsSync(${JSON.stringify(release)}) && Date.now() < end) await new Promise((r) => setTimeout(r, 100))
`
  const repository = (name: string, lockfile: string | undefined, script?: string) => {
    const dir = join(scratch, name)
    mkdirSync(dir)
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', ...(script ? { scripts: { preinstall: 'node hold.mjs' } } : {}) }))
    if (script) writeFileSync(join(dir, 'hold.mjs'), script)
    if (lockfile !== undefined) writeFileSync(join(dir, 'pnpm-lock.yaml'), lockfile)
    writeFileSync(join(dir, '.gitignore'), 'node_modules/\n')
    gitIn(dir, ['init', '--quiet', '-b', 'main'])
    if (lockfile === undefined) {
      execFileSync(join(bin, 'corepack'), ['pnpm', 'install', '--lockfile-only', '--ignore-scripts'], {
        cwd: dir,
        stdio: 'pipe',
        env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ''}` },
      })
    }
    gitIn(dir, ['add', '.'])
    gitIn(dir, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'base'])
    return dir
  }
  const attempts = join(home, 'system', 'attempts')
  const before = existsSync(attempts) ? readdirSync(attempts) : []
  const cache = join(home, 'system', 'node-modules-cache')
  const settled = (repo: string) => {
    assert.deepEqual(
      gitIn(repo, ['worktree', 'list', '--porcelain', '-z'])
        .split('\0')
        .filter((l) => l.startsWith('worktree ')),
      [`worktree ${repo}`],
    )
    assert.deepEqual(existsSync(attempts) ? readdirSync(attempts).filter((a) => !before.includes(a)) : [], [], 'no attempt directory stays')
    assert.deepEqual(existsSync(cache) ? readdirSync(cache) : [], [], 'the cache holds no entry of the failed or cancelled fill')
  }
  const submit = (repo: string) => {
    const brief = system(['task', 'new', '--text', 'brief FAKE:outputs', '--repo', repo])
    assert.equal(brief.status, 0, brief.stderr)
    return cli.runAsync(['work', 'submit', '--workflow', workflow, '--input', brief.stdout.trim()])
  }
  try {
    // 1. The install fails: the Work fails and nothing of the attempt is left.
    const broken = repository('broken', 'lockfileVersion: not-a-version\nimporters: [\n')
    const failed = await submit(broken).done
    assert.equal(failed.status, 1, failed.stderr)
    const failure = JSON.parse(system(['work', 'show', failed.stdout.trim().split('\n')[0]!]).stdout) as View
    assert.equal(failure.state.status, 'failed')
    assert.match(JSON.stringify(failure.events), /the Worker threw/)
    settled(broken)

    // 2. The install is running (its script has written the ready file): a cancel reaches it.
    const slow = repository('slow', undefined, hold)
    const running = submit(slow)
    for (let i = 0; i < 1200 && !existsSync(ready); i++) await new Promise((r) => setTimeout(r, 100))
    assert.ok(existsSync(ready), 'the installer is running')
    const workId = running.stdout().trim().split('\n')[0]!
    assert.ok(workId, 'the submit printed its Work ID')
    const cancel = cli.run(['work', 'cancel', workId, '--reason', 'stop the install', '--wait'], { terminal: true })
    assert.equal(cancel.status, 0, cancel.stderr)
    assert.equal((await running.done).status, 5, 'cancelled')
    assert.equal((JSON.parse(system(['work', 'show', workId]).stdout) as View).state.status, 'cancelled')
    settled(slow)
  } finally {
    writeFileSync(release, 'x') // let a script the cancel did not reach end
  }
})
