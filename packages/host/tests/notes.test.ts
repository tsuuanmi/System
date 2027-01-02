/** `notes.show`, `notes.add` and `notes.change` of a real Host in a temporary home, over MCP, the command line and the socket, with the git of the machine behind a stand-in that a test can turn. */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ApiError, type Input, type Result } from '@system/api'
import { call, request, socketPath } from '@system/api/socket'
import { connect } from '../../mcp/tests/support/client.ts'
import { serveHost, temporaryHome } from './support/process.ts'

const CLI = resolve(import.meta.dirname, '..', '..', 'cli', 'bin', 'system.ts')
const GIT = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
const LINE = /^- \d{4}-\d\d-\d\d \d\d:\d\d UTC \[(n-[0-9a-f]{8})\] /

/** Runs the code in the file at `act` once, at the last moment before the Host writes into a note or renames a file over one. */
const overlapping = (act: string) => `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const { open, rename } = fs.promises
const isNote = (path) => /\\/(?:handoff|coordinator)\\.md$/.test(path)
function overlap(note) {
  if (!fs.existsSync(${JSON.stringify(act)})) return
  const code = fs.readFileSync(${JSON.stringify(act)}, 'utf8')
  fs.rmSync(${JSON.stringify(act)})
  new Function('fs', 'note', code)(fs, note)
}
fs.promises.rename = async (from, to) => {
  if (isNote(to)) overlap(to)
  return rename(from, to)
}
fs.promises.open = async (path, ...rest) => {
  const file = await open(path, ...rest)
  if (isNote(path))
    for (const name of ['write', 'writev', 'writeFile', 'appendFile']) {
      const own = file[name].bind(file)
      file[name] = (...args) => (overlap(path), own(...args))
    }
  return file
}
syncBuiltinESMExports()`

/** A Host of a home with these files. Its git runs the script `turned` first, once one is written, with the arguments of the call. */
async function site(t: TestContext, files: Record<string, string | Buffer> = {}) {
  const dir = realpathSync(temporaryHome('system-notes-'))
  const home = join(dir, 'home')
  const bin = join(dir, 'bin')
  const turned = join(dir, 'turned')
  mkdirSync(bin)
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nif [ -f '${turned}' ]; then . '${turned}'; fi\nexec '${GIT}' "$@"\n`, { mode: 0o755 })
  mkdirSync(home, { mode: 0o700 })
  const write = (path: string, text: string | Buffer) => {
    mkdirSync(dirname(join(home, path)), { recursive: true })
    writeFileSync(join(home, path), text)
  }
  for (const [path, text] of Object.entries(files)) write(path, text)
  const { DSH_HOME: _dsh, ...rest } = process.env
  const env = { ...rest, SYSTEM_HOME: home, PATH: `${bin}:${process.env.PATH}` }
  const act = join(dir, 'act')
  const { output } = await serveHost(env, ({ child }) => t.after(() => void child.kill('SIGKILL')), {
    node: ['--import', `data:text/javascript,${encodeURIComponent(overlapping(act))}`],
  })
  const add = (params: Partial<Input<'notes.add'>>) =>
    call(socketPath(home), 'notes.add', { project: 'garden', by: 'operator', from: 'Codex', text: 'T', ...params } as Input<'notes.add'>)
  const git = (...args: string[]) =>
    execFileSync(GIT, ['-C', home, '-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' })
  return {
    dir,
    home,
    output,
    write,
    read: (path: string) => readFileSync(join(home, path), 'utf8'),
    add,
    change: (params: Partial<Input<'notes.change'>>) =>
      call(socketPath(home), 'notes.change', { project: 'garden', note: 'coordinator', old: 'T', new: '', ...params }),
    show: (params: Input<'notes.show'>) => call(socketPath(home), 'notes.show', params),
    turn: (script: string) => writeFileSync(turned, script),
    /** Has another program do this, with `fs` and the path `note`, at the last moment before the next write of a note. */
    overlap: (code: string) => writeFileSync(act, code),
    overlapped: () => !existsSync(act),
    git,
    /** The home as a repository that holds what stands under `projects/`. */
    track() {
      git('init', '--quiet')
      git('add', 'projects')
      git('commit', '--quiet', '-m', 'begin')
    },
    system: (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { env, encoding: 'utf8', timeout: 60_000 }),
  }
}
const refusal = async (asked: Promise<unknown>) => {
  const error = await asked.then(
    () => assert.fail('it was not refused'),
    (error: unknown) => error,
  )
  assert.ok(error instanceof ApiError, String(error))
  return `${error.code}: ${error.message}`
}
const COORDINATOR = 'projects/garden/coordinator.md'
const HANDOFF = 'projects/garden/handoff.md'

test('notes.show gives the notes of one project over MCP and the command line: one, all, one that is missing and a long one in parts without a lost or doubled character', {
  timeout: 300_000,
}, async (t) => {
  // Characters of one to four bytes, so that a part of any length would end within one somewhere.
  const long = `# Long\n${'aé€🌱'.repeat(12_000)}\n`
  const { home, system, show, write } = await site(t, {
    [HANDOFF]: '# Handoff: garden\n',
    [COORDINATOR]: long,
    'projects/other/handoff.md': 'of another project\n',
    'outside/handoff.md': 'outside\n',
  })
  const mcp = await connect(t, home)
  const over = {
    mcp: async (args: object) => (await mcp.call('notes_show', args)).structuredContent as Result<'notes.show'>,
    cli: async (args: object) => {
      const { status, stdout, stderr } = system('notes', 'show', ...Object.entries(args).flatMap(([name, value]) => [`--${name}`, String(value)]))
      assert.equal(status, 0, stderr)
      return JSON.parse(stdout) as Result<'notes.show'>
    },
  }
  for (const [route, ask] of Object.entries(over)) {
    const one = await ask({ project: 'garden', note: 'handoff' })
    const changedAt = statSync(join(home, HANDOFF)).mtime.toISOString()
    const handoff = { note: 'handoff', bytes: 18, changedAt, offset: 0, text: '# Handoff: garden\n' }
    assert.deepEqual(one, { project: 'garden', notes: [handoff], missing: [], unread: [] }, route)
    assert.deepEqual(await ask({ project: 'garden', note: 'memory' }), { project: 'garden', notes: [], missing: ['memory'], unread: [] }, route)

    const all = await ask({ project: 'garden' })
    assert.deepEqual([all.notes.map(({ note }) => note), all.missing], [['handoff', 'coordinator'], ['memory']], route)
    assert.doesNotMatch(JSON.stringify(all), /another project/)
    let [part] = all.notes.slice(1)
    let text = part!.text
    let parts = 1
    for (; part!.next !== undefined; parts++) {
      assert.equal(part!.bytes, Buffer.byteLength(long))
      ;[part] = (await ask({ project: 'garden', note: 'coordinator', offset: part!.next })).notes
      text += part!.text
    }
    assert.ok(parts > 1, route)
    assert.ok(text === long, `${route}: the parts are the note`)
  }
  // Each start: one of the four falls so that the end of a part is within a character.
  for (const before of ['', 'x', 'xx', 'xxx', 'xxxx']) {
    write(COORDINATOR, before + '🌱'.repeat(20_000))
    const [first] = (await show({ project: 'garden', note: 'coordinator' })).notes
    const [second] = (await show({ project: 'garden', note: 'coordinator', offset: first!.next! })).notes
    assert.ok(first!.text + second!.text === before + '🌱'.repeat(20_000), `after ${before.length}`)
  }
  assert.match(await refusal(show({ project: 'garden', note: 'coordinator', offset: 5 })), /^refused: offset: .*next/)
  assert.match(await refusal(show({ project: 'garden', offset: 5 })), /^invalid_params: .*give note too/)
  assert.match(await refusal(show({ project: 'nowhere' })), /^not_found: project: there is no Project nowhere; those there are: garden, other/)
  for (const project of ['../outside', '..', 'garden/../other', '.git', ''])
    for (const ask of [() => show({ project }), () => call(socketPath(home), 'notes.add', { project, by: 'operator', from: 'Codex', text: 'T' })])
      assert.match(await refusal(ask()), /^invalid_params: /, project)
  // The largest answer there is: three notes of what takes most room as JSON.
  for (const note of ['handoff', 'coordinator', 'memory']) write(`projects/garden/${note}.md`, '\u0001'.repeat(70_000))
  assert.equal((await show({ project: 'garden' })).notes.length, 3)
})

