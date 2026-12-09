/**
 * The `sandbox` Account option (ADR-0016 decisions 2, 3, 6): DSH's Sandbox around a CLI Runtime's process. The policy it builds is
 * tested as a pure function; the layer itself with a shell script as the agent, through `agentWorker`, the real provider and a real process.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer as http } from 'node:http'
import { createServer as unix } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { memoryArtifacts } from '../../testing/support/memory.ts'
import { localSandbox } from '../../testing/support/local-sandbox.ts'
import { layerSkip } from '../../testing/support/layer-gate.ts'
import { processSpawner } from '../../testing/support/process.ts'
import { git } from '../../testing/support/repo.ts'
import { GIT_TREE_KIND, TASK_KIND, gitTreeSchema, snapshot, taskSchema, type WorkerRequest } from '@system/work'
import {
  SANDBOX_LAYER_UNAVAILABLE,
  attemptSandbox,
  hostRelease,
  realHost,
  startCommand,
  sandboxPolicy,
  type Confiner,
  type SandboxHost,
  type Workspace,
} from '@system/attempt'
import { agentWorker, type Account } from '../src/agent.ts'

const here = dirname(fileURLToPath(import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'system-sandbox-'))
after(() => rmSync(root, { recursive: true, force: true }))

const plan = {
  home: '/home/op',
  state: '/home/op/.dsh/system',
  common: { dir: '/srv/repo/.git', hooks: true },
  readOnly: ['/home/op/.nvm/versions/node/v24/bin'],
  readWrite: ['/home/op/.dsh/system/antigravity/a/.gemini'],
  writesRepository: true,
}
const ws = { root: '/home/op/.dsh/system/attempts/a1', work: '/home/op/.dsh/system/attempts/a1/work' } as Workspace

test('the policy hides the passwd home and the Host state, opens the attempt and the git data, and mounts the toolchain and git config read-only', () => {
  assert.deepEqual(sandboxPolicy(ws, plan), {
    mode: 'workspace-write',
    workspaceRoot: ws.root,
    additionalWritableRoots: ['/srv/repo/.git'],
    hiddenRoots: ['/home', '/home/op/.dsh/system'],
    readOnlyRoots: ['/home/op/.nvm/versions/node/v24/bin', '/srv/repo/.git/config', '/srv/repo/.git/hooks'],
    writableFiles: ['/home/op/.dsh/system/antigravity/a/.gemini'],
  })
  const bare = sandboxPolicy(ws, { ...plan, common: undefined })
  assert.deepEqual(bare.additionalWritableRoots, [])
  assert.deepEqual(bare.readOnlyRoots, plan.readOnly)
  assert.deepEqual(
    sandboxPolicy(ws, { ...plan, common: { dir: '/srv/repo/.git', hooks: false } }).readOnlyRoots,
    [...plan.readOnly, '/srv/repo/.git/config'],
    'no hooks directory, none named',
  )
  assert.deepEqual(sandboxPolicy(ws, { ...plan, writesRepository: false }), {
    mode: 'workspace-write',
    workspaceRoot: ws.root,
    additionalWritableRoots: [],
    hiddenRoots: ['/home', '/home/op/.dsh/system'],
    readOnlyRoots: ['/home/op/.nvm/versions/node/v24/bin', ws.work, '/srv/repo/.git'],
    writableFiles: ['/home/op/.dsh/system/antigravity/a/.gemini'],
  })
  assert.deepEqual(sandboxPolicy(ws, { ...plan, home: '/op' }).hiddenRoots, ['/op', plan.state], 'a passwd home directly under `/` is hidden alone')
  assert.deepEqual(sandboxPolicy(ws, { ...plan, common: undefined, writesRepository: false }).readOnlyRoots, [...plan.readOnly, ws.work])
})

// ---- through a real process ----

const skip = layerSkip('bwrap', 'unprivileged user namespaces are off here (bubblewrap cannot start)')

const memory = () => memoryArtifacts({ ...TASK_KIND, content: taskSchema }, { ...GIT_TREE_KIND, content: gitTreeSchema })

/** A fake home with a `.ssh`, a fake DSH_HOME/system with a store and a listening Host socket, a repository, and the probe script; the layer is told the fake home. */
async function setup(
  host: (home: string) => SandboxHost,
  sandbox = true,
  runtime: 'claude-code' | 'antigravity' = 'claude-code',
  confiner: () => Confiner | undefined = () => localSandbox(),
  options: {
    capabilities?: string[]
    outputs?: string[]
    agentScript?: string
    attemptData?: (repository: string, home: string) => Record<string, Record<string, string>>
  } = {},
) {
  const dir = mkdtempSync(join(root, 'case-'))
  const home = join(dir, 'home'),
    state = join(dir, 'dsh', 'system'),
    repository = join(dir, 'repo'),
    tools = join(dir, 'tools')
  for (const d of [join(home, '.ssh'), state, repository, tools]) mkdirSync(d, { recursive: true })
  writeFileSync(join(home, '.ssh', 'id_ed25519'), 'secret')
  writeFileSync(join(state, 'state.sqlite'), 'store')
  mkdirSync(join(state, 'credentials'), { recursive: true })
  writeFileSync(join(state, 'credentials', 'GITHUB_TOKEN'), 'ghp_secret')
  const socket = unix()
  const cwd = process.cwd()
  process.chdir(state)
  socket.listen('host.sock')
  process.chdir(cwd)
  await new Promise((resolve) => socket.once('listening', resolve))
  const web = http((_, res) => res.end('ok')).listen(0, '127.0.0.1')
  await new Promise((resolve) => web.once('listening', resolve))
  git(repository, 'init', '--quiet')
  writeFileSync(join(repository, 'README.md'), 'base\n')
  git(repository, 'add', '.')
  git(repository, 'commit', '--quiet', '-m', 'base')
  mkdirSync(join(repository, '.git', 'hooks'), { recursive: true })
  const command = join(tools, 'agent.sh')
  if (options.agentScript !== undefined) writeFileSync(command, options.agentScript)
  else copyFileSync(join(here, runtime === 'antigravity' ? 'fake-sandbox-agy.sh' : 'fake-sandbox-agent.sh'), command)
  execFileSync('chmod', ['+x', command])
  writeFileSync(
    join(tools, 'probe.conf'),
    `HOME_DIR=${home}\nSTATE=${state}\nCOMMON=${join(repository, '.git')}\nPORT=${(web.address() as { port: number }).port}\n`,
  )
  const artifacts = memory().artifacts
  const producer = { type: 'operator' as const, ref: 'tester' }
  const base = (await artifacts.put({ ...GIT_TREE_KIND, content: await snapshot(repository), classification: 'local-private', producer })).id
  const input = (await artifacts.put({ ...TASK_KIND, content: { instructions: 'probe', base }, inputs: [base], classification: 'local-private', producer })).id
  const agyHome = join(dir, 'agy')
  mkdirSync(join(agyHome, '.gemini', 'antigravity-cli'), { recursive: true })
  writeFileSync(join(agyHome, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), 'tok\n')
  const account: Account = {
    ref: `${runtime}/1`,
    runtime,
    ...(runtime === 'antigravity' ? { agyHome } : {}),
    capabilities: ['repo.write'],
    command,
    version: async () => 'fake',
    token: async () => 't',
    ...(sandbox ? { sandbox: true as const } : {}),
  }
  const request: WorkerRequest = {
    workId: 'work:t',
    attemptId: `attempt:${Math.random().toString(16).slice(2)}`,
    stepId: 'implement',
    capabilities: options.capabilities ?? ['repo.write'],
    inputs: { task: input },
    outputs: options.outputs ?? ['change'],
    signal: new AbortController().signal,
  }
  const attempts = join(state, 'attempts')
  const worker = agentWorker(account, artifacts, processSpawner, attempts, {
    sandbox: confiner,
    host: host(home),
    ...(options.attemptData ? { attemptData: options.attemptData(repository, home) } : {}),
  })
  return {
    worker,
    request,
    repository,
    close: () => {
      socket.close()
      web.close()
    },
    home,
    state,
  }
}

