/**
 * itemf-8, i-28: `plan` proposes YAML Item files and refuses a repository without a tracked `.system/items/`,
 * verified by `plan.items-check` through a real Host with the fake Worker.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { hostClient, openCurrent } from '@system/host-protocol/client'
import { itemSchema } from '@system/work/contract'
import { parseAllDocuments } from 'yaml'
import { fakeAgent, systemCli } from '../support/cli.ts'
import { git } from '../support/repo.ts'

const cli = systemCli('system-plan-items', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
const system = (args: string[]) => cli.runAsync(args).done

type WorkShown = {
  events: { type: string; stepId?: string; verdict?: string; reason?: string; evidence?: string[] }[]
  state: { status: string; reason?: string; steps: Record<string, { state: string; outputs: Record<string, string> }> }
}

const show = async (workId: string): Promise<WorkShown> => JSON.parse((await system(['work', 'show', workId])).stdout) as WorkShown

function gitRepo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(home, 'repo-'))
  git(dir, 'init', '--quiet', '-b', 'dev')
  writeFileSync(join(dir, 'README.md'), 'base\n')
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  git(dir, 'add', '.')
  git(dir, 'commit', '--quiet', '-m', 'base')
  return dir
}

const VALID_ITEM_YAML = (id: string, intent: string) =>
  [
    `id: ${id}`,
    `title: Carry out ${id}`,
    `goal: Implement ${id}`,
    'anchors:',
    '  - path: README.md',
    '    excerpt: base',
    'files:',
    '  - path: README.md',
    '    why: example',
    'tests:',
    '  - path: tests/example.test.ts',
    '    name: example works',
    'entryNone: smoke fixture',
    'doneWhen:',
    '  - text: example works',
    `intent: "${intent}"`,
    '',
  ].join('\n')

let intentId = ''
let intentHex = ''

before(async () => {
  assert.equal((await system(['init'])).status, 0)
  writeFileSync(
    join(home, 'profiles', 'system', 'cordis.patch.yml'),
    `- id: runtime-cli
  config:
    $patch: replace
    accounts:
      - ref: claude-code/1
        runtime: claude-code
        capabilities: [repo.read, tier.standard]
        command: ${fakeAgent}
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN
        models: { standard: sonnet }
        maxConcurrentAttempts: 4
`,
  )
  await cli.start()
  const set = cli.run(['credentials', 'set', 'CLAUDE_CODE_OAUTH_TOKEN'], { input: 'fake\n', terminal: true })
  assert.equal(set.status, 0, set.stderr)
  await cli.start()
  const host = hostClient({ open: (who, opts) => openCurrent(home, who, opts), err: () => undefined })
  intentId = (await host.call('intent.new', { title: 'Plan items test', body: '## Outcome\nPropose items.\n' })).intent
  intentHex = intentId.slice('sha256:'.length, 'sha256:'.length + 12)
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

const taskFor = async (text: string, repository: string) =>
  (await system(['task', 'new', '--text', text, '--repo', repository, '--ref', 'HEAD', '--context', intentId])).stdout.trim().split('\n').at(-1)!

test('itemf-8: a plan Work on a repository with .system/items/ yields Items that parse, and output that does not parse fails the step', async () => {
  const validStream = `${VALID_ITEM_YAML('p-2', intentHex)}---\n${VALID_ITEM_YAML('p-3', intentHex)}`
  const badStream = 'id: p-2\ntitle: Missing required fields\n'
  const repository = gitRepo({
    '.system/items/p-1.yaml': VALID_ITEM_YAML('p-1', intentHex),
    'proposed-valid.yaml': validStream,
    'proposed-bad.yaml': badStream,
  })

  const okRun = await system([
    'work',
    'submit',
    '--workflow',
    'plan',
    '--input',
    await taskFor('FAKE:outputs FAKE:output-file=proposed-valid.yaml', repository),
  ])
  assert.equal(okRun.status, 0, okRun.stderr)
  const okWork = await show(okRun.stdout.trim())
  assert.equal(okWork.state.status, 'succeeded', okWork.state.reason)
  const okVerified = okWork.events.find((e) => e.type === 'verified')
  assert.equal(okVerified?.verdict, 'pass', 'expected plan.items-check to verify the proposed Items')
  const itemsId = okWork.state.steps.propose!.outputs.items!
  const cat = await system(['artifact', 'cat', itemsId])
  assert.equal(cat.status, 0, cat.stderr)
  const docs = parseAllDocuments(cat.stdout).map((d) => itemSchema.parse(d.toJS()))
  assert.deepEqual(
    docs.map((d) => [d.id, d.intent]),
    [
      ['p-2', intentHex],
      ['p-3', intentHex],
    ],
  )

  const badRun = await system(['work', 'submit', '--workflow', 'plan', '--input', await taskFor('FAKE:outputs FAKE:output-file=proposed-bad.yaml', repository)])
  assert.equal(badRun.status, 1, 'unparseable items must fail the plan Work')
  const badWork = await show(badRun.stdout.trim())
  assert.equal(badWork.state.status, 'failed')
  const badVerified = badWork.events.find((e) => e.type === 'verified')
  assert.equal(badVerified?.verdict, 'fail')
})

test('new plan Works emit YAML only; absent Item directories refuse and tracked empty directories plan normally', async () => {
  const proposal = VALID_ITEM_YAML('s-2', intentHex)
  const keep = gitRepo({ '.system/items/.gitkeep': '', 'proposed.yaml': proposal })
  const okRun = await system(['work', 'submit', '--workflow', 'plan', '--input', await taskFor('FAKE:outputs FAKE:output-file=proposed.yaml', keep)])
  assert.equal(okRun.status, 0, okRun.stderr)
  const okWork = await show(okRun.stdout.trim())
  assert.equal(okWork.state.status, 'succeeded', okWork.state.reason)
  assert.equal(okWork.events.find((e) => e.type === 'verified')?.verdict, 'pass')

  // No Markdown fallback: a repository with only STATUS.md refuses, naming the directory, and starts no Work.
  const statusOnly = gitRepo({
    'STATUS.md': '# Project\n\nAim: test\n\n- [ ] s-1 Existing item\n',
    'proposed-lines.txt': `- [ ] s-2 New item \`README.md\`: "base" Done when: tested (intent: ${intentHex})\n`,
  })
  const refused = await system([
    'work',
    'submit',
    '--workflow',
    'plan',
    '--input',
    await taskFor('FAKE:outputs FAKE:output-file=proposed-lines.txt', statusOnly),
  ])
  assert.notEqual(refused.status, 0)
  assert.match(`${refused.stdout}${refused.stderr}`, /\.system\/items\//)

  // A Task with no base refuses clearly rather than defaulting to status-lines.
  const noBase = (await system(['task', 'new', '--text', 'FAKE:outputs', '--context', intentId])).stdout.trim().split('\n').at(-1)!
  const noBaseRun = await system(['work', 'submit', '--workflow', 'plan', '--input', noBase])
  assert.notEqual(noBaseRun.status, 0)
  assert.match(`${noBaseRun.stdout}${noBaseRun.stderr}`, /base/)
})