test('notes.add puts one line at the end of the section and leaves every other byte, makes the section and the file, and takes no line break, heading or comment from a text', {
  timeout: 300_000,
}, async (t) => {
  const head = '\uFEFF# Garden \u00e9\r\nText  \n\n## Remembered\n\n- by hand\n'
  const tail = '\n## After\n\n```\n## Remembered\n```\nno end of line'
  const { read, write, add, home, system } = await site(t, {
    [COORDINATOR]: head + tail,
    [HANDOFF]: '# Handoff: garden\n\n## Asked of the operator\n- 2026-01-01 08:00 UTC: May it go? Recommend: yes.',
    'cordis.patch.yml': JSON.stringify([
      { id: 'work', config: { workspaces: [{ name: 'shed', path: temporaryHome('system-shed-'), check: { name: 'tests', run: 'true' } }] } },
    ]),
  })
  const mode = 0o640
  // What a Host that was ended in the middle of an add left.
  write('projects/garden/.coordinator.md.new', 'half of it')
  chmodSync(join(home, COORDINATOR), mode)
  const before = Date.now()
  const first = await add({ text: 'Water at dawn.', why: 'Less is lost.' })
  assert.deepEqual([first.note, first.duplicate, first.committed, first.replaced], ['coordinator', false, false, undefined])
  assert.match(first.reason!, /not .*git/)
  const [, stamp] = /^- (.{16}) UTC /.exec(first.line)!
  const at = Date.parse(`${stamp!.replace(' ', 'T')}Z`)
  assert.ok(at > before - 60_000 && at <= Date.now(), stamp)
  assert.equal(first.line, `- ${stamp} UTC [${first.id}] operator, from Codex: Water at dawn. Why: Less is lost.`)
  const second = await add({ by: 'session', from: 'Claude Code', text: 'The soil is dry.' })
  assert.equal(second.line.replace(LINE, ''), "a session's own conclusion, from Claude Code: The soil is dry.")
  assert.equal(read(COORDINATOR), `${head}${first.line}\n${second.line}\n${tail}`)
  assert.equal(statSync(join(home, COORDINATOR)).mode & 0o777, mode)

  // Into the other note, without the section; the last line has no end.
  const third = await add({ note: 'handoff', text: 'Is the hose mended? Recommend: yes.' })
  const fourth = await add({ note: 'handoff', by: 'session', text: 'The hose waits.' })
  assert.equal(
    read(HANDOFF),
    `# Handoff: garden\n\n## Asked of the operator\n- 2026-01-01 08:00 UTC: May it go? Recommend: yes.\n\n## Remembered\n\n${third.line}\n${fourth.line}\n`,
  )
  // No text of a note is a question to the operator.
  assert.deepEqual((await call(socketPath(home), 'status', {})).operator.asked, { items: [], omitted: 0 })

  // The section in the middle with nothing in it, ends of line of two characters, an end of the file at the heading, an empty file.
  for (const [was, made] of [
    // A `#` in a code block is no heading, however the block begins and ends, and one of the third level ends no section.
    ...['  ```sh\n# a\n  ```', '```\n# a\n```  ', '```\n# a\n`````', '```\n``` b\n# a\n```', '- ```\n# a\n```', '``` `a`', '### A'].map(
      (text) => [`## Remembered\n${text}\n`, (line: string) => `## Remembered\n${text}\n\n${line}\n`] as const,
    ),
    ['## Remembered\n\n## Next\n', (line: string) => `## Remembered\n\n${line}\n\n## Next\n`],
    ['## Remembered', (line: string) => `## Remembered\n\n${line}\n`],
    ['# A\r\n', (line: string) => `# A\r\n\r\n## Remembered\r\n\r\n${line}\r\n`],
    ['A\r\n## Remembered', (line: string) => `A\r\n## Remembered\r\n\r\n${line}\r\n`],
    ['# A\n\n', (line: string) => `# A\n\n## Remembered\n\n${line}\n`],
    ['## Remembered\n\nProse.\n\n\n# B\n', (line: string) => `## Remembered\n\nProse.\n\n${line}\n\n# B\n`],
    ['', (line: string) => `## Remembered\n\n${line}\n`],
    // Some editors begin a file with a byte order mark.
    ['\uFEFF## Remembered\n\n- by hand\n', (line: string) => `\uFEFF## Remembered\n\n- by hand\n${line}\n`],
    // What a closed code block shows opens no comment, and what a comment holds closes with it.
    ['## Remembered\n\n```\n<!-- begun\n```\n', (line: string) => `## Remembered\n\n\`\`\`\n<!-- begun\n\`\`\`\n\n${line}\n`],
    ['<!-- a\n```\n-->\n```\n## Remembered\n', (line: string) => `<!-- a\n\`\`\`\n-->\n\`\`\`\n## Remembered\n\n${line}\n`],
    ['\uFEFF', (line: string) => `\uFEFF## Remembered\n\n${line}\n`],
    ['<!-- a\n```\n-->\n```\n~~~\n<!-- b\n~~~\n## Remembered\n', (line: string) => `<!-- a\n\`\`\`\n-->\n\`\`\`\n~~~\n<!-- b\n~~~\n## Remembered\n\n${line}\n`],
    // A heading in a comment is none, and one fence in a closed comment begins no code block, also before a whole one.
    ['<!--\n## Remembered\n-->\n# B\n', (line: string) => `<!--\n## Remembered\n-->\n# B\n\n## Remembered\n\n${line}\n`],
    ['<!--\n## Remembered\n-->\n## Remembered\n\n# B\n', (line: string) => `<!--\n## Remembered\n-->\n## Remembered\n\n${line}\n\n# B\n`],
    ['<!--\n```\n-->\n## Remembered\n', (line: string) => `<!--\n\`\`\`\n-->\n## Remembered\n\n${line}\n`],
    ['<!--\n```\n-->\n## Remembered\n\n~~~\na\n~~~\n', (line: string) => `<!--\n\`\`\`\n-->\n## Remembered\n\n~~~\na\n~~~\n\n${line}\n`],
  ] as const) {
    write(COORDINATOR, was)
    assert.equal(read(COORDINATOR), was)
    const { line } = await add({})
    assert.equal(read(COORDINATOR), made(line), JSON.stringify(was))
  }
  // Without the file.
  rmSync(join(home, COORDINATOR))
  const alone = await add({ text: 'Alone.' })
  assert.equal(read(COORDINATOR), `## Remembered\n\n${alone.line}\n`)
  assert.equal(statSync(join(home, COORDINATOR)).mode & 0o777, 0o600)
  // Without the directory of an approved Project, which only an add that is kept makes.
  const shed = join(home, 'projects', 'shed')
  assert.match(await refusal(add({ project: 'shed', note: 'handoff' })), /^refused: .*handoff\.md is not there/)
  assert.equal(existsSync(shed), false)
  const oiled = await add({ project: 'shed', text: 'Oil the lock.' })
  assert.equal(read('projects/shed/coordinator.md'), `## Remembered\n\n${oiled.line}\n`)
  assert.equal(statSync(shed).mode & 0o777, 0o700)

  // One line, whatever the text holds.
  const odd = await add({ text: 'a\n# b\r\n- c\u2028d\u0085e\u0000f <!-- g\n--> <h1>h</h1> \\<!-- [n-12345678] ``` 1 < 2', why: '\n## x', from: 'A\nB' })
  assert.equal(odd.line.replace(LINE, ''), 'operator, from A B: a # b - c d e f &lt;!-- g --> &lt;h1>h&lt;/h1> \\&lt;!-- n-12345678 ``` 1 < 2 Why: ## x')
  assert.equal(read(COORDINATOR), `## Remembered\n\n${alone.line}\n${odd.line}\n`)

  // Zero-width characters and those that turn the direction do not show either; an Arabic sign of the same class does, and what follows an emoji stays.
  const hidden = await add({ text: 'a\u200Bb\u200D\u2060c\u202Ed\u2066e\u00ADf\u0601g \u2764\uFE0F', why: '\u200Eh\u2069', from: 'A\u200FB' })
  assert.equal(hidden.line.replace(LINE, ''), 'operator, from A B: a b c d e f\u0601g \u2764\uFE0F Why: h')
  for (const text of ['\u200B', '\u200B\u200C\u200D\u2060', '\u202E \u2066'])
    assert.match(await refusal(add({ text })), /^refused: text: .*empty/, JSON.stringify(text))

  // Over the command line, and what is refused.
  const { status, stdout } = system('notes', 'add', '--project', 'garden', '--text', 'By hand.', '--by', 'operator', '--from', 'a terminal')
  assert.equal(status, 0)
  assert.ok(read(COORDINATOR).endsWith(`${JSON.parse(stdout).line}\n`))
  const kept = read(COORDINATOR)
  assert.match(await refusal(add({ note: 'memory' as 'handoff' })), /^invalid_params: .*every Worker.*a person edits/s)
  assert.match(await refusal(add({ text: '\u0000' })), /^refused: text: .*empty/)
  assert.match(await refusal(add({ from: 'A: b' })), /^invalid_params: .*colon/s)
  rmSync(join(home, HANDOFF))
  assert.match(await refusal(add({ note: 'handoff' })), /^refused: .*handoff\.md.*docs\/operations\/begin-project-notes\.md/)
  write('projects/garden/HANDOFF.md', '# Old name\n')
  assert.match(await refusal(add({ note: 'handoff' })), /^refused: .*HANDOFF\.md is there.*rename it/)
  rmSync(join(home, 'projects/garden/HANDOFF.md'))
  // In a code block or a comment that is not closed a line would be no entry. A shorter fence closes none.
  for (const [open, what] of [
    ['## Asked of the operator\n```\n', 'code block'],
    ['## Remembered\n~~~\ncode\n', 'code block'],
    ['## Remembered\n~~~~\ncode\n~~~\n', 'code block'],
    ['# A\n<!-- begun\n', 'comment'],
    ['```\n-->\n```\n- <!-- begun\n```\ncode\n```\n', 'comment'],
  ] as const) {
    write(HANDOFF, open)
    assert.match(await refusal(add({ note: 'handoff' })), new RegExp(`^refused: .*${what}.*not closed`))
    assert.equal(read(HANDOFF), open)
  }
  assert.equal(read(COORDINATOR), kept)
  assert.deepEqual(readdirSync(join(home, 'projects', 'garden')).sort(), ['coordinator.md', 'handoff.md'], 'nothing else is left')
})