test('a Worker in the layer cannot read the Host store, reach its socket, list ~/.ssh or write hooks and config; it commits, runs node --test and reaches the network', {
  skip,
}, async () => {
  const s = await setup((home) => ({ ...realHost(), home: () => home }))
  try {
    const result = await s.worker.run(s.request)
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(
      result.message,
      'state=denied;creds=denied;tmp=ok;socket=denied;ssh=denied;home=empty;hooks=denied;config=denied;commit=ok;nodetest=ok;network=open;',
    )
    assert.deepEqual(
      (result.executor!.scope as { sandbox: unknown }).sandbox,
      'bwrap',
      'the attempt records the runner that confined it (enforcement is full, or it never ran)',
    )
    assert.equal(git(s.repository, 'config', '--get', 'core.bare').trim(), 'false', 'the config is as it was')
  } finally {
    s.close()
  }
})

test('the same probe without the option sees and does it all: the layer is what hides it', { skip }, async () => {
  const s = await setup((home) => ({ ...realHost(), home: () => home }), false)
  try {
    const result = await s.worker.run(s.request)
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(
      result.message,
      'state=read;creds=read;tmp=ok;socket=connected;ssh=listed;home=listed;hooks=written;config=written;commit=ok;nodetest=ok;network=open;',
    )
    assert.equal((result.executor!.scope as { sandbox: unknown }).sandbox, false)
  } finally {
    s.close()
  }
})

