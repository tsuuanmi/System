/** The `mcp` row of a real Host, booted by the launcher in a home of its own: who its address answers as the settings change, and how it ends. */
import assert from 'node:assert/strict'
import { execFile, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { promisify } from 'node:util'
import { ApiError, noteOperations, operationNames, operations, readOnlySession, type Operation } from '@system/api'
import { call, request, socketPath } from '@system/api/socket'
import { connect as client, ENTRY, post, streamAt, type Stream } from '../../mcp/tests/support/client.ts'
import { serveHost } from './support/process.ts'
import { lives, until } from './support/wait.ts'

const STAND_IN = resolve(import.meta.dirname, '..', '..', 'beside', 'tests', 'support', 'tailscale.ts')
const TOKENS = {
  phone: 'invented-token-of-the-phone',
  laptop: 'invented-token-of-the-laptop',
  desktop: 'invented-token-of-the-desktop',
  tablet: 'invented-token-of-the-tablet',
  watch: 'invented-token-of-the-watch',
  kiosk: 'invented-token-of-the-kiosk',
}
const sha = (token: string) => createHash('sha256').update(token).digest('hex')
const entry = (name: keyof typeof TOKENS, mode: string, more: object = {}) => ({
  name,
  mode,
  token: `sha256:${sha(TOKENS[name])}`,
  until: '2999-12-31',
  ...more,
})

/** A home with the row for these devices over a stand-in for `tailscale`, and ways to boot its Host and to ask each address that the row serves. */
function site(t: TestContext, devices: object[]) {
  const home = mkdtempSync(join(tmpdir(), 'system-host-mcp-'))
  const record = join(home, 'starts')
  const starts = () =>
    existsSync(record)
      ? readFileSync(record, 'utf8')
          .split('\n')
          .slice(0, -1)
          .map((line) => JSON.parse(line) as { pid: number; args: string[] })
      : []
  const row = {
    id: 'mcp',
    config: { serve: { https: 8444, command: [process.execPath, STAND_IN, record, 'stay'] }, devices } as object,
    disabled: false as boolean | undefined,
  }
  /** Writes the settings: the row as it is now, and `others`. */
  const write = (...others: object[]) => writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify([row, ...others]))
  const { DSH_HOME: _dsh, ...rest } = process.env
  const env = { ...rest, SYSTEM_HOME: home }
  let said = ''
  const hosts: ChildProcess[] = []
  t.after(async () => {
    for (const host of hosts) host.kill('SIGKILL')
    for (const { pid } of starts()) if (lives(pid)) process.kill(pid, 'SIGKILL')
    rmSync(home, { recursive: true, force: true })
  })
  const serve = async () => {
    const { child } = await serveHost(env, ({ child }) => {
      hosts.push(child)
      child.stderr!.on('data', (text) => (said += text))
    })
    return child
  }
  const servers = () => [...said.matchAll(/^mcp: the server runs at .*, process (\d+)$/gm)].map((match) => Number(match[1]))
  const status = () => call(socketPath(home), 'host.status', {})

  /** Waits until the command of the start `n` runs, and gives a way to ask its address; its process too. */
  const address = async (n: number) => {
    const command = await until(() => starts()[n], `the command of start ${n} runs`)
    const server = await until(() => servers()[n], 'the server is said to run')
    const ask = async (name: keyof typeof TOKENS, tool: string, args: object = {}) => send(name, 'tools/call', { name: tool, arguments: args })
    const send = async (name: keyof typeof TOKENS, method: string, params: object = {}) => {
      const response = await fetch(`${command.args.at(-1)}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${TOKENS[name]}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      })
      return { status: response.status, text: await response.text() }
    }
    return { ask, send, url: `${command.args.at(-1)}/mcp`, pids: [command.pid, server] }
  }
  return { home, row, write, serve, address, status, said: () => said }
}

test('a device that writes the work list gets no email back; an entry or the row taken out is refused without a restart of the Host, the others go on, and the server ends with the Host', {
  timeout: 300_000,
}, async (t) => {
  const phone = entry('phone', 'read-only')
  const laptop = entry('laptop', 'submit')
  const { home, row, write, serve, address, status, said } = site(t, [phone, laptop])
  write()
  const host = await serve()

  const first = await address(0)
  assert.match((await first.ask('phone', 'status')).text, /"isError":true|servingSince/)
  assert.match((await first.ask('laptop', 'work_list')).text, /"works":\[\]/)

  // The answers of the writes of the work list hold no email, also one that the list held before; the store keeps each.
  mkdirSync(join(home, 'projects', 'shop'), { recursive: true })
  await call(socketPath(home), 'todo.add', {
    project: 'shop',
    id: 'held',
    title: 'Ask title@example.com',
    when: 'soon',
    doing: 'doing@example.com?',
    note: 'note@example.com',
  })
  const written = async (tool: string, args: object) => {
    const { text } = await first.ask('laptop', tool, { project: 'shop', ...args })
    assert.doesNotMatch(text, /@example/)
    return JSON.parse(text.replace(/^[^{]*/, '')).result.structuredContent.item
  }
  const hand = { doing: '[email]?', state: 'in progress', because: '[email]?' }
  assert.deepEqual(await written('todo_change', { id: 'held', when: 'later' }), { id: 'held', title: 'Ask [email]', when: 'later', note: '[email]', ...hand })
  const added = { id: 'added', title: 'T', when: 'soon' }
  assert.deepEqual(await written('todo_add', { ...added, doing: 'sent@example.com?' }), { ...added, ...hand })
  const store = new DatabaseSync(join(home, 'state.sqlite'), { readOnly: true })
  const records = JSON.stringify(store.prepare('SELECT value FROM u_system_tasks_items').all())
  store.close()
  for (const name of ['title', 'doing', 'note', 'sent']) assert.ok(records.includes(`${name}@example.com`), name)
  // An entry is taken out: its token is refused, the other goes on.
  row.config = { ...row.config, devices: [phone] }
  write()
  const second = await address(1)
  assert.equal((await second.ask('laptop', 'work_list')).status, 401)
  assert.equal((await second.ask('phone', 'work_list')).status, 200)
  for (const pid of first.pids) assert.equal(lives(pid), false, 'the address before is gone')

  // A config that does not fit: the reason says no value of it, and the Host goes on with the config before.
  row.config = { ...row.config, devices: [{ ...phone, [`token:${phone.token}`]: null }] }
  write()
  const reason = await until(async () => (await status()).settings?.reason, 'the reason is in the status')
  assert.match(reason, /the config of the mcp row is not valid/)
  assert.doesNotMatch(JSON.stringify(await status()) + said(), new RegExp(`invented-token|${sha(TOKENS.phone)}|${sha(TOKENS.laptop)}`))
  assert.equal((await second.ask('phone', 'work_list')).status, 200)

  // The row is disabled, which a restart applies to the row; its access ends at once.
  row.disabled = true
  row.config = { ...row.config, devices: [phone] }
  write()
  await until(() => second.pids.every((pid) => !lives(pid)), 'the server and its command end')
  assert.deepEqual((await status()).settings?.pendingRestart, ['mcp'])
  row.disabled = false
  row.config = { ...row.config, devices: [phone, laptop] }
  write()
  const third = await address(2)
  assert.equal((await third.ask('laptop', 'work_list')).status, 200)

  // The same edit takes out an entry and changes what else the row says, which waits for a restart: the entry goes at once.
  row.disabled = undefined
  row.config = { ...row.config, devices: [phone] }
  write()
  const { ask, pids: running } = await address(3)
  assert.deepEqual([(await ask('laptop', 'work_list')).status, (await ask('phone', 'work_list')).status], [401, 200])
  assert.deepEqual((await status()).settings?.pendingRestart, ['mcp'])
  host.kill('SIGKILL')
  await until(() => running.every((pid) => !lives(pid)), 'the server and its command end with a killed Host')
})

/** The refusal of a request to the Host. */
const refusal = async (asked: Promise<unknown>) => {
  const error = await asked.then(
    () => assert.fail('it was not refused'),
    (error: unknown) => error,
  )
  assert.ok(error instanceof ApiError, String(error))
  return `${error.code}: ${error.message}`
}
const GARDEN = '# Garden\n\nSow in march.\n'
const ORCHARD = '# Orchard\n\nPrune the quince.\n'

test('a device reads and adds to the notes of the Projects that its entry names, under its own name that no client can write, and learns nothing of another Project; without such a Project it has neither tool', {
  timeout: 300_000,
}, async (t) => {
  // The second alone is longer than all instructions may be.
  const many = ['garden', 'x'.repeat(5_000), ...Array.from({ length: 300 }, (_, n) => `bed-${n + 100}`)]
  const { home, write, serve, address } = site(t, [
    entry('phone', 'read-only'),
    entry('laptop', 'submit', { notes: ['garden'] }),
    entry('desktop', 'submit', { notes: ['garden', 'orchard'] }),
    entry('tablet', 'submit', { notes: [] }),
    entry('watch', 'submit'),
    entry('kiosk', 'submit', { notes: many }),
  ])
  const path = (project: string) => join(home, 'projects', project, 'coordinator.md')
  for (const [project, text] of [
    ['garden', GARDEN],
    ['orchard', ORCHARD],
  ] as const) {
    mkdirSync(join(home, 'projects', project), { recursive: true })
    writeFileSync(path(project), text)
  }
  write()
  await serve()
  const { ask, send } = await address(0)
  const message = (text: string) => JSON.parse(/^(?:data: )?(\{.*)$/m.exec(text)![1]!)
  const tool = async (name: keyof typeof TOKENS, called: string, args: object) => message((await ask(name, called, args)).text)
  const thing = { by: 'operator', from: 'Codex', text: 'Water at dawn.' } as const

  const instructionsOf = async (name: keyof typeof TOKENS): Promise<string> =>
    message((await send(name, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })).text).result
      .instructions

  // The tools and the instructions, and the call of a tool that is not listed.
  for (const [name, projects] of [
    ['laptop', 'garden'],
    ['desktop', 'garden, orchard'],
    ['tablet', undefined],
    ['watch', undefined],
    ['phone', undefined],
  ] as const) {
    const listed = message((await send(name, 'tools/list')).text).result.tools.map((one: { name: string }) => one.name)
    const notes = listed.filter((one: string) => one.startsWith('notes_'))
    assert.deepEqual(notes, projects === undefined ? [] : ['notes_show', 'notes_add'], name)
    const instructions = await instructionsOf(name)
    const told = instructions.split('\n').filter((line: string) => line.includes('notes_'))
    assert.deepEqual(
      told,
      projects === undefined
        ? []
        : [
            `Read the notes with notes_show before work, and when the operator settles something that stays true, keep it with notes_add, in their words, never a secret; this device has the notes of these Projects and of no other: ${projects}.`,
          ],
      name,
    )
    assert.ok(instructions.length <= 4096, `a client cuts instructions after 4096 characters; these have ${instructions.length}`)
    if (projects === undefined)
      for (const called of ['notes_show', 'notes_add'])
        assert.match(JSON.stringify(await tool(name, called, { project: 'garden', ...thing })), /not found/, name)
  }
  assert.equal(readFileSync(path('garden'), 'utf8'), GARDEN)

  // Of many Projects as many names as fit, each whole, and how many more there are; all else of the instructions is there.
  const [cut, whole] = [await instructionsOf('kiosk'), await instructionsOf('laptop')]
  const [, listed, more] = /of no other: (.*), and (\d+) more that do not fit here\.$/m.exec(cut) ?? assert.fail(cut)
  const names = listed!.split(', ')
  assert.deepEqual(names, [many[0], ...many.slice(2, names.length + 1)])
  assert.equal(Number(more), many.length - names.length)
  assert.equal(cut.replace(`${listed}, and ${more} more that do not fit here`, 'garden'), whole)
  assert.ok(cut.length <= 4096 && cut.length + ', bed-100'.length > 4096, `${cut.length} characters, and no room for another name`)

  // Of the Project it was given, a device reads all and adds.
  const shown = (await tool('laptop', 'notes_show', { project: 'garden' })).result.structuredContent
  assert.deepEqual(
    [shown.notes.map((one: { note: string; text: string }) => [one.note, one.text]), shown.missing],
    [[['coordinator', GARDEN]], ['handoff', 'memory']],
  )
  const add = async (name: keyof typeof TOKENS, more: object = {}) =>
    (await tool(name, 'notes_add', { project: 'garden', ...thing, ...more })).result.structuredContent as { id: string; line: string; duplicate: boolean }
  const from = (line: string) => line.replace(/^- \S+ \S+ UTC \[n-[0-9a-f]{8}\] /, '')
  const first = await add('laptop')
  assert.equal(from(first.line), 'operator, from Codex on machine:laptop: Water at dawn.')

  // The same words sent again are one entry, from another machine and from the Host's own they are others.
  const again = await add('laptop')
  assert.deepEqual([again.id, again.duplicate], [first.id, true])
  const own = (more: object = {}) => call(socketPath(home), 'notes.add', { project: 'garden', ...thing, ...more })
  const lines = [
    first.line,
    (await add('desktop')).line,
    (await own()).line,
    // What a client says of itself is never the Host's word: that has a colon, which no client can send.
    (await add('laptop', { from: 'Codex on desktop' })).line,
    (await add('laptop', { from: "Codex on the Host's machine" })).line,
    (await own({ from: 'Codex on laptop' })).line,
  ]
  assert.deepEqual(lines.map(from), [
    'operator, from Codex on machine:laptop: Water at dawn.',
    'operator, from Codex on machine:desktop: Water at dawn.',
    'operator, from Codex: Water at dawn.',
    'operator, from Codex on desktop on machine:laptop: Water at dawn.',
    "operator, from Codex on the Host's machine on machine:laptop: Water at dawn.",
    'operator, from Codex on laptop: Water at dawn.',
  ])
  const forged = await tool('laptop', 'notes_add', { project: 'garden', ...thing, from: 'Codex on machine:desktop' })
  for (const said of [forged.result.content[0].text, await refusal(own({ from: 'Codex on machine:laptop' }))])
    assert.match(said, /^invalid_params: [^]*has a colon/)
  const kept = `${GARDEN}\n## Remembered\n\n${lines.join('\n')}\n`
  assert.equal(readFileSync(path('garden'), 'utf8'), kept)

  // Another Project: the same words whether it is there or not, and nothing is read, written or made.
  for (const [called, args] of [
    ['notes_show', {}],
    ['notes_add', thing],
  ] as const) {
    const [there, absent] = await Promise.all(['orchard', 'nowhere'].map((project) => tool('laptop', called, { project, ...args })))
    assert.equal(there.result.isError, true, called)
    assert.deepEqual(there.result, absent.result, called)
    assert.equal(
      there.result.content[0].text,
      `refused: a session on another machine may not ask for ${called.replace('_', '.')} of this Project: the operator's settings do not give it to the device laptop`,
    )
  }
  assert.deepEqual(readdirSync(join(home, 'projects')).sort(), ['garden', 'orchard'])
  assert.deepEqual([readFileSync(path('garden'), 'utf8'), readFileSync(path('orchard'), 'utf8')], [kept, ORCHARD])
  assert.match(JSON.stringify(await tool('desktop', 'notes_show', { project: 'orchard' })), /Prune the quince/)

  // No other operation that is private to the Host's machine came with them, also not the one that changes a passage of these notes.
  const passage = { project: 'garden', note: 'coordinator', old: GARDEN, new: '' }
  assert.match(JSON.stringify(await tool('laptop', 'notes_change', passage)), /not found/)
  assert.match(await refusal(request(socketPath(home), 'notes.change', passage, undefined, 'laptop')), /^refused: .*may not ask for notes\.change;/)
  assert.equal(readFileSync(path('garden'), 'utf8'), kept)
  const given: readonly string[] = noteOperations
  const local = operationNames.filter((name) => (operations[name] as Operation).local && !given.includes(name))
  assert.ok(local.length > 0)
  for (const name of local)
    assert.match(
      await refusal(request(socketPath(home), name, { project: 'garden' }, undefined, 'laptop')),
      new RegExp(`^refused: .*may not ask for ${name.replace('.', '\\.')};`),
    )
  // What it may ask for instead has the two only where it has notes.
  for (const [name, has] of [
    ['laptop', true],
    ['watch', false],
  ] as const) {
    const said = await refusal(request(socketPath(home), local[0]!, {}, undefined, name))
    assert.deepEqual([/it may ask for .*\bwork\.submit\b/.test(said), /, notes\.show, notes\.add$/.test(said), /notes\./.test(said)], [true, has, has], name)
  }
})

test('a device is told the questions and answers of the Projects of its entry in every operation of the work list, and of another Project nothing says that there is one; a read-only one is told of none, and the own clients of the Host of all', {
  timeout: 300_000,
}, async (t) => {
  const { home, write, serve, address } = site(t, [entry('phone', 'read-only'), entry('laptop', 'submit', { notes: ['garden'] }), entry('watch', 'submit')])
  for (const project of ['garden', 'orchard']) mkdirSync(join(home, 'projects', project), { recursive: true })
  // The row `machines` alone lets this one in.
  write({ id: 'machines', config: { names: ['shed'] } })
  await serve()
  const { ask } = await address(0)
  type Asker = (name: string, params: object) => Promise<any>
  const own: Asker = (name, params) => request(socketPath(home), name, params)
  const shed: Asker = (name, params) => request(socketPath(home), name, params, undefined, 'shed')
  const through =
    (device: keyof typeof TOKENS): Asker =>
    async (name, params) =>
      JSON.parse(/^(?:data: )?(\{.*)$/m.exec((await ask(device, name.replace('.', '_'), params)).text)![1]!).result.structuredContent
  const key = await client(t, home, ['--read-only'])
  const SECRET = /beans|quince|operator is asked|"asked|"answered/
  for (const [project, question, answer] of [
    ['orchard', 'Prune the quince?', 'quince: yes'],
    ['garden', 'Sow the beans?', 'beans: yes'],
  ]) {
    // One is asked, one was answered, and one is done by the list though it is asked.
    for (const id of ['open', 'closed', 'done']) {
      await own('todo.add', { project, id, title: 'T', when: 'now' })
      await own('todo.ask', { project, id, question, recommend: 'Yes.', detail: `of ${question}` })
    }
    await own('todo.answer', { project, id: 'closed', answer })
    await own('todo.change', { project, id: 'done', done: new Date().toISOString().slice(0, 10) })
  }
  const all = ['orchard', 'orchard', 'garden', 'garden']
  for (const [who, to, project, told, asked] of [
    ['own', own, 'orchard', true, all],
    ['phone', through('phone'), 'orchard', false, []],
    ['key', async (name, params) => (await key.call(name.replace('.', '_'), params)).structuredContent, 'garden', false, []],
    ['laptop', through('laptop'), 'garden', true, ['garden', 'garden']],
    ['laptop', through('laptop'), 'orchard', false, ['garden', 'garden']],
    ['watch', through('watch'), 'garden', false, []],
    ['shed', shed, 'orchard', false, []],
  ] as [string, Asker, string, boolean, string[]][]) {
    const what = `${who}, ${project}`
    const status = await to('status', {})
    assert.deepEqual([status.operator.asked.items.map((one: { project: string }) => one.project), status.operator.asked.omitted], [asked, 0], what)
    const board = status.todo.items.find((one: { project: string }) => one.project === project).list
    const list = await to('todo.list', { project })
    const statesOf = ({ items }: { items: { id: string; state: string }[] }) => Object.fromEntries(items.map(({ id, state }) => [id, state]))
    const states = told ? { open: 'waiting', closed: 'to do', done: 'waiting' } : { open: 'to do', closed: 'to do', done: 'done' }
    assert.deepEqual([statesOf(board), statesOf(list)], [states, states], what)
    const answers = [list]
    for (const id of ['open', 'closed']) {
      answers.push(await to('todo.history', { project, id }))
      // A read-only session changes nothing.
      if (who !== 'phone' && who !== 'key') answers.push(await to('todo.change', { project, id, note: 'n' }))
    }
    for (const answer of answers) {
      if (told) assert.match(JSON.stringify(answer), SECRET, what)
      else assert.doesNotMatch(JSON.stringify(answer), SECRET, what)
    }
    if (!told) assert.doesNotMatch(JSON.stringify(board), SECRET, what)
  }
  // The Host itself holds a read-only session to what it may read.
  for (const name of ['todo.ask', 'todo.add', 'notes.show'])
    assert.match(
      await refusal(request(socketPath(home), name, { project: 'garden' }, undefined, readOnlySession)),
      /^refused: a read-only session may not ask for /,
    )
  // Added again, the item of a Project that is not given tells no more.
  await own('todo.change', { project: 'orchard', id: 'open', remove: true })
  assert.doesNotMatch(JSON.stringify(await shed('todo.add', { project: 'orchard', id: 'open', title: 'T', when: 'now' })), SECRET)
  // The pages of a history have no gap where a change is not told.
  const pages = [0, 1].map((after) => shed('todo.history', { project: 'orchard', id: 'closed', after, limit: 1 }))
  assert.deepEqual(
    (await Promise.all(pages)).map(({ changes, next }) => [changes.length, next]),
    [
      [1, 1],
      [1, undefined],
    ],
  )
})

test('a session that subscribed is told once of each Work that ended and each question that was answered, by poll and by push, on stdio and over HTTP, also of what happened around a new start of the Host; a device only of the answers of its Projects, and a read-only session of none', {
  timeout: 300_000,
}, async (t) => {
  const { home, write, serve, address } = site(t, [entry('phone', 'read-only'), entry('laptop', 'submit', { notes: ['garden'] })])
  for (const project of ['garden', 'orchard']) mkdirSync(join(home, 'projects', project), { recursive: true })
  // One Work runs until it is cancelled, and the others wait for its slot.
  const attempts = mkdtempSync(join(tmpdir(), 'system-host-mcp-attempts-'))
  t.after(() => rmSync(attempts, { recursive: true, force: true }))
  const worker = {
    id: 'claude-code',
    config: {
      command: resolve(import.meta.dirname, '../../runtime/tests/fixtures/fake-claude.mjs'),
      root: attempts,
      accounts: [{ ref: 'claude-code/1', tokenRef: 'TOKEN', capabilities: ['brainstorm.idea', 'brainstorm.synthesis'] }],
    },
  }
  writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN: stand-in\n', { mode: 0o600 })
  write(worker)
  const goal = `SECRET goal\nFAKE ${JSON.stringify({ mode: 'hang', pids: join(attempts, 'pids') })}`
  const host = await serve()
  const { url } = await address(0)
  const own = (name: string, params: object): Promise<any> => request(socketPath(home), name, params)
  const run = async (project: string, key: string) =>
    (await own('work.submit', { workflow: 'brainstorm', project, topic: 'sowing', key, task: { title: `SECRET ${key}`, goal } })).work as string
  const answer = async (project: string, id: string) => {
    await own('todo.add', { project, id, title: 'SECRET title', when: 'now' })
    await own('todo.ask', { project, id, question: 'SECRET question?', recommend: 'SECRET' })
    await own('todo.answer', { project, id, answer: 'SECRET answer' })
  }
  const works = { a: await run('garden', 'a'), b: await run('garden', 'b'), c: await run('orchard', 'c'), old: await run('garden', 'old') }
  await own('work.cancel', { work: works.old })
  await answer('garden', 'old')

  const key = await client(t, home, ['--read-only'], [], ENTRY, '2026-07-28')
  const mcp = await client(t, home, [], [], ENTRY, '2026-07-28')
  type Poll = (params: object) => Promise<any>
  const at =
    (device: 'phone' | 'laptop'): Poll =>
    async (params) =>
      (await post(url, TOKENS[device], 'events/poll', params, undefined, '2026-07-28')).message
  const on =
    (session: typeof mcp): Poll =>
    (params) =>
      session.rpc('events/poll', params)
  const { a, b, c } = works
  const ways: [who: string, poll: Poll, push: (params: object) => Stream, answered: string[]][] = [
    ['stdio', on(mcp), mcp.stream, ['garden/hose', 'orchard/quince']],
    ['stdio, read-only', on(key), key.stream, []],
    ['HTTP, laptop', at('laptop'), (params) => streamAt(url, TOKENS.laptop, params), ['garden/hose']],
    ['HTTP, phone', at('phone'), (params) => streamAt(url, TOKENS.phone, params), []],
  ]
  const subscriptions = await Promise.all(
    ways.flatMap(([who, poll, push, answered]) =>
      (
        [
          ['work.ended', { work: a }, [a]],
          ['work.ended', { project: 'garden' }, [a, b]],
          ['work.ended', {}, [a, b, c]],
          ['question.answered', { project: 'garden' }, answered.filter((one) => one.startsWith('garden/'))],
          ['question.answered', {}, answered],
        ] as const
      ).map(async ([name, args, ids]) => {
        const params = { name, arguments: args }
        const what = `${who}, ${name} ${JSON.stringify(args)}`
        const { result, error } = await poll(params)
        assert.deepEqual([error, result.events], [undefined, []], what)
        const stream = push(params)
        await until(() => stream.messages().length > 0, `${what}: the stream is active`)
        return { what, name, ids, poll: (cursor: string) => poll({ ...params, cursor }), stream, cursor: result.cursor as string }
      }),
    ),
  )
  // The settings cannot be read while all of it happens: the Host refuses the device, and its subscriptions stay.
  writeFileSync(join(home, 'cordis.patch.yml'), '[')
  const told = (method: string) => (one: (typeof subscriptions)[number]) =>
    one.stream.messages().some((message) => message.method === `notifications/events/${method}`)
  const refused = subscriptions.filter(({ what }) => what.startsWith('HTTP, laptop'))
  await until(() => refused.every(told('error')), 'the streams of the device tell that the Host refuses')
  for (const work of [a, b, c]) await own('work.cancel', { work })
  await answer('garden', 'hose')
  await answer('orchard', 'quince')
  write(worker)
  /** A Work that runs ends only once its Worker stopped, so the order is not the one of the cancels. */
  const byId = (events: any[]) => events.toSorted((one, other) => (idOf(one) < idOf(other) ? -1 : 1))
  const pushed = (stream: Stream) =>
    stream
      .messages()
      .filter(({ method }) => method === 'notifications/events/event')
      .map(({ params }) => params)
  const idOf = ({ data }: any) => data.work ?? `${data.project}/${data.item}`
  await Promise.all(
    subscriptions.map(async (one) => {
      const { what, name, ids, poll, stream } = one
      await until(() => pushed(stream).length >= ids.length, `${what}: all is pushed`)
      const { events: given, cursor, truncated } = (await poll(one.cursor)).result
      const events = byId(given)
      assert.deepEqual([events.map(idOf), truncated], [ids.toSorted(), false], what)
      assert.deepEqual(
        byId(pushed(stream)).map(({ cursor: _cursor, _meta, ...event }) => event),
        events,
        `${what}: the same by push`,
      )
      for (const { eventId, timestamp, data } of events)
        assert.deepEqual(
          [eventId.startsWith(`${name}/`), data],
          name === 'work.ended'
            ? [true, { work: data.work, project: data.work === c ? 'orchard' : 'garden', status: 'cancelled', endedAt: timestamp }]
            : [true, { project: data.project, item: data.item, answeredAt: timestamp }],
        )
      assert.doesNotMatch(JSON.stringify([events, stream.messages()]), /SECRET/, what)
      one.cursor = cursor
    }),
  )
  // One Work ends after the last poll and before the Host that answers the next one started, and one on that Host; the server over HTTP is another one then.
  const last = await run('garden', 'last')
  await own('work.cancel', { work: last })
  assert.equal((await own('work.wait', { work: last, limit: 20 })).status, 'cancelled')
  const ended = new Promise((done) => host.once('exit', done))
  host.kill('SIGTERM')
  await ended
  await serve()
  const late = await run('garden', 'late')
  await own('work.cancel', { work: late })
  assert.equal((await own('work.wait', { work: late, limit: 20 })).status, 'cancelled')
  const next = await address(1)
  const again = subscriptions.find(({ what }) => what === 'HTTP, laptop, work.ended {"project":"garden"}')!
  const resumed = await post(
    next.url,
    TOKENS.laptop,
    'events/poll',
    { name: 'work.ended', arguments: { project: 'garden' }, cursor: again.cursor },
    undefined,
    '2026-07-28',
  )
  assert.deepEqual(resumed.message!.result.events.map(idOf), [last, late])
  const open = subscriptions.find(({ what }) => what === 'stdio, work.ended {"project":"garden"}')!
  await until(() => pushed(open.stream).length >= 4, 'the open session goes on')
  assert.deepEqual(pushed(open.stream).map(idOf).sort(), [a, b, last, late].sort())
})

test('a device is given a goal only of the Projects of its entry, in each operation that gives items and whichever Project the item is of; of another one it can set none, and no refusal or history tells it that there is one', {
  timeout: 300_000,
}, async (t) => {
  const { home, write, serve, address } = site(t, [entry('phone', 'read-only'), entry('laptop', 'submit', { notes: ['garden'] }), entry('watch', 'submit')])
  for (const project of ['garden', 'orchard']) {
    const directions = join(home, 'projects', project, 'research', 'directions')
    mkdirSync(directions, { recursive: true })
    for (const name of ['aim', 'next']) writeFileSync(join(directions, `${project}-${name}.yml`), 'title: T\nstate: approved\n')
    writeFileSync(join(directions, 'broken.yml'), 'title: "')
  }
  write()
  await serve()
  const { ask } = await address(0)
  const own = (name: string, params: object) => request(socketPath(home), name, params) as Promise<any>
  const through = (device: keyof typeof TOKENS) => async (name: string, params: object) =>
    JSON.parse(/^(?:data: )?(\{.*)$/m.exec((await ask(device, name.replace('.', '_'), params)).text)![1]!).result
  const [GARDEN_AIM, ORCHARD_AIM] = ['garden/garden-aim', 'orchard/orchard-aim']
  const rest = { title: 'T', when: 'now' }
  // Each item is of one Project, for a goal of the same or of the other.
  for (const project of ['garden', 'orchard']) {
    await own('todo.add', { project, id: 'g', ...rest, goal: GARDEN_AIM })
    await own('todo.add', { project, id: 'o', ...rest, goal: ORCHARD_AIM })
  }
  const answersOf = async (device: keyof typeof TOKENS, writes: boolean) => {
    const to = through(device)
    const answers = [await to('status', {})]
    for (const project of ['garden', 'orchard']) {
      answers.push(await to('todo.list', { project }))
      for (const id of ['g', 'o']) {
        answers.push(await to('todo.history', { project, id }))
        if (writes) answers.push(await to('todo.change', { project, id, note: device }))
      }
    }
    for (const answer of answers) assert.ok(answer.structuredContent, JSON.stringify(answer))
    return JSON.stringify(answers.map(({ structuredContent }) => structuredContent))
  }
  const laptop = await answersOf('laptop', true)
  // The list, the history and the change, for the item of each Project.
  assert.deepEqual([laptop.split(GARDEN_AIM).length - 1, /orchard-/.test(laptop)], [6, false])
  for (const [device, writes] of [
    ['watch', true],
    ['phone', false],
  ] as const)
    assert.doesNotMatch(await answersOf(device, writes), /goal|-aim/, device)

  // One that is there, one that is not, one whose file is broken and one of a Project that is not there are refused in the same words.
  const to = through('laptop')
  const refused = async (goal: string, name = 'todo.change', params: object = { id: 'o' }) => {
    const answer = await to(name, { project: 'orchard', ...params, goal })
    assert.ok(answer.isError, JSON.stringify(answer))
    return answer.content[0].text as string
  }
  const said = await refused(ORCHARD_AIM)
  assert.match(said, /^refused: goal: /)
  assert.doesNotMatch(said, /orchard/)
  for (const goal of ['orchard/orchard-next', 'orchard/nowhere', 'orchard/broken', 'unknown/aim'])
    for (const [name, params] of [
      ['todo.change', { id: 'o' }],
      ['todo.add', { id: 'new', ...rest }],
    ] as const)
      assert.equal(await refused(goal, name, params), said, `${name} ${goal}`)

  // Its empty value takes away none that it was not told of. What it does not see leaves no mark in a history.
  const goalOf = async (id: string) => (await own('todo.list', { project: 'orchard' })).items.find((one: { id: string }) => one.id === id).goal
  await to('todo.change', { project: 'orchard', id: 'o', goal: '' })
  assert.equal(await goalOf('o'), ORCHARD_AIM)
  await own('todo.change', { project: 'orchard', id: 'o', goal: 'orchard/orchard-next' })
  await own('todo.change', { project: 'orchard', id: 'o', goal: '' })
  const changes = async () =>
    (await to('todo.history', { project: 'orchard', id: 'o' })).structuredContent.changes.map(({ at: _at, machine: _machine, ...one }: any) => one)
  const added = [{ set: rest, after: 'g' }, { set: { note: 'laptop' } }, { set: { note: 'watch' } }]
  assert.deepEqual(await changes(), added)
  // Of its own Project one that is not there, or could not be read, is refused as for a client of the Host, and changes nothing.
  for (const [goal, why] of [
    ['garden/nowhere', /^not_found: goal: .*no direction nowhere.*direction\.list/],
    ['garden/broken', /^refused: goal: .*not known: research\/directions\/broken\.yml/],
  ] as const) {
    assert.match(await refused(goal), why)
    assert.match(await refused(goal, 'todo.add', { id: 'new', ...rest }), why)
  }
  const { items } = await own('todo.list', { project: 'orchard' })
  assert.deepEqual([await changes(), items.map(({ id }: { id: string }) => id)], [added, ['g', 'o']])
  // Of its own Project it sets one, which is then replaced by one that it does not see and, with a move, by another; set again, it is told anew once the item was removed.
  assert.equal((await to('todo.change', { project: 'orchard', id: 'o', goal: GARDEN_AIM })).structuredContent.item.goal, GARDEN_AIM)
  await own('todo.change', { project: 'orchard', id: 'o', goal: ORCHARD_AIM })
  await own('todo.change', { project: 'orchard', id: 'o', goal: 'orchard/orchard-next', before: 'g' })
  await own('todo.change', { project: 'orchard', id: 'o', goal: GARDEN_AIM })
  await own('todo.change', { project: 'orchard', id: 'o', remove: true })
  await own('todo.add', { project: 'orchard', id: 'o', ...rest, goal: GARDEN_AIM })
  assert.deepEqual(await changes(), [
    ...added,
    { set: { goal: GARDEN_AIM } },
    { set: { goal: '' } },
    { first: true },
    { set: { goal: GARDEN_AIM } },
    { removed: true },
    { set: { ...rest, goal: GARDEN_AIM }, after: 'g' },
  ])
  await to('todo.change', { project: 'orchard', id: 'o', goal: '' })
  assert.equal(await goalOf('o'), undefined)
})

test('the notes of a Project end with the settings: at the next request of a connection that is open', { timeout: 300_000 }, async (t) => {
  const laptop = entry('laptop', 'submit', { notes: ['garden'] })
  const { home, row, write, serve } = site(t, [laptop])
  mkdirSync(join(home, 'projects', 'garden'), { recursive: true })
  const note = join(home, 'projects', 'garden', 'coordinator.md')
  writeFileSync(note, GARDEN)
  write()
  await serve()
  // One connection for the whole test, as the settings change under it.
  const socket = connect(socketPath(home)).setEncoding('utf8')
  t.after(() => socket.destroy())
  let got = ''
  socket.on('data', (text) => (got += text))
  let sent = 0
  const asked = async (method: string, params: object) => {
    socket.write(`${JSON.stringify({ id: ++sent, method, params, machine: 'laptop' })}\n`)
    const line = await until(() => got.split('\n').slice(0, -1)[sent - 1], `the answer ${sent}`)
    const { result, error } = JSON.parse(line) as { result?: object; error?: { message: string } }
    return error?.message ?? Object.keys(result!)[0]!
  }
  const both = async () => [
    await asked('notes.show', { project: 'garden' }),
    await asked('notes.add', { project: 'garden', by: 'session', from: 'X', text: 'T' }),
  ]
  const given = ['project', 'project']
  const machines = { id: 'machines', config: { names: ['laptop'] } }
  const refused = (why: RegExp, answers: string[]) => answers.forEach((answer) => assert.match(answer, why))
  const NOT_GIVEN =
    /^a session on another machine may not ask for notes\.(?:show|add) of this Project: the operator's settings do not give it to the device laptop$/
  const change = (devices: object[], ...others: object[]) => {
    row.config = { ...row.config, devices }
    write(...others)
  }
  assert.deepEqual(await both(), given)
  const kept = readFileSync(note, 'utf8')
  for (const [what, devices, others, why] of [
    ['another Project in its place', [{ ...laptop, notes: ['orchard'] }], [], NOT_GIVEN],
    ['no list', [entry('laptop', 'submit')], [], NOT_GIVEN],
    ['the entry taken out', [], [], /do not list the machine laptop/],
    ['its last day over', [{ ...laptop, until: '2026-01-01' }], [], /do not list the machine laptop/],
    // An SSH key that submits: the row `machines` lets it in, and gives it no notes.
    ['only the row machines', [], [machines], NOT_GIVEN],
    ['the row machines, and an entry whose last day is over', [{ ...laptop, until: '2026-01-01' }], [machines], NOT_GIVEN],
    ['a list that does not fit', [{ ...laptop, notes: 'garden' }], [], /settings of this Host cannot be read/],
  ] as const) {
    change([...devices], ...others)
    refused(why, await both())
    assert.equal(readFileSync(note, 'utf8'), kept, what)
    change([laptop])
    assert.deepEqual(await both(), given, `${what}, put back`)
  }
})

test('a device of either mode gets each common skill over HTTP from the Skills extension, with its bytes and its digest, and the same text and the pages that a skill names from skill_read, as the command line does; no file of the Host home is given', {
  timeout: 300_000,
}, async (t) => {
  const { home, write, serve, address } = site(t, [entry('phone', 'read-only'), entry('laptop', 'submit')])
  write()
  await serve()
  const login = join(home, '.credentials.yaml')
  writeFileSync(login, 'an invented login', { mode: 0o600 })
  const { url } = await address(0)
  const repository = resolve(import.meta.dirname, '..', '..', '..')
  const common = {
    intent: 'packages/mcp/skills/intent/SKILL.md',
    system: 'packages/mcp/skills/system/SKILL.md',
    test: '.agents/skills/test/SKILL.md',
    verify: '.agents/skills/verify/SKILL.md',
  }
  for (const device of ['phone', 'laptop'] as const) {
    const ask = async (method: string, params?: object) => (await post(url, TOKENS[device], method, params, undefined, '2026-07-28')).message!
    const { skills } = (await ask('skills/list')).result
    assert.deepEqual(
      skills.map(({ uri }: { uri: string }) => uri).sort(),
      Object.keys(common).map((name) => `skill://${name}/SKILL.md`),
      device,
    )
    const read = async (args: object) => (await ask('tools/call', { name: 'skill_read', arguments: args })).result
    const { pages } = (await read({})).structuredContent
    for (const [name, path] of Object.entries(common)) {
      const uri = `skill://${name}/SKILL.md`
      const file = readFileSync(join(repository, path))
      const entry = skills.find((skill: { uri: string }) => skill.uri === uri)
      assert.deepEqual(entry.resources, [{ uri, digest: `sha256:${createHash('sha256').update(file).digest('hex')}`, size: file.length }])
      assert.equal((await ask('resources/read', { uri })).result.contents[0].text, file.toString())
      assert.deepEqual((await read({ page: name })).structuredContent, { pages: [{ path, text: file.toString() }] })
      const { description } = entry.frontmatter
      assert.deepEqual(
        pages.filter((page: { name: string }) => page.name === name),
        [{ name, path, description }],
      )
    }
    assert.equal(pages.length, 4)
    const page = 'docs/operations/write-a-task.md'
    assert.equal((await read({ page })).structuredContent.pages[0].text, readFileSync(join(repository, page), 'utf8'))
    for (const outside of [`docs/../${relative(repository, login)}`, login, '.credentials.yaml']) {
      const refused = await read({ page: outside })
      assert.equal(refused.isError, true, `${outside}: ${refused.content[0].text}`)
      assert.match(refused.content[0].text, /^refused: page: give the name of a common skill/)
    }
  }
  const cli = resolve(repository, 'packages/cli/bin/system.ts')
  const { stdout } = await promisify(execFile)(process.execPath, [cli, 'skill', 'read', '--page', 'verify'], { env: { ...process.env, SYSTEM_HOME: home } })
  assert.equal(JSON.parse(stdout).pages[0].text, readFileSync(join(repository, common.verify), 'utf8'))
})