test('many adds at the same time and an edit of another program are all kept, and the same words by the same speaker sent again add nothing', {
  timeout: 300_000,
}, async (t) => {
  const { read, add, track, turn, home } = await site(t, { [COORDINATOR]: '# Garden\n' })
  const texts = Array.from({ length: 40 }, (_, n) => `Thing ${n}.`)
  const added = await Promise.all(texts.map((text) => add({ text })))
  // Each line whole and once, in any order: adds asked for at once can arrive in another one.
  const head = '# Garden\n\n## Remembered\n\n'
  const together = read(COORDINATOR)
  assert.equal(together.slice(0, head.length), head)
  assert.deepEqual(
    together
      .slice(head.length)
      .split(/(?<=\n)/)
      .sort(),
    added.map(({ line }) => `${line}\n`).sort(),
  )
  assert.deepEqual(added.map(({ line }) => line.split(': ')[1]).sort(), [...texts].sort())
  assert.equal(new Set(added.map(({ id }) => id)).size, 40)

  const before = read(COORDINATOR)
  const again = await add({ text: ' Thing 7.\n', why: 'A reason now.' })
  assert.deepEqual([again.duplicate, again.id, again.line], [true, added[7]!.id, added[7]!.line])
  assert.equal(read(COORDINATOR), before)
  // Another speaker, client or note, or the start of another text, is another thing.
  for (const other of [{ by: 'session' as const }, { from: 'Claude Code' }, { text: 'Thing' }])
    assert.equal((await add({ text: 'Thing 7.', ...other })).duplicate, false)
  // Words of a text that are those of the Host's own form tell nothing apart: each is kept, and each sent again is found.
  const alike = [
    { text: 'Dig. Why: It is dry.' },
    { text: 'Dig.' },
    { text: 'Rake. Why: It is dry.' },
    { text: 'Rake.', why: 'It is dry.' },
    { text: 'Rake. Why: Why: It is dry.' },
    { text: 'Hoe. Replaces [the old]' },
    { text: 'Hoe.', why: 'So. Why: So.' },
    { text: 'Why: T', from: 'A' },
    { text: 'T', from: 'A' },
    { text: 'T', from: 'A Why' },
  ]
  const kept: Result<'notes.add'>[] = []
  for (const one of alike) kept.push(await add(one))
  assert.deepEqual(
    kept.map(({ duplicate }) => duplicate),
    alike.map(() => false),
  )
  const whole = read(COORDINATOR)
  for (const [n, one] of alike.entries()) assert.equal((await add(one)).id, kept[n]!.id, JSON.stringify(one))
  assert.equal(read(COORDINATOR), whole)

  // A replacement asks git between the reading and the renaming, and there another program edits the file: once, then each time.
  track()
  const edits = join(home, 'edits')
  const edit = (when: string) =>
    `case "$*" in *cat-file*) if ${when}; then echo x >> '${edits}'; echo "By hand $(($(wc -l < '${edits}')))." >> '${join(home, COORDINATOR)}'; fi;; esac`
  turn(edit(`[ ! -f '${edits}' ]`))
  const next = await add({ text: 'Thing 0, mended.', replaces: added[0]!.id })
  turn('')
  const after = read(COORDINATOR)
  assert.match(after, /^By hand 1\.$/m)
  assert.ok(after.includes(`${next.line}\n`))
  assert.deepEqual([after.includes(added[0]!.line), next.replaced?.removed], [false, true])
  turn(edit('[ "$(wc -l < ' + `'${edits}'` + ')" -lt 50 ]'))
  assert.match(await refusal(add({ text: 'Thing 1, mended.', replaces: added[1]!.id })), /^refused: .*coordinator\.md.*changed.*again/)
  assert.ok(!read(COORDINATOR).includes('Thing 1, mended.'))
  assert.ok(read(COORDINATOR).includes(added[1]!.line))
})

test('what another program writes at the last moment before an add at the end of a note stays, by an append or a rename of its own file over it, and the line is there once as a line of its own', {
  timeout: 300_000,
}, async (t) => {
  const { dir, home, read, write, add, overlap, overlapped } = await site(t, { [COORDINATOR]: '' })
  const append = (text: string) => `fs.appendFileSync(note, ${JSON.stringify(text)})`
  const replace = (text: string) => `fs.writeFileSync(note + '.editor', ${JSON.stringify(text)}); fs.renameSync(note + '.editor', note)`
  const begun = '## Remembered\n\n- by hand\n'
  for (const [was, other, made] of [
    [begun, append('- theirs\n'), (line: string) => `${begun}- theirs\n${line}\n`],
    [begun, replace(`${begun}- theirs\n`), (line: string) => `${begun}- theirs\n${line}\n`],
    // An end without a line end, also where the section is made and with ends of two characters.
    [begun, append('- theirs'), (line: string) => `${begun}- theirs\n${line}\n`],
    ['# A\n\n', append('theirs'), (line: string) => `# A\n\ntheirs\n## Remembered\n\n${line}\n`],
    ['## Remembered\r\n\r\n- by hand\r\n', append('- theirs'), (line: string) => `## Remembered\r\n\r\n- by hand\r\n- theirs\r\n${line}\r\n`],
    ['## Remembered\n\n- by hand', append('- theirs\n'), (line: string) => `## Remembered\n\n- by hand- theirs\n\n${line}\n`],
  ] as const) {
    write(COORDINATOR, was)
    overlap(other)
    const { line, duplicate } = await add({})
    assert.ok(overlapped(), 'the other program wrote')
    assert.deepEqual([read(COORDINATOR), duplicate], [made(line), false], JSON.stringify([was, other]))
  }

  // The same file, and so what a program holds open, stays; one that has a second name, or may not be written, is replaced.
  const path = join(home, COORDINATOR)
  write(COORDINATOR, begun)
  const file = statSync(path).ino
  // What a Host that was ended in the middle of a whole write left.
  write('projects/garden/.coordinator.md.new', 'half of it')
  const { line } = await add({})
  assert.deepEqual([statSync(path).ino, read(COORDINATOR)], [file, `${begun}${line}\n`])
  assert.deepEqual(readdirSync(dirname(path)), ['coordinator.md'])
  linkSync(path, join(dir, 'copy'))
  const second = await add({ text: 'Second.' })
  assert.deepEqual([read(COORDINATOR), readFileSync(join(dir, 'copy'), 'utf8')], [`${begun}${line}\n${second.line}\n`, `${begun}${line}\n`])
  chmodSync(path, 0o440)
  const third = await add({ text: 'Third.' })
  assert.deepEqual([read(COORDINATOR), statSync(path).mode & 0o777], [`${begun}${line}\n${second.line}\n${third.line}\n`, 0o440])
  chmodSync(path, 0o600)

  // A disk that is full in the middle of the line: the answer does not say that nothing was written.
  const full = `throw Object.assign(new Error('full'), { code: 'ENOSPC' })`
  overlap(full)
  assert.match(await refusal(add({ text: 'Fourth.' })), /^refused: .*coordinator\.md.*ENOSPC.*a part of the line/)
  // Nor where the line stands there and what comes after fails: it cannot be parted from another text, or the file not be read.
  const act = join(dir, 'act')
  for (const after of [
    `${append('- theirs')}; fs.writeFileSync(${JSON.stringify(act)}, ${JSON.stringify(full)})`,
    `fs.appendFileSync(note, Buffer.from([0xff, 0x0a]))`,
  ]) {
    write(COORDINATOR, begun)
    overlap(after)
    const said = await refusal(add({ text: 'Fifth.' }))
    assert.ok(overlapped() && read(COORDINATOR).includes('Fifth.'), after)
    assert.match(said, /^refused: .*coordinator\.md.*the line, or a part of the line, may stand there/)
    assert.doesNotMatch(said, /nothing was/)
  }
})