test('with no runner the attempt fails as an Outside failure and the agent never ran', async () => {
  const s = await setup(
    (home) => ({ ...realHost(), home: () => home }),
    true,
    'claude-code',
    () => localSandbox({ unavailable: true }),
  )
  try {
    const result = await s.worker.run(s.request)
    assert.equal(result.status, 'failed')
    assert.match(result.reason!, new RegExp(SANDBOX_LAYER_UNAVAILABLE))
    assert.equal(result.failure?.kind, 'load')
    assert.equal(result.usage, undefined, 'the agent printed nothing')
  } finally {
    s.close()
  }
})

test('a runner that reports anything but full enforcement fails the attempt as an Outside failure, and the agent never ran', async () => {
  const partial: Confiner = { confine: async (argv) => ({ argv: [...argv], enforcement: 'partial' }) }
  const s = await setup(
    (home) => ({ ...realHost(), home: () => home }),
    true,
    'claude-code',
    () => partial,
  )
  try {
    const result = await s.worker.run(s.request)
    assert.equal(result.status, 'failed')
    assert.match(result.reason!, /partial/)
    assert.equal(result.failure?.kind, 'load')
    assert.equal(result.usage, undefined, 'the agent printed nothing')
  } finally {
    s.close()
  }
})

test('when giving the Attempt its variables and policy throws, the Attempt fails as a Sandbox failure with cause sandbox-layer', async () => {
  const s = await setup((home) => ({
    ...realHost(),
    home: () => home,
    release: () => {
      throw new Error('disk full')
    },
  }))
  try {
    const result = await s.worker.run(s.request)
    assert.equal(result.status, 'failed')
    assert.match(result.reason!, new RegExp(SANDBOX_LAYER_UNAVAILABLE))
    assert.match(result.reason!, /disk full/)
    assert.equal(result.failure?.kind, 'load')
    assert.equal(result.failure?.cause, 'sandbox-layer')
    assert.equal(result.usage, undefined, 'the agent never ran')
  } finally {
    s.close()
  }
})

test('a step that does not write the repository creates no hooks directory in a git directory that has none; one that writes does', () => {
  const dir = mkdtempSync(join(root, 'nohooks-'))
  const common = join(dir, 'git')
  mkdirSync(common)
  const ws = { root: join(dir, 'a'), work: join(dir, 'a', 'work'), home: join(dir, 'a', 'home') } as Workspace
  const host: SandboxHost = { home: () => join(dir, 'home'), gitCommonDir: () => common, gitHelpers: () => [], release: () => undefined }
  const input = { state: join(dir, 'state'), command: '/bin/sh', env: { PATH: '/usr/bin' } }
  attemptSandbox(ws, { ...input, writesRepository: false }, host)
  assert.ok(!existsSync(join(common, 'hooks')), 'read step: none created')
  attemptSandbox(ws, { ...input, writesRepository: true }, host)
  assert.ok(existsSync(join(common, 'hooks')), 'write step: an empty one')
})

test('an Account with the option and no sandbox service fails as an Outside failure', async () => {
  const s = await setup(
    (home) => ({ ...realHost(), home: () => home }),
    true,
    'claude-code',
    () => undefined,
  )
  try {
    const result = await s.worker.run(s.request)
    assert.equal(result.status, 'failed')
    assert.equal(result.failure?.kind, 'load')
    assert.match(result.reason!, new RegExp(SANDBOX_LAYER_UNAVAILABLE))
  } finally {
    s.close()
  }
})

test('an Antigravity attempt in the layer runs the repository Node first on PATH and cannot list the passwd home .ssh', { skip }, async () => {
  const s = await setup((home) => ({ ...realHost(), home: () => home }), true, 'antigravity')
  try {
    const result = await s.worker.run(s.request)
    assert.equal(result.status, 'succeeded', result.reason)
    const [, version, ssh] = /^node=(v[\d.]+);ssh=(\w+);$/.exec(result.message!.trim()) ?? []
    const satisfies = (v: string) => {
      const [a = 0, b = 0] = v.slice(1).split('.').map(Number),
        [x, y] = [24, 9]
      return a > x || (a === x && b >= y)
    }
    assert.ok(version && satisfies(version), `node -v printed ${version} (engines.node >=24.9.0)`)
    assert.equal(ssh, 'denied')
    assert.deepEqual((result.executor!.scope as { sandbox: unknown }).sandbox, 'bwrap')
  } finally {
    s.close()
  }
})