test('an entry that git holds leaves the file for the one that replaces it, one that git does not hold stays and says so, and each names the other', {
  timeout: 300_000,
}, async (t) => {
  const { home, read, add, track, write } = await site(t, { [COORDINATOR]: '# Garden\n', [HANDOFF]: '# Handoff\n' })
  const words = 'Water the beds at dawn and never in the full sun of the day, also in spring.'
  const old = await add({ text: words, why: 'Less is lost.' })
  const next = await add({ text: 'Water at dusk.', replaces: old.id })
  assert.deepEqual(next.replaced, { id: old.id, line: old.line, removed: false })
  const [stamp] = /\d{4}-\d\d-\d\d \d\d:\d\d UTC/.exec(old.line)!
  assert.equal(
    next.line.replace(LINE, ''),
    `operator, from Codex: Water at dusk. Replaces [${old.id}] of ${stamp}: "Water the beds at dawn and never in the full sun of the day,…"`,
  )
  const [, said] = LINE.exec(next.line)!
  const marked = `${old.line} Replaced by [${said}] on ${/\d{4}-\d\d-\d\d \d\d:\d\d UTC/.exec(next.line)![0]}.`
  assert.equal(read(COORDINATOR), `# Garden\n\n## Remembered\n\n${marked}\n${next.line}\n`)

  // Sent again it is there; a replaced one is replaced once, and what it said may be said anew.
  assert.deepEqual([(await add({ text: 'Water at dusk.', replaces: old.id })).id, read(COORDINATOR).includes(marked)], [next.id, true])
  assert.match(await refusal(add({ text: 'Another.', replaces: old.id })), new RegExp(`^refused: replaces: .*${next.id}`))
  const anew = await add({ text: words, replaces: next.id })
  assert.deepEqual([anew.duplicate, anew.replaced?.removed], [false, false])

  track()
  const held = await add({ text: 'Never.', replaces: anew.id })
  assert.deepEqual(held.replaced, { id: anew.id, line: anew.line, removed: true })
  assert.ok(held.line.includes(`Replaces [${anew.id}] of `))
  const lines = read(COORDINATOR).split('\n')
  assert.deepEqual([lines.length, lines.includes(anew.line), lines.at(-2), lines.at(-1)], [8, false, held.line, ''])
  // The answer was lost: the old one is gone from the file, and still the request finds what it did.
  assert.deepEqual([(await add({ text: 'Never.', replaces: anew.id })).duplicate, read(COORDINATOR)], [true, lines.join('\n')])
  // The same words with another reason are a new entry only where they replace the old one, and no blank line gathers.
  const reason = await add({ text: 'Never.', why: 'It rains.', replaces: held.id })
  assert.deepEqual([reason.duplicate, reason.replaced?.removed], [false, true])
  assert.equal(read(COORDINATOR), lines.join('\n').replace(held.line, reason.line))
  assert.deepEqual([(await add({ text: 'Never.', why: 'It rains.', replaces: held.id })).id, read(COORDINATOR).includes(held.line)], [reason.id, false])

  const before = read(COORDINATOR)
  const twin = await add({ text: 'Twin.' })
  for (const [asked, why] of [
    [{ replaces: 'n-00000000' }, /^refused: replaces: .*n-00000000.*coordinator\.md/],
    [{ replaces: twin.id, note: 'handoff' }, /^refused: replaces: .*handoff\.md/],
    [{ replaces: 'the first' }, /^invalid_params: /],
    // Nothing is added, so the replacement cannot be told either.
    [{ replaces: reason.id, text: 'Twin.' }, new RegExp(`^refused: replaces: .*${twin.id}`)],
  ] as const)
    assert.match(await refusal(add(asked)), why)
  assert.equal(read(HANDOFF), '# Handoff\n')
  assert.equal(read(COORDINATOR), `${before}${twin.line}\n`)
  for (const [edited, why] of [
    [`${before}${twin.line}\n  and more by hand\n`, /more than one line/],
    [`${before}${twin.line}\n${twin.line}\n`, /more than once/],
  ] as const) {
    write(COORDINATOR, edited)
    assert.match(await refusal(add({ replaces: twin.id })), why)
    assert.equal(read(COORDINATOR), edited)
  }
  // An entry that somebody put into a comment or a code block is none: it is said anew, and stays as it is.
  for (const [open, close] of [
    ['<!--\n', '\n-->\n'],
    ['<!-- gone:\n', ' -->\n'],
    ['```\n', '\n```\n'],
    ['~~~ text\n', '\n~~~\n'],
  ]) {
    const retired = `## Remembered\n\n${open}${twin.line}${close}`
    write(COORDINATOR, retired)
    assert.match(await refusal(add({ text: 'Other.', replaces: twin.id })), /^refused: replaces: there is no entry/, open)
    assert.equal(read(COORDINATOR), retired)
    const said = await add({ text: 'Twin.' })
    assert.deepEqual(
      [said.duplicate, said.id === twin.id, read(COORDINATOR)],
      [false, false, `${retired}${close === ' -->\n' ? '' : '\n'}${said.line}\n`],
      open,
    )
    assert.equal((await add({ text: 'Twin.' })).id, said.id, 'one after it is an entry')
  }
  // One fence in a closed comment hides no entry after it, also where a whole code block follows.
  for (const after of ['', '```\ncode\n```\n']) {
    const shown = `<!--\n\`\`\`\n-->\n## Remembered\n\n${twin.line}\n${after}`
    write(COORDINATOR, shown)
    assert.deepEqual([(await add({ text: 'Twin.' })).id, read(COORDINATOR)], [twin.id, shown], JSON.stringify(after))
  }
  // Neither a text nor a reason nor a client can say what only the Host says, however many brackets it has.
  const mark = (id: string) => `Replaced by ${id} on 2026-01-01 00:00 UTC.`
  for (const id of ['[n-00000000]', '[[n-00000000]]', '[[[n-00000000]]]', '[[n-00000000][n-00000000]]', '[n-[n-00000000]00000000]'])
    for (const one of [
      { text: `A ${mark(id)}` },
      { text: 'A', why: mark(id) },
      { text: `A Replaces ${id} of 2026-01-01 00:00 UTC: "B"` },
      { text: 'A', from: `B Replaces ${id} of C` },
    ]) {
      write(COORDINATOR, '')
      const fake = await add(one)
      assert.deepEqual(fake.line.match(/\[n-[0-9a-f]{8}\]/g), [`[${fake.id}]`], fake.line)
      assert.deepEqual([(await add(one)).id, (await add({ text: 'True.', replaces: fake.id })).replaced?.id], [fake.id, fake.id])
    }
  // The first words are those of the text, without its reason and what it replaced itself.
  write(COORDINATOR, '')
  const short = await add({ text: 'Short.', why: 'It is.' })
  const shorter = await add({ text: 'Shorter.', why: 'So.', replaces: short.id })
  const shortest = await add({ text: 'Shortest.', replaces: shorter.id })
  assert.deepEqual(
    [shorter, shortest].map(({ line }) => /UTC: (".*)$/.exec(line)![1]),
    ['"Short."', '"Shorter."'],
  )
  // The last line, without an end, in a file with ends of one and of two characters: marked where git does not hold it, else gone.
  const path = join(home, COORDINATOR)
  for (const eol of ['\n', '\r\n']) {
    const above = ['# A', '', '## Remembered', '', '- by hand', ''].join(eol)
    for (const removed of [false, true]) {
      write(COORDINATOR, `${above}${short.line}`)
      if (removed) track()
      const file = statSync(path).ino
      const under = await add({ text: 'Under.', replaces: short.id })
      const mark = ` Replaced by [${under.id}] on ${/\d{4}-\d\d-\d\d \d\d:\d\d UTC/.exec(under.line)![0]}.`
      assert.deepEqual(
        [read(COORDINATOR), under.replaced],
        [`${above}${removed ? '' : `${short.line}${mark}${eol}`}${under.line}${eol}`, { id: short.id, line: short.line, removed }],
      )
      assert.notEqual(statSync(path).ino, file, 'the file is written whole')
    }
  }
  // The only entry of a section, again and again.
  write(COORDINATOR, '## Remembered\n')
  let last = await add({ text: 'Round 0.' })
  for (const n of [1, 2]) last = await add({ text: `Round ${n}.`, replaces: last.id })
  assert.equal(read(COORDINATOR), `## Remembered\n\n${last.line}\n`)
})

test('an add is one commit of that file alone, without a hook and a push, and a home without git, a lock that stays and a git that fails keep the line and say why', {
  timeout: 300_000,
}, async (t) => {
  const { read, write, add, git, track, turn, dir, home } = await site(t, {
    [COORDINATOR]: '# Garden\n',
    'projects/garden/staged.yml': 'a: 1\n',
    'projects/garden/changed.yml': 'b: 1\n',
  })
  // A repository that the home only lies in is not its own.
  execFileSync(GIT, ['init', '--quiet', dir])
  const early = await add({ text: 'Before git.' })
  assert.deepEqual([early.committed, early.reason], [false, 'the Host home is not a git repository'])

  track()
  const remote = join(dir, 'remote')
  execFileSync(GIT, ['init', '--quiet', '--bare', remote])
  git('remote', 'add', 'origin', remote)
  git('config', 'push.autoSetupRemote', 'true')
  const ran = join(dir, 'ran')
  for (const hook of ['pre-commit', 'commit-msg', 'post-commit', 'reference-transaction', 'post-index-change'])
    writeFileSync(join(home, '.git', 'hooks', hook), `#!/bin/sh\necho ${hook} >> '${ran}'\nexit 1\n`, { mode: 0o755 })
  write('projects/garden/staged.yml', 'a: 2\n')
  execFileSync(GIT, ['-C', home, '-c', 'core.hooksPath=/dev/null', 'add', 'projects/garden/staged.yml'])
  write('projects/garden/changed.yml', 'b: 2\n')
  write('projects/garden/new.yml', 'c: 1\n')
  const state = () => git('-c', 'core.hooksPath=/dev/null', 'status', '--porcelain', '--', 'projects')
  const others = ' M projects/garden/changed.yml\nM  projects/garden/staged.yml\n?? projects/garden/new.yml\n'
  assert.equal(state(), others)

  const one = await add({ text: 'A secret garden.', why: 'It is quiet.' })
  assert.deepEqual([one.committed, one.reason], [true, undefined])
  assert.equal(state(), others)
  const log = (...args: string[]) => git('log', '--format=%an|%s|%b', ...args)
  assert.equal(log('--name-only', '-1').trim(), `System|Notes of garden, coordinator: ${one.id}|\n\n${COORDINATOR}`)
  assert.equal(git('show', `HEAD:${COORDINATOR}`), read(COORDINATOR))
  assert.equal(git('diff', '--cached', '--', 'projects/garden/staged.yml').includes('+a: 2'), true)
  // A note that git does not hold yet.
  write(HANDOFF, '# Handoff\n')
  assert.equal((await add({ note: 'handoff' })).committed, true)
  assert.equal(git('show', `HEAD:${HANDOFF}`), read(HANDOFF))
  assert.equal(state(), others)
  assert.equal(existsSync(ran), false, 'no hook ran')
  assert.equal(execFileSync(GIT, ['-C', remote, 'for-each-ref'], { encoding: 'utf8' }), '', 'nothing is pushed')

  // Somebody else's git holds the lock: every add answers within the time of one, and the next add commits them all.
  const lock = join(home, '.git', 'index.lock')
  writeFileSync(lock, '')
  const head = git('rev-parse', 'HEAD')
  const from = Date.now()
  const waited = await Promise.all(['L1', 'L2', 'L3', 'L4'].map((text) => add({ text })))
  assert.ok(Date.now() - from < 25_000, 'within the time a client waits')
  for (const { committed, reason } of waited) assert.deepEqual([committed, /git is busy/.test(reason!)], [false, true], reason)
  assert.ok(waited.every(({ line }) => read(COORDINATOR).includes(line)))
  assert.deepEqual([git('rev-parse', 'HEAD'), existsSync(lock)], [head, true])
  rmSync(lock)
  const freed = await add({ text: 'Freed.' })
  assert.equal(freed.committed, true)
  assert.equal(git('show', `HEAD:${COORDINATOR}`), read(COORDINATOR))
  for (const { id } of [...waited, freed]) assert.ok(log('-1').includes(id), id)

  // The same request again commits what the first could not, and says so.
  turn('case "$*" in *cat-file*|*status*) ;; *) echo "A secret garden" >&2; exit 128;; esac')
  const failed = await add({ text: 'Failed.' })
  assert.equal(failed.committed, false)
  assert.match(failed.reason!, /git failed.*128/)
  assert.doesNotMatch(failed.reason!, /secret/)
  assert.ok(read(COORDINATOR).includes(failed.line))
  turn('')
  const again = await add({ text: 'Failed.' })
  assert.deepEqual([again.id, again.duplicate, again.committed], [failed.id, true, true])

  write('.gitignore', '/projects/quiet/\n')
  write('projects/quiet/coordinator.md', '# Quiet\n')
  assert.match((await add({ project: 'quiet' })).reason!, /ignores/)
  // A new note that could not be committed is not left staged for the next commit of somebody else.
  write('projects/new/coordinator.md', '# New\n')
  turn('case "$*" in *" commit "*) exit 128;; esac')
  assert.match((await add({ project: 'new' })).reason!, /git failed/)
  turn('')
  assert.equal(git('ls-files', '--', 'projects/new'), '')
  // The git of the home does not hold what is in a repository within it, nor a change that it was told to pass over.
  write('projects/own/coordinator.md', '# Own\n')
  execFileSync(GIT, ['init', '--quiet', join(home, 'projects', 'own')])
  const own = await add({ project: 'own' })
  assert.deepEqual([own.committed, /repository of its own/.test(own.reason!)], [false, true], own.reason)
  git('update-index', '--assume-unchanged', COORDINATOR)
  const passed = await add({ text: 'Passed over.' })
  assert.deepEqual([passed.committed, /pass over/.test(passed.reason!)], [false, true], passed.reason)
  git('update-index', '--no-assume-unchanged', COORDINATOR)
  // A git that hangs holds neither the answer nor the Host.
  turn('case "$*" in *commit*) sleep 12;; esac')
  const hung = add({ text: 'Hung.' })
  await call(socketPath(home), 'host.status', {}, { timeoutMs: 5_000 })
  assert.deepEqual([(await hung).committed, /did not end/.test((await hung).reason!)], [false, true])
})

test('while a merge, revert, cherry-pick or rebase is under way in the Host home an add commits nothing and leaves the index and that state as they were, and the next add after it commits the lines', {
  timeout: 300_000,
}, async (t) => {
  const other = 'projects/garden/other.yml'
  const { home, read, write, add, git, track } = await site(t, { [COORDINATOR]: '# Garden\n', [other]: 'a: 1\n' })
  track()
  /** Somebody's git, which ends with 1 at a conflict. */
  const theirs = (...args: string[]) => spawnSync(GIT, ['-C', home, '-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { encoding: 'utf8' })
  const change = (text: string) => (write(other, text), git('commit', '--quiet', '-m', text.trim(), '--', other))
  const main = git('symbolic-ref', '--short', 'HEAD').trim()
  git('checkout', '--quiet', '-b', 'side')
  change('a: 2\n')
  git('checkout', '--quiet', main)
  change('a: 3\n')
  write(HANDOFF, '# Handoff\n')
  const STATE = /^(?:.*_HEAD|.*_MSG|rebase-.*|sequencer)$/
  const stateNow = () => [
    git('rev-parse', 'HEAD'),
    git('ls-files', '--stage'),
    readdirSync(join(home, '.git')).filter((name) => STATE.test(name) && !['ORIG_HEAD', 'FETCH_HEAD'].includes(name)),
  ]
  const none = stateNow()[2]
  // Each sign alone too: git leaves several of them at once, and which ones depends on how far it came.
  for (const sign of ['MERGE_HEAD', 'REVERT_HEAD', 'CHERRY_PICK_HEAD', 'MERGE_MSG', 'SQUASH_MSG', 'sequencer', 'rebase-merge', 'rebase-apply']) {
    const path = join(home, '.git', sign)
    if (/[A-Z]/.test(sign)) writeFileSync(path, git('rev-parse', 'HEAD'))
    else mkdirSync(path)
    const { committed, reason } = await add({ text: `With ${sign}.` })
    assert.deepEqual([committed, /under way/.test(reason!), existsSync(path)], [false, true, true], `${sign}: ${reason}`)
    rmSync(path, { recursive: true })
  }
  for (const [what, ...begin] of [
    ['a merge', 'merge', 'side'],
    ['a merge without a conflict', 'merge', '--no-commit', '--no-ff', '-s', 'ours', 'side'],
    ['a merge as one commit', 'merge', '--squash', 'side'],
    ['a revert', 'revert', '--no-commit', 'HEAD'],
    ['a cherry-pick', 'cherry-pick', 'side'],
    ['a cherry-pick without a commit', 'cherry-pick', '--no-commit', 'side'],
    ['a rebase', 'rebase', '--autostash', 'side'],
  ] as const) {
    theirs(...begin)
    const before = stateNow()
    assert.notDeepEqual(before[2], none, `${what} is under way`)
    const lines: string[] = []
    for (const note of ['coordinator', 'handoff'] as const) {
      const { committed, reason, line } = await add({ note, text: `During ${what}.` })
      assert.deepEqual([committed, /under way/.test(reason!)], [false, true], `${what}: ${reason}`)
      assert.ok(read(note === 'handoff' ? HANDOFF : COORDINATOR).includes(line))
      lines.push(line)
    }
    assert.deepEqual(stateNow(), before, what)
    // The last one: what ends a rebase would take the notes along.
    if (what === 'a rebase') break
    // This ends each of them, and leaves the notes as they are.
    git('reset', '--quiet')
    git('checkout', '--quiet', '--', other)
    assert.deepEqual(stateNow()[2], none)
    assert.equal((await add({ text: `After ${what}.` })).committed, true)
    assert.ok(git('show', `HEAD:${COORDINATOR}`).includes(lines[0]!), what)
  }
})

test('a note in conflict and a home on no branch get no commit: the conflict, the stash and HEAD stay as they were, the reason says which it is, and an add after it commits the lines', {
  timeout: 300_000,
}, async (t) => {
  const { home, read, write, add, git, track } = await site(t, { [COORDINATOR]: '# Garden\n' })
  track()
  const main = git('symbolic-ref', '--short', 'HEAD').trim()
  write(COORDINATOR, '# Garden\n\nStashed.\n')
  git('stash')
  write(COORDINATOR, '# Garden\n\nCommitted.\n')
  git('commit', '--quiet', '-m', 'other', '--', COORDINATOR)
  assert.equal(spawnSync(GIT, ['-C', home, 'stash', 'pop']).status, 1)
  const now = () => [git('rev-parse', 'HEAD'), git('ls-files', '--stage'), git('stash', 'list')]
  const status = () => git('status', '--porcelain', '--', COORDINATOR).slice(0, 2)
  const conflict = now()
  assert.equal(status(), 'UU')
  assert.notEqual(conflict[2], '')
  assert.deepEqual(
    readdirSync(join(home, '.git')).filter(
      (name) => /^(?:(?:MERGE|REVERT|CHERRY_PICK)_HEAD|.*_MSG|rebase-.*|sequencer)$/.test(name) && name !== 'COMMIT_EDITMSG',
    ),
    [],
    'no state file tells of it',
  )
  const first = await add({ text: 'In conflict.' })
  assert.deepEqual([first.committed, /in conflict/.test(first.reason!)], [false, true], first.reason)
  assert.ok(read(COORDINATOR).includes(first.line))
  assert.deepEqual(now(), conflict)
  // Each way in which git holds a path unmerged, by the versions that it has of it: 1 the common one, 2 ours, 3 theirs.
  const blob = git('rev-parse', `HEAD:${COORDINATOR}`).trim()
  for (const [state, ...stages] of [
    ['DD', 1],
    ['AU', 2],
    ['UA', 3],
    ['UD', 1, 2],
    ['DU', 1, 3],
    ['AA', 2, 3],
    ['UU', 1, 2, 3],
  ] as const) {
    git('rm', '--cached', '--force', '--quiet', '--', COORDINATOR)
    execFileSync(GIT, ['-C', home, 'update-index', '--index-info'], { input: stages.map((stage) => `100644 ${blob} ${stage}\t${COORDINATOR}\n`).join('') })
    assert.equal(status(), state)
    const before = now()
    const { committed, reason } = await add({ text: `As ${state}.` })
    assert.deepEqual([committed, /in conflict/.test(reason!)], [false, true], `${state}: ${reason}`)
    assert.deepEqual(now(), before, state)
  }
  // Somebody ends the conflict.
  write(COORDINATOR, read(COORDINATOR).replace(/^(?:[<>]{7} .*|={7})\n/gm, ''))
  git('add', COORDINATOR)
  assert.equal((await add({ text: 'Ended.' })).committed, true)
  assert.ok(git('show', `HEAD:${COORDINATOR}`).includes(first.line))

  // On no branch, for a note that git holds and for one that it does not know.
  git('checkout', '--quiet', '--detach')
  write(HANDOFF, '# Handoff\n')
  const detached = now()
  const lines: string[] = []
  for (const note of ['coordinator', 'handoff'] as const) {
    const { committed, reason, line } = await add({ note, text: 'On no branch.' })
    assert.deepEqual([committed, /on no branch/.test(reason!)], [false, true], reason)
    lines.push(line)
  }
  assert.deepEqual(now(), detached)
  assert.equal(git('rev-parse', '--symbolic-full-name', 'HEAD').trim(), 'HEAD')
  git('checkout', '--quiet', main)
  assert.equal((await add({ text: 'On a branch.' })).committed, true)
  assert.ok(git('show', `${main}:${COORDINATOR}`).includes(lines[0]!))
})

test('a text, a reason and a note over their limits, a secret and an odd file are refused without a word of the text, and nothing is written', {
  timeout: 300_000,
}, async (t) => {
  const { read, write, add, show, home, output, system } = await site(t, { [COORDINATOR]: '# Garden\n' })
  const word = 'zebrafish'
  const said: string[] = []
  const refused = async (params: Partial<Input<'notes.add'>>, why: RegExp) => {
    const text = await refusal(add(params))
    said.push(text)
    assert.match(text, why)
  }
  await refused({ text: word + 'x'.repeat(592) }, /^invalid_params: .*over 600 characters.*text/s)
  await refused({ why: word + 'x'.repeat(292) }, /^invalid_params: .*over 300 characters.*why/s)
  await refused({ text: word.repeat(100_000) }, /over 600 characters/)
  const key = ['-----BEGIN OPENSSH', 'PRIVATE KEY-----'].join(' ')
  // Invented, each in the form its issuer gives it.
  const tokens = {
    'a private key': [`${key}\n${word}`, `${['PuTTY-User', 'Key-File-3'].join('-')}: ssh ${word}`, `AGE-SECRET-KEY-1${'Q'.repeat(58)} ${word}`],
    'a token': [
      `ghp_${'a1'.repeat(18)}`,
      `github_pat_${'a1'.repeat(20)}`,
      `glpat-${'a1'.repeat(10)}`,
      `sk-ant-api03-${'a1'.repeat(20)}`,
      `sk-proj-${'a1'.repeat(20)}`,
      `AKIA${'A1'.repeat(8)}`,
      `AIza${'a1'.repeat(17)}b`,
      `xoxb-${'12'.repeat(8)}`,
      `npm_${'a1'.repeat(18)}`,
      `hf_${'a1'.repeat(17)}`,
      `sk_live_${'a1'.repeat(12)}`,
      `tskey-auth-${'a1'.repeat(10)}`,
      `eyJ${'a1'.repeat(10)}.eyJ${'a1'.repeat(10)}.${'a1'.repeat(10)}`,
    ].map((token) => `${word}: ${token}, keep it`),
    'a password in an address': [`https://ann:${word}@example.com/x`],
  }
  for (const [what, texts] of Object.entries(tokens)) for (const text of texts) await refused({ text }, new RegExp(`^refused: text: .*${what}.*name `))
  await refused({ why: `${word} ghp_${'a1'.repeat(18)}` }, /^refused: why: /)
  await refused({ from: `ghp_${'a1'.repeat(18)}` }, /^refused: from: /)
  const cli = system('notes', 'add', '--project', 'garden', '--by', 'operator', '--from', 'Codex', '--text', `${word} ghp_${'a1'.repeat(18)}`)
  assert.equal(cli.status, 1)
  said.push(cli.stderr)
  assert.equal(read(COORDINATOR), '# Garden\n')
  // Words that only sound like one, and the very limits; a character is one, whatever its length.
  for (const text of ['The token is sk-short, the task-list-of-the-whole-garden is long.', '🌱'.repeat(600)])
    assert.equal((await add({ text, why: 'é'.repeat(300) })).duplicate, false)

  // The file may be 48 KiB with the new line, and not a byte more.
  const { line } = await add({ text: 'Measure.' })
  const room = 48 * 1024 - Buffer.byteLength(`\n## Remembered\n\n${line}\n`)
  write(COORDINATOR, `${'y'.repeat(room)}\n`)
  await refused({ text: 'Measure.' }, /^refused: .*48 KiB.*replace or shorten/)
  assert.equal(read(COORDINATOR), `${'y'.repeat(room)}\n`)
  write(COORDINATOR, '\n'.repeat(1024 * 1024))
  await refused({ text: 'Measure.' }, /^refused: .*48 KiB/)
  write(COORDINATOR, `${'y'.repeat(room - 1)}\n`)
  await add({ text: 'Measure.' })
  assert.equal(statSync(join(home, COORDINATOR)).size, 48 * 1024)

  // Odd files, in the place of the note and of the directory.
  const path = join(home, COORDINATOR)
  write('outside/coordinator.md', '# Outside\n')
  const odd: [string, () => void][] = [
    ['link', () => symlinkSync(join(home, 'outside', 'coordinator.md'), path)],
    ['link', () => symlinkSync(join(home, 'nothing'), path)],
    ['not a file', () => mkdirSync(path)],
    ['not a file', () => execFileSync('mkfifo', [path])],
    ['not UTF-8', () => writeFileSync(path, Buffer.from([0x23, 0xff, 0x0a]))],
    ['over 1 MiB', () => writeFileSync(path, 'x'.repeat(1024 * 1024 + 1))],
  ]
  for (const [why, make] of odd) {
    rmSync(path, { recursive: true, force: true })
    make()
    const before = lstatSync(path)
    await refused({ text: word }, new RegExp(`^refused: .*coordinator\\.md.*${why}`))
    assert.match(await refusal(show({ project: 'garden', note: 'coordinator' })), new RegExp(`^refused: .*coordinator\\.md.*${why}`))
    const all = await show({ project: 'garden' })
    assert.deepEqual([all.notes, all.missing, all.unread.map(({ note }) => note)], [[], ['handoff', 'memory'], ['coordinator']], why)
    const after = lstatSync(path)
    assert.deepEqual([after.ino, after.mtimeMs, after.mode, after.size], [before.ino, before.mtimeMs, before.mode, before.size], why)
  }
  assert.equal(read('outside/coordinator.md'), '# Outside\n')
  symlinkSync(join(home, 'outside'), join(home, 'projects', 'linked'))
  await refused({ project: 'linked' }, /^refused: .*projects\/linked.*link/)
  assert.match(await refusal(show({ project: 'linked' })), /^refused: .*projects\/linked.*link/)
  assert.equal(read('outside/coordinator.md'), '# Outside\n')
  for (const text of [...said, output.stdout, output.stderr]) assert.doesNotMatch(text, /zebrafish|(?:a1){4}/)
})

test('a note that the Host may not open is refused with the code of the system, and in no word of the file', { timeout: 300_000 }, async (t) => {
  const { add, show, home } = await site(t, { [COORDINATOR]: 'zebrafish\n' })
  chmodSync(join(home, COORDINATOR), 0)
  // Each is asked in its turn: a refusal that comes before anything awaits it would end the test.
  for (const ask of [() => show({ project: 'garden', note: 'coordinator' }), () => add({ text: 'T' })])
    assert.equal(await refusal(ask()), `refused: ${COORDINATOR} could not be read (EACCES)`)
})

test('notes.change replaces the one passage that reads so and removes another, over the socket, MCP and the command line: every other byte stays, and each change is a commit of that file alone', {
  timeout: 300_000,
}, async (t) => {
  // Ends of line of both kinds, a byte order mark, no end of the last line, and signs that a pattern or its replacement would read.
  const was = '\uFEFF# Garden é\r\nText  \r\n\n- Water (at dawn).* $& 🌱\n- Rake.\n\nno end of line'
  const { home, read, write, change, git, track, system } = await site(t, {
    [COORDINATOR]: was,
    [HANDOFF]: '# Handoff\n- Dig.\n',
    'projects/garden/staged.yml': 'a: 1\n',
  })
  track()
  chmodSync(join(home, COORDINATOR), 0o640)
  write('projects/garden/staged.yml', 'a: 2\n')
  git('add', 'projects/garden/staged.yml')
  const commits = () => git('log', '--format=%an|%s', '--name-only').trim().split('\n').filter(Boolean)
  const begun = commits()

  const replaced = await change({ old: '(at dawn).* $& 🌱\n- Rake', new: "at dusk $& $' $1\n- Hoe" })
  assert.deepEqual(replaced, { project: 'garden', note: 'coordinator', committed: true })
  const then = "\uFEFF# Garden é\r\nText  \r\n\n- Water at dusk $& $' $1\n- Hoe.\n\nno end of line"
  assert.equal(read(COORDINATOR), then)
  assert.equal(git('show', `HEAD:${COORDINATOR}`), then)
  assert.equal(statSync(join(home, COORDINATOR)).mode & 0o777, 0o640)
  assert.deepEqual(commits(), ['System|Notes of garden, coordinator: a passage changed', COORDINATOR, ...begun])

  const mcp = await connect(t, home)
  const removed = await mcp.call('notes_change', { project: 'garden', note: 'coordinator', old: 'Text  \r\n', new: '' })
  assert.deepEqual(removed.structuredContent, replaced)
  assert.equal(read(COORDINATOR), then.replace('Text  \r\n', ''))
  const cli = system('notes', 'change', '--project', 'garden', '--note', 'handoff', '--old', '- Dig.\n', '--new', '')
  assert.equal(cli.status, 0, cli.stderr)
  assert.equal(read(HANDOFF), '# Handoff\n')
  assert.deepEqual(commits().slice(0, 4), [
    'System|Notes of garden, handoff: a passage changed',
    HANDOFF,
    'System|Notes of garden, coordinator: a passage changed',
    COORDINATOR,
  ])
  assert.deepEqual([git('show', `HEAD:${COORDINATOR}`), git('show', `HEAD:${HANDOFF}`)], [read(COORDINATOR), read(HANDOFF)])
  assert.equal(git('status', '--porcelain', '--', 'projects'), 'M  projects/garden/staged.yml\n')
})

test('a change is refused, says what to do and no word of the note, and changes nothing: a passage that is not there or stands twice, a secret, a note that is not there or is the Memory, and one that grows over its limit', {
  timeout: 300_000,
}, async (t) => {
  const word = 'zebrafish'
  const token = `ghp_${'a1'.repeat(18)}`
  const was = `# Garden\n- ${word} one\n- ${word} two\naXaXa\nhttps://ann@example.com\nOld: hf_${'b2'.repeat(17)}\n`
  const { read, write, change, git, track, output } = await site(t, { [COORDINATOR]: was, 'projects/garden/memory.md': `${word}\n` })
  track()
  const head = git('rev-parse', 'HEAD')
  const said: string[] = []
  const refused = async (params: Partial<Input<'notes.change'>>, why: RegExp) => {
    const text = await refusal(change(params))
    said.push(text)
    assert.match(text, why)
  }
  await refused({ old: `${word} three` }, /^refused: old: .*not in projects\/garden\/coordinator\.md.*notes\.show/)
  await refused({ old: `- ${word}` }, /^refused: old: .*more than once.*more of the text/)
  // The second begins within the first.
  await refused({ old: 'aXa' }, /^refused: old: .*more than once/)
  await refused({ old: `${word} one`, new: `${word} ${token}` }, /^refused: new: .*a token.*name the credential/)
  await refused({ old: `hf_${'b2'.repeat(17)}`, new: token }, /^refused: new: .*a token/)
  // Only with what stands beside it is it one.
  await refused({ old: 'ann@', new: `ann:${word}@` }, /^refused: new: .*a password in an address/)
  await refused({ note: 'handoff', old: word }, /^refused: .*handoff\.md is not there.*begin-project-notes\.md/)
  await refused({ note: 'memory' as 'handoff', old: word }, /^invalid_params: .*every Worker.*a person edits/s)
  await refused({ old: '' }, /^invalid_params: .*empty/s)
  await refused({ old: word, new: word }, /^invalid_params: .*the same/s)
  await refused({ project: 'nowhere' }, /^not_found: /)
  const room = 48 * 1024 - Buffer.byteLength(was)
  await refused({ old: '# Garden', new: `# Garden${'y'.repeat(room + 1)}` }, /^refused: .*48 KiB/)
  assert.deepEqual([read(COORDINATOR), read('projects/garden/memory.md'), git('rev-parse', 'HEAD')], [was, `${word}\n`, head])
  assert.equal(git('status', '--porcelain', '--', 'projects'), '')
  // The very limit, and a note over it that gets shorter.
  assert.equal((await change({ old: '# Garden', new: `# Garden${'y'.repeat(room)}` })).committed, true)
  write(COORDINATOR, `${'y'.repeat(50 * 1024)}\n- gone\n`)
  assert.equal((await change({ old: '- gone\n' })).committed, true)
  assert.equal(read(COORDINATOR), `${'y'.repeat(50 * 1024)}\n`)
  for (const text of [...said, output.stdout, output.stderr]) assert.doesNotMatch(text, /zebrafish|(?:a1){4}/)
})

test('a line that another program writes during a change stays, and a passage that no commit holds is committed before it goes, or the change is refused and the file stays', {
  timeout: 300_000,
}, async (t) => {
  const { home, read, write, change, add, git, track, turn } = await site(t, { [COORDINATOR]: '# Garden\n- Rake.\n' })
  // Without git nothing keeps what goes.
  assert.match(await refusal(change({ old: '- Rake.\n' })), /^refused: .*not a git repository.*nothing was changed.*edit the file/)
  assert.equal(read(COORDINATOR), '# Garden\n- Rake.\n')
  track()

  // The change asks git between the reading and the writing, and there another program writes: once, then each time.
  const edits = join(home, 'edits')
  const edit = (most: number) =>
    turn(
      `case "$*" in *cat-file*) n=$(cat '${edits}' 2>/dev/null || echo 0); if [ "$n" -lt ${most} ]; then echo $((n + 1)) > '${edits}'; echo "Theirs $((n + 1))." >> '${join(home, COORDINATOR)}'; fi;; esac`,
    )
  edit(1)
  assert.equal((await change({ old: 'Rake', new: 'Hoe' })).committed, true)
  assert.equal(read(COORDINATOR), '# Garden\n- Hoe.\nTheirs 1.\n')
  assert.equal(git('show', `HEAD:${COORDINATOR}`), read(COORDINATOR))
  edit(1000)
  assert.match(await refusal(change({ old: 'Hoe', new: 'Dig' })), /^refused: .*coordinator\.md.*changed.*again/)
  turn('')
  assert.match(read(COORDINATOR), /^# Garden\n- Hoe\.\nTheirs 1\.\nTheirs 2\.\n/)

  // Git has the words of the passage, but in another line: the line that changes is committed first.
  write(COORDINATOR, '# Garden\n- Hoe.\n')
  git('commit', '--quiet', '-m', 'by hand', '--', COORDINATOR)
  write(COORDINATOR, '# Garden\n- Never Hoe. at noon\n')
  assert.equal((await change({ old: ' Hoe.' })).committed, true)
  assert.deepEqual(
    [git('show', `HEAD:${COORDINATOR}`), git('show', `HEAD~1:${COORDINATOR}`)],
    ['# Garden\n- Never at noon\n', '# Garden\n- Never Hoe. at noon\n'],
  )
  assert.equal(git('log', '-1', '--skip=1', '--format=%s').trim(), 'Notes of garden, coordinator: as it was before a change')

  // Only the lines of the passage count, at the start of the file and at its end too.
  const sign = join(home, '.git', 'MERGE_MSG')
  write(COORDINATOR, '\n- First.\n- Last.')
  assert.equal((await add({})).committed, true)
  writeFileSync(sign, '')
  for (const [was, old, made] of [
    ['\n- First.\n- Mine.', '\n- First.\n', '- Mine.'],
    ['- First.\n- Mine.\n', '- First.\n', '- Mine.\n'],
    ['- Mine.\r\n- Last.', '- Last.', '- Mine.\r\n'],
    ['- First.\r\n- Last.\r\n- Mine.', '- First.\r\n- Last.\r\n', '- Mine.'],
  ] as const) {
    write(COORDINATOR, was)
    await change({ old })
    assert.equal(read(COORDINATOR), made)
  }
  rmSync(sign)
  write(COORDINATOR, '# Garden\n- Never at noon\n')
  git('commit', '--quiet', '-m', 'by hand', '--', COORDINATOR)

  // While git takes no commit, what it holds can change, and what it does not hold stays.
  write(COORDINATOR, '# Garden\n- Never at noon\n- Mine.\n')
  writeFileSync(sign, '')
  const head = git('rev-parse', 'HEAD')
  assert.match(await refusal(change({ old: '- Mine.\n' })), /^refused: .*under way.*nothing was changed/)
  assert.equal(read(COORDINATOR), '# Garden\n- Never at noon\n- Mine.\n')
  const held = await change({ old: 'noon', new: 'dusk' })
  assert.deepEqual([held.committed, /under way/.test(held.reason!)], [false, true])
  assert.deepEqual([read(COORDINATOR), git('rev-parse', 'HEAD')], ['# Garden\n- Never at dusk\n- Mine.\n', head])
  rmSync(sign)
  // The next add commits it.
  assert.equal((await add({})).committed, true)
  assert.equal(git('show', `HEAD:${COORDINATOR}`), read(COORDINATOR))

  // A secret that git does not hold is not given to it on the way out.
  const secret = `- ghp_${'a1'.repeat(18)}\n`
  const now = git('rev-parse', 'HEAD')
  const kept = `${read(COORDINATOR)}${secret}`
  write(COORDINATOR, kept)
  assert.match(await refusal(change({ old: secret })), /^refused: old: .*a token.*does not hold.*edit the file/)
  assert.deepEqual([read(COORDINATOR), git('rev-parse', 'HEAD')], [kept, now])
})

test('a passage that ends with a line break is removed and replaced, whatever the line after it holds already, and a secret that the change makes is refused there too', {
  timeout: 300_000,
}, async (t) => {
  const next = 'See https://ann:invented@example.com\n'
  const { read, write, change, git, track } = await site(t, { [COORDINATOR]: '' })
  track()
  for (const [was, old, put, made] of [
    [`# A\n- Rake.\n${next}`, '- Rake.\n', '', `# A\n${next}`],
    [`# A\n- Rake.\n${next}`, '- Rake.\n', '- Hoe.\n', `# A\n- Hoe.\n${next}`],
    [`# A\r\n- Rake.\r\n${next}`, '- Rake.\r\n', '', `# A\r\n${next}`],
    // The line after it is joined to what stands before it.
    [`# A\n- Rake.\n${next}`, '- Rake.\n', '- Hoe. ', `# A\n- Hoe. ${next}`],
    [`# A\n- Rake.\n${next}`, ' Rake.\n', ' ', `# A\n- ${next}`],
  ] as const) {
    write(COORDINATOR, was)
    git('commit', '--quiet', '-m', 'by hand', '--', COORDINATOR)
    assert.deepEqual(await change({ old, new: put }), { project: 'garden', note: 'coordinator', committed: true })
    assert.deepEqual([read(COORDINATOR), git('show', `HEAD:${COORDINATOR}`)], [made, made])
  }
  for (const [was, old, put] of [
    // With the text before it, beside a line that has one already, and with the line after it.
    [`At https://ann.\n${next}`, '.\n', ':other@example.com\n'],
    ['At https://ann\n:other@example.com\n', 'ann\n', 'ann'],
  ] as const) {
    write(COORDINATOR, was)
    git('commit', '--quiet', '-m', 'by hand', '--', COORDINATOR)
    assert.match(await refusal(change({ old, new: put })), /^refused: new: .*a password in an address with the text beside it/)
    assert.equal(read(COORDINATOR), was)
  }
})

test('a request that names a machine is refused both operations, though the settings let it submit', { timeout: 300_000 }, async (t) => {
  const { home, read } = await site(t, {
    [COORDINATOR]: '# Garden\n',
    'cordis.patch.yml': JSON.stringify([{ id: 'machines', config: { names: ['laptop'] } }]),
  })
  const asked = (name: string, params: object) => request(socketPath(home), name, params, undefined, 'laptop')
  await asked('work.list', {})
  assert.match(await refusal(asked('notes.show', { project: 'garden' })), /^refused: .*may not ask for notes\.show/)
  assert.match(await refusal(asked('notes.add', { project: 'garden', text: 'T', by: 'operator', from: 'X' })), /^refused: .*may not ask for notes\.add/)
  assert.equal(read(COORDINATOR), '# Garden\n')
})