test('in the Sandbox of a repo.read step, writing the checkout and git stash fail while writing outputs succeeds; in repo.write all three succeed', {
  skip,
}, async () => {
  const probeScript = [
    '#!/bin/sh',
    'r=""',
    'add() { r="$r$1;"; }',
    '(echo x > probe.txt) 2>/dev/null && add checkout=ok || add checkout=denied',
    '(if [ -f probe.txt ]; then git add probe.txt && git -c user.name=t -c user.email=t@t stash push -q -m s; else git update-ref refs/stash HEAD; fi) 2>/dev/null && add stash=ok || add stash=denied',
    '(echo out > ../out/findings) 2>/dev/null && add out=ok || add out=denied',
    '(echo x > "$HOME/probe") 2>/dev/null && add home=ok || add home=denied',
    'git status --porcelain >/dev/null 2>&1 && add status=ok || add status=failed',
    'printf \'{"type":"result","subtype":"success","is_error":false,"result":"%s","structured_output":{"status":"done","reason":"%s"},"usage":{"input_tokens":1,"output_tokens":1}}\\n\' "$r" "$r"',
  ].join('\n')

  const ro = await setup(
    (home) => ({ ...realHost(), home: () => home }),
    true,
    'claude-code',
    () => localSandbox(),
    {
      capabilities: ['repo.read'],
      outputs: ['findings'],
      agentScript: probeScript,
    },
  )
  try {
    const result = await ro.worker.run(ro.request)
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(result.message, 'checkout=denied;stash=denied;out=ok;home=ok;status=ok;')
    assert.equal(git(ro.repository, 'for-each-ref', 'refs/stash').trim(), '', 'no stash ref written')
  } finally {
    ro.close()
  }

  const rw = await setup(
    (home) => ({ ...realHost(), home: () => home }),
    true,
    'claude-code',
    () => localSandbox(),
    {
      capabilities: ['repo.write'],
      outputs: ['change'],
      agentScript: probeScript,
    },
  )
  try {
    const result = await rw.worker.run(rw.request)
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(result.message, 'checkout=ok;stash=ok;out=ok;home=ok;status=ok;')
    assert.notEqual(git(rw.repository, 'rev-parse', '--verify', '--quiet', 'refs/stash').trim(), '', 'stash ref written')
  } finally {
    rw.close()
  }
})

// ---- what the layer binds from the hidden home (ADR-0016 decision 2; iso-6) ----

/** An operator-like home, a throwaway attempt root and the policy `attemptPolicy` builds for it (no repository), as the Worker does. */
function operator(path: (home: string) => string[], build?: (home: string, attempt: string, running: { module: string }) => void) {
  const dir = mkdtempSync(join(root, 'op-'))
  const home = join(dir, 'home'),
    state = join(dir, 'dsh', 'system'),
    attempt = join(state, 'attempts', 'a1')
  const ws = { root: attempt, work: join(attempt, 'work'), home: join(attempt, 'home') } as Workspace
  for (const d of [home, state, ws.work, ws.home]) mkdirSync(d, { recursive: true })
  const running = { module: '' }
  build?.(home, attempt, running)
  const PATH = [...path(home), ...(process.env.PATH ?? '').split(':')].join(':')
  // `running.module`: the file the Host "runs from" (`hostRelease` reads its real path); a test sets it inside an install's release.
  const host: SandboxHost = {
    home: () => home,
    gitCommonDir: () => undefined,
    gitHelpers: () => [],
    release: (p) => hostRelease(p, running.module || undefined),
  }
  const plan = (command = '/bin/sh') => {
    return attemptSandbox(ws, { state, command, env: { PATH }, writesRepository: true }, host).policy
  }
  const run = async (script: string, command = '/bin/sh', env: Record<string, string> = {}) => {
    const { argv } = await localSandbox().confine(['/bin/sh', '-c', script], plan(command))
    return spawnSync(argv[0]!, argv.slice(1), { env: { PATH, HOME: ws.home, ...env }, cwd: ws.work, encoding: 'utf8' })
  }
  return { home, state, ws, PATH, plan, run, running, host }
}
const file = (path: string, text = 'x', mode?: number) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text, mode ? { mode } : undefined)
}

test('a PATH entry is bound as it is, never its parent: ~/.local/share and ~/.cargo stay hidden, and a script in ~/.local/bin runs', { skip }, async () => {
  const o = operator(
    (h) => [join(h, '.local', 'bin'), join(h, '.cargo', 'bin'), join(h, 'go', 'bin')],
    (h) => {
      file(join(h, '.local', 'bin', 'hello'), '#!/bin/sh\necho hi\n', 0o755)
      file(join(h, '.local', 'share', 'keyrings', 'x'))
      file(join(h, '.cargo', 'bin', 'cargo'), '#!/bin/sh\n', 0o755)
      file(join(h, '.cargo', 'credentials.toml'), 'token')
      file(join(h, 'go', 'bin', 'gopls'), '#!/bin/sh\n', 0o755)
      file(join(h, 'go', 'pkg', 'x'))
    },
  )
  const r = await o.run(
    `hello; for p in .local/share/keyrings/x .cargo/credentials.toml go/pkg/x; do [ -e ${o.home}/$p ] && echo SEEN $p; done; ls ${o.home}/.local ${o.home}/.cargo ${o.home}/go`,
  )
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /^hi$/m)
  assert.doesNotMatch(r.stdout, /SEEN/)
  assert.equal(/credentials|keyrings|share|pkg/.test(r.stdout), false, r.stdout)
})

test("a launcher that is a link out of its PATH entry runs through the real path's directory only", { skip }, async () => {
  const o = operator(
    (h) => [join(h, '.local', 'bin')],
    (h) => {
      file(join(h, '.local', 'share', 'tool', 'versions', '1', 'tool'), '#!/bin/sh\necho tool-ran\n', 0o755)
      file(join(h, '.local', 'share', 'other', 'y'))
      mkdirSync(join(h, '.local', 'bin'), { recursive: true })
      symlinkSync(join(h, '.local', 'share', 'tool', 'versions', '1', 'tool'), join(h, '.local', 'bin', 'tool'))
    },
  )
  const r = await o.run(`tool; [ -e ${o.home}/.local/share/other ] && echo SEEN-other`)
  assert.match(r.stdout, /tool-ran/, r.stderr)
  assert.doesNotMatch(r.stdout, /SEEN/)
})

test("the Runtime's binary, a link into the home, runs by its real directory and binds no more", { skip }, async () => {
  let command = ''
  const o = operator(
    () => [],
    (h) => {
      file(join(h, '.local', 'share', 'claude', 'versions', '2', 'claude'), '#!/bin/sh\necho claude-ran\n', 0o755)
      file(join(h, '.local', 'share', 'keyrings', 'x'))
      command = join(h, '.local', 'bin', 'claude')
      mkdirSync(dirname(command), { recursive: true })
      symlinkSync(join(h, '.local', 'share', 'claude', 'versions', '2', 'claude'), command)
    },
  )
  const r = await o.run(`${startCommand(command, o.home)}; [ -e ${o.home}/.local/share/keyrings ] && echo SEEN`, command)
  assert.match(r.stdout, /claude-ran/, r.stderr)
  assert.doesNotMatch(r.stdout, /SEEN/)
})

test('an nvm binary that is a link into ../lib/node_modules runs: the lib beside bin is bound because the entry links into it', { skip }, async () => {
  const o = operator(
    (h) => [join(h, '.nvm', 'versions', 'node', 'v1', 'bin')],
    (h) => {
      const v = join(h, '.nvm', 'versions', 'node', 'v1')
      file(join(v, 'lib', 'node_modules', 'x', 'cli.js'), '#!/bin/sh\necho cli-ran\n', 0o755)
      file(join(v, 'include', 'node.h'))
      file(join(h, '.nvm', 'alias', 'default'))
      mkdirSync(join(v, 'bin'), { recursive: true })
      symlinkSync('../lib/node_modules/x/cli.js', join(v, 'bin', 'x'))
    },
  )
  const r = await o.run(`x; [ -e ${o.home}/.nvm/alias/default ] && echo SEEN-alias; [ -e ${o.home}/.nvm/versions/node/v1/include ] && echo SEEN-include`)
  assert.match(r.stdout, /cli-ran/, r.stderr)
  assert.doesNotMatch(r.stdout, /SEEN/)
})

test('a shebang interpreter under the home is bound by its real directory', { skip }, async () => {
  const o = operator(
    (h) => [join(h, '.tools', 'bin')],
    (h) => {
      file(join(h, '.tools', 'interp', 'run'), '#!/bin/sh\nshift\necho interp-ran\n', 0o755)
      file(join(h, '.tools', 'secret'))
      file(join(h, '.tools', 'bin', 'script'), `#!${join(h, '.tools', 'interp', 'run')}\n`, 0o755)
    },
  )
  const r = await o.run(`script; [ -e ${o.home}/.tools/secret ] && echo SEEN`)
  assert.match(r.stdout, /interp-ran/, r.stderr)
  assert.doesNotMatch(r.stdout, /SEEN/)
})

test("a wrapper script that execs a binary under the home runs: the binary's real directory and the lib beside it that the script names are bound, nothing else it names", {
  skip,
}, async () => {
  // As x11vnc unpacked without root (2026-12-02): ~/.local/bin/x11vnc sets LD_LIBRARY_PATH and execs ~/.local/opt/x11vnc/usr/bin/x11vnc.
  const o = operator(
    (h) => [join(h, '.local', 'bin')],
    (h) => {
      const usr = join(h, '.local', 'opt', 'tool', 'usr')
      file(join(usr, 'lib', 'x86_64-linux-gnu', 'libtool.so.1'), 'lib-seen')
      file(join(usr, 'bin', 'tool'), '#!/bin/sh\ncat "$LD_LIBRARY_PATH/libtool.so.1"; echo; echo tool-ran\n', 0o755)
      file(join(usr, 'share', 'doc', 'x'))
      file(join(h, '.config', 'tool', 'token'), 'secret')
      file(
        join(h, '.local', 'bin', 'tool'),
        `#!/bin/sh\n# reads ${join(h, '.config', 'tool', 'token')}\nLD_LIBRARY_PATH="${join(usr, 'lib', 'x86_64-linux-gnu')}\${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" exec "${join(usr, 'bin', 'tool')}" "$@"\n`,
        0o755,
      )
    },
  )
  const r = await o.run(`tool; [ -e ${o.home}/.config/tool/token ] && echo SEEN-token; [ -e ${o.home}/.local/opt/tool/usr/share ] && echo SEEN-share`)
  assert.match(r.stdout, /^lib-seen\ntool-ran$/m, r.stderr)
  assert.doesNotMatch(r.stdout, /SEEN/)
  const bound = o.plan().readOnlyRoots.filter((p) => p.startsWith(o.home))
  assert.deepEqual(bound.sort(), ['.local/bin', '.local/opt/tool/usr/bin', '.local/opt/tool/usr/lib'].map((p) => join(o.home, p)).sort())
})

test('a link at <attemptHome>/.gemini/antigravity-cli to an Account file is readable and writable in the layer, and the write reaches the Account file', {
  skip,
}, async () => {
  let account = ''
  const o = operator(
    () => [],
    (_h, attempt) => {
      const state = join(attempt, '..', '..')
      account = join(state, 'antigravity', 'a', 'antigravity-oauth-token')
      file(account, 'tok\n')
      mkdirSync(join(attempt, 'home', '.gemini', 'antigravity-cli'), { recursive: true })
      symlinkSync(account, join(attempt, 'home', '.gemini', 'antigravity-cli', 'antigravity-oauth-token'))
    },
  )
  const link = join(o.ws.home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token')
  const r = await o.run(`cat ${link} && echo refreshed > ${link} && cat ${link}`)
  assert.match(r.stdout, /^tok\nrefreshed$/m, r.stderr)
  assert.equal(readFileSync(account, 'utf8'), 'refreshed\n')
})

test('the plan for an operator-like PATH binds each entry and no parent the rule did not require', () => {
  const o = operator(
    (h) => ['.nvm/versions/node/v1/bin', '.local/bin', '.cargo/bin', 'go/bin', '.sdkman/candidates/java/current/bin'].map((p) => join(h, p)),
    (h) => {
      const v = join(h, '.nvm', 'versions', 'node', 'v1')
      file(join(v, 'bin', 'node'), '\x7fELF', 0o755)
      file(join(v, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'))
      symlinkSync('../lib/node_modules/npm/bin/npm-cli.js', join(v, 'bin', 'npm'))
      file(join(h, '.local', 'bin', 'a'), '#!/bin/sh\n', 0o755)
      file(join(h, '.cargo', 'bin', 'cargo'), '\x7fELF', 0o755)
      file(join(h, 'go', 'bin', 'gopls'), '\x7fELF', 0o755)
      file(join(h, '.sdkman', 'candidates', 'java', '17', 'bin', 'java'), '\x7fELF $ORIGIN/../lib', 0o755)
      file(join(h, '.sdkman', 'candidates', 'java', '17', 'lib', 'libjli.so'))
      symlinkSync(join(h, '.sdkman', 'candidates', 'java', '17'), join(h, '.sdkman', 'candidates', 'java', 'current'))
    },
  )
  const bound = o.plan().readOnlyRoots.filter((p) => p.startsWith(o.home))
  const expected = [
    '.nvm/versions/node/v1/bin',
    '.nvm/versions/node/v1/lib',
    '.local/bin',
    '.cargo/bin',
    'go/bin',
    '.sdkman/candidates/java/current/bin',
    '.sdkman/candidates/java/17/bin',
    '.sdkman/candidates/java/17/lib',
  ].map((p) => join(o.home, p))
  for (const p of expected) assert.ok(bound.includes(p), `${p} is bound`)
  for (const p of bound) assert.ok(expected.includes(p), `${p} is not required by the rule`)
})

test('a write under /tmp works in the Sandbox (its own tmpfs), and `pnpm install` runs there with the store inside the attempt', { skip }, async () => {
  const o = operator(() => [])
  const tmp = await o.run('echo x > /tmp/probe-file && cat /tmp/probe-file')
  assert.equal(tmp.stdout.trim(), 'x', tmp.stderr)
  if (spawnSync('pnpm', ['--version'], { stdio: 'ignore' }).status !== 0) return
  writeFileSync(join(o.ws.work, 'package.json'), '{"name":"p","version":"0.0.0","private":true}\n')
  const r = await o.run('pnpm install --offline', '/bin/sh', { npm_config_store_dir: join(o.ws.root, '.pnpm-store') })
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`)
})

test("an install's entry on PATH runs in the layer through the release the Host runs, not the one `current` names, and nothing else of the install is shown", {
  skip,
}, async () => {
  const saved = process.env.SYSTEM_INSTALL
  try {
    let install = ''
    const o = operator(
      (h) => [join(h, '.system', 'bin')],
      (h, _a, running) => {
        install = join(h, '.system')
        process.env.SYSTEM_INSTALL = install
        const release = join(install, 'releases', 'r1')
        file(join(release, 'packages', 'cli', 'package.json'), JSON.stringify({ bin: { system: './lib/bin.js' } }))
        file(join(release, 'packages', 'cli', 'lib', 'bin.js'), 'console.log("release-ran " + process.argv.slice(2).join(" "))\n')
        const other = join(install, 'releases', 'r0')
        file(join(other, 'packages', 'cli', 'package.json'), JSON.stringify({ bin: { system: './lib/bin.js' } }))
        file(join(other, 'packages', 'cli', 'lib', 'bin.js'), 'console.log("current-ran")\n')
        file(join(other, 'marker'), 'other')
        file(join(install, 'profile.yml'), 'secret')
        symlinkSync(other, join(install, 'current'))
        file(join(install, 'bin', 'system'), '#!/bin/sh\nexit 9\n', 0o755)
        running.module = join(release, 'packages', 'cli', 'lib', 'bin.js')
      },
    )
    const { env } = attemptSandbox(o.ws, { state: o.state, command: '/bin/sh', env: { PATH: o.PATH }, writesRepository: true }, o.host)
    const r = await o.run(
      `system a b; for p in profile.yml releases/r0/marker; do [ -e ${install}/$p ] && echo SEEN $p; done; echo x > ${install}/releases/r1/probe 2>/dev/null && echo WROTE; true`,
      '/bin/sh',
      env,
    )
    assert.doesNotMatch(r.stdout, /WROTE/, 'the release is read-only')
    assert.ok(!existsSync(join(install, 'releases', 'r1', 'probe')))
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /^release-ran a b$/m)
    assert.doesNotMatch(r.stdout, /current-ran/)
    assert.doesNotMatch(r.stdout, /SEEN/)
  } finally {
    if (saved === undefined) delete process.env.SYSTEM_INSTALL
    else process.env.SYSTEM_INSTALL = saved
  }
})

// ---- the path an Attempt takes: the agent's entry, a stand-in Runtime, the PATH the adapter built (sbxpre-2) ----

const systemScript = (body: string) =>
  [
    '#!/bin/sh',
    `out=$(${body} 2>&1)`,
    "out=$(echo \"$out\" | tr '\\n' ' ')",
    'printf \'{"type":"result","subtype":"success","is_error":false,"result":"%s","structured_output":{"status":"done","reason":"%s"},"usage":{"input_tokens":1,"output_tokens":1}}\\n\' "$out" "$out"',
  ].join('\n')

test("an Attempt through the agent's entry gets its own `system` from the install on the host's PATH", { skip }, async () => {
  const saved = { install: process.env.SYSTEM_INSTALL, path: process.env.PATH }
  const piped: string[] = []
  try {
    const s = await setup(
      (h) => {
        const install = join(h, '.system')
        process.env.SYSTEM_INSTALL = install
        const release = join(install, 'releases', 'r1')
        file(join(release, 'packages', 'cli', 'package.json'), JSON.stringify({ bin: { system: './lib/bin.js' } }))
        file(join(release, 'packages', 'cli', 'lib', 'bin.js'), 'console.log("release-ran " + process.argv.slice(2).join(" "))\n')
        symlinkSync(release, join(install, 'current'))
        file(join(install, 'bin', 'system'), '#!/bin/sh\nexit 9\n', 0o755)
        // The first `node` on PATH is not the Host's (a repository's pinned Node, here one that fails): the script runs the Host's own.
        file(join(h, 'pinned', 'bin', 'node'), '#!/bin/sh\nexit 7\n', 0o755)
        piped.push(join(h, 'pinned', 'bin'), join(install, 'bin'))
        process.env.PATH = `${piped.join(':')}:${saved.path ?? ''}`
        return { ...realHost(), home: () => h, release: (p) => hostRelease(p, join(release, 'packages', 'cli', 'lib', 'bin.js')) }
      },
      true,
      'claude-code',
      () => localSandbox(),
      { agentScript: systemScript('system checks preflight; echo "PATH=$PATH"') },
    )
    try {
      const result = await s.worker.run(s.request)
      assert.equal(result.status, 'succeeded', result.reason)
      assert.match(result.message ?? '', /release-ran checks preflight/)
      // The whole PATH baseEnv gave follows the script's directory.
      const path = /PATH=(\S+)/.exec(result.message ?? '')?.[1] ?? ''
      assert.ok(path.includes('/.system-bin:'), path)
      assert.ok(path.slice(path.indexOf('/.system-bin:') + '/.system-bin:'.length).startsWith(piped.join(':')), path)
    } finally {
      s.close()
    }
  } finally {
    if (saved.install === undefined) delete process.env.SYSTEM_INSTALL
    else process.env.SYSTEM_INSTALL = saved.install
    process.env.PATH = saved.path
  }
})

test("an Attempt reads the operator's data path of its repository read-only and gets its variable; another repository's Attempt gets neither", {
  skip,
}, async () => {
  const probe = systemScript('echo "V=$DATA_DIR;"; cat "$DATA_DIR/panel.txt"; (echo x > "$DATA_DIR/w.txt") 2>/dev/null && echo "WROTE" || echo "READONLY"')
  const run = async (entryFor: (repository: string) => string, data: string[]) => {
    const s = await setup(
      (h) => ({ ...realHost(), home: () => h }),
      true,
      'claude-code',
      () => localSandbox(),
      {
        agentScript: probe,
        attemptData: (repository, h) => {
          const dir = join(h, 'data')
          mkdirSync(dir, { recursive: true })
          writeFileSync(join(dir, 'panel.txt'), 'panel-contents')
          data.push(dir)
          return { [entryFor(repository)]: { DATA_DIR: dir, MISSING: join(h, 'nope') } }
        },
      },
    )
    try {
      const result = await s.worker.run(s.request)
      assert.equal(result.status, 'succeeded', result.reason)
      return { message: result.message ?? '', dir: data[0]! }
    } finally {
      s.close()
    }
  }
  const own = await run((r) => r, [])
  assert.match(own.message, new RegExp(`V=${own.dir};`))
  assert.match(own.message, /panel-contents/)
  assert.match(own.message, /READONLY/)
  assert.doesNotMatch(own.message, /WROTE/)
  assert.equal(existsSync(join(own.dir, 'w.txt')), false)
  const other = await run(() => join(root, 'another-repository'), [])
  assert.doesNotMatch(other.message, /V=\/|panel-contents/)
})

test("an Attempt cannot see another user's home next to the passwd home, except the data and the toolchain bound from it (Item sbxhome-1)", {
  skip,
}, async () => {
  // Outside `/tmp` (the Sandbox's own tmpfs already hides that), beside this test.
  const homes = mkdtempSync(join(here, 'homes-'))
  const saved = process.env.PATH
  try {
    const op = join(homes, 'op'),
      other = join(homes, 'other')
    mkdirSync(op, { recursive: true })
    mkdirSync(join(other, 'data'), { recursive: true })
    mkdirSync(join(other, 'bin'), { recursive: true })
    writeFileSync(join(other, 'private.txt'), 'casework')
    writeFileSync(join(other, 'data', 'panel.txt'), 'panel-contents')
    writeFileSync(join(other, 'bin', 'othertool'), '#!/bin/sh\necho tool-ran\n')
    execFileSync('chmod', ['+x', join(other, 'bin', 'othertool')])
    process.env.PATH = `${join(other, 'bin')}:${saved ?? ''}`
    const s = await setup(
      () => ({ ...realHost(), home: () => op }),
      true,
      'claude-code',
      () => localSandbox(),
      {
        agentScript: systemScript(
          `ls ${other} | grep -q private && echo "LISTED" || echo "HIDDEN"; cat ${join(other, 'private.txt')} 2>/dev/null; cat ${join(other, 'data', 'panel.txt')}; (echo x > ${join(other, 'data', 'w.txt')}) 2>/dev/null && echo WROTE || echo READONLY; othertool`,
        ),
        attemptData: (repository) => ({ [repository]: { DATA_DIR: join(other, 'data') } }),
      },
    )
    try {
      const result = await s.worker.run(s.request)
      assert.equal(result.status, 'succeeded', result.reason)
      const message = result.message ?? ''
      assert.match(message, /HIDDEN/)
      assert.doesNotMatch(message, /LISTED|casework/)
      assert.match(message, /panel-contents/)
      assert.match(message, /READONLY/)
      assert.match(message, /tool-ran/)
      assert.equal(existsSync(join(other, 'data', 'w.txt')), false)
    } finally {
      s.close()
    }
  } finally {
    process.env.PATH = saved
    rmSync(homes, { recursive: true, force: true })
  }
})

test("with no install on PATH the Runtime's PATH is the one baseEnv gave", { skip }, async () => {
  const saved = { install: process.env.SYSTEM_INSTALL, path: process.env.PATH }
  try {
    process.env.SYSTEM_INSTALL = join(root, 'no-install')
    const s = await setup(
      (h) => ({ ...realHost(), home: () => h }),
      true,
      'claude-code',
      () => localSandbox(),
      { agentScript: systemScript('echo "PATH=$PATH"') },
    )
    try {
      const result = await s.worker.run(s.request)
      assert.equal(result.status, 'succeeded', result.reason)
      assert.doesNotMatch(result.message ?? '', /\.system-bin/)
      assert.match(result.message ?? '', new RegExp(`PATH=([^:]*:)*${(saved.path ?? '').split(':')[0]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
    } finally {
      s.close()
    }
  } finally {
    if (saved.install === undefined) delete process.env.SYSTEM_INSTALL
    else process.env.SYSTEM_INSTALL = saved.install
    process.env.PATH = saved.path
  }
})
