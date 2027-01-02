/** The operation `skill.read` on a release of its own in a temporary Host home: what it gives, and what it never reads. */
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ApiError, operations } from '@system/api'
import { readSkill } from '../src/skills.ts'

const REPOSITORY = resolve(import.meta.dirname, '..', '..', '..')
const COMMON: Record<string, string> = {
  intent: 'packages/mcp/skills/intent/SKILL.md',
  system: 'packages/mcp/skills/system/SKILL.md',
  test: '.agents/skills/test/SKILL.md',
  verify: '.agents/skills/verify/SKILL.md',
}

/** A home with a login file, and in it a release with the common skills and `files`. */
function release(t: TestContext, files: Record<string, string> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'system-skills-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const root = join(home, 'releases', 'one')
  for (const path of [...Object.values(COMMON), 'packages/work/workflows/development.yml'])
    cpSync(join(REPOSITORY, path), join(root, path), { recursive: true })
  const write = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  for (const [path, text] of Object.entries(files)) write(join(root, path), text)
  write(join(home, '.credentials.yaml'), 'a secret')
  write(join(home, 'projects', 'garden', 'memory.md'), 'a secret')
  return { home, root }
}

test('without a page the common skills are listed with their paths and descriptions; a skill is read by its name, and a page by its path', async (t) => {
  const { root } = release(t, { 'docs/operations/a.md': '# A\n', 'docs/verify.md': 'no skill' })
  const { pages, ...rest } = await readSkill(root, {})
  assert.deepEqual(rest, {}, 'nothing of skills that cannot be read')
  assert.deepEqual(Object.fromEntries(pages.map(({ name, path }) => [name, path])), COMMON)
  for (const { name, description, text } of pages) {
    assert.ok(readFileSync(join(root, COMMON[name!]!), 'utf8').includes(`\ndescription: ${description}\n---\n`), name)
    assert.equal(text, undefined, 'a list has no texts')
  }
  for (const [name, path] of Object.entries(COMMON)) {
    const text = readFileSync(join(REPOSITORY, path), 'utf8')
    assert.deepEqual(await readSkill(root, { page: name }), { pages: [{ path, text }] })
    assert.deepEqual(await readSkill(root, { page: path }), { pages: [{ path, text }] })
  }
  assert.deepEqual(await readSkill(root, { page: 'docs/operations/a.md' }), { pages: [{ path: 'docs/operations/a.md', text: '# A\n' }] })
})

test('without a page a common skill that is missing or malformed is named with the reason, and the others are listed', async (t) => {
  const named = /^name: .*\n/m
  for (const [skill, harm, reason] of [
    ['verify', (file) => rmSync(dirname(file), { recursive: true }), /^this release has no page \.agents\/skills\/verify\/SKILL\.md$/],
    ['intent', (file) => rmSync(file), /^this release has no page packages\/mcp\/skills\/intent\/SKILL\.md$/],
    ['system', (file) => writeFileSync(file, '# Use System\n\n---\ndescription: of the text\n---\n'), /^it does not begin with a header$/],
    ['system', (file) => writeFileSync(file, '---\nname: system\n'), /^it does not begin with a header$/],
    ['test', (file) => writeFileSync(file, '---\nname: test\n---\n'), /^its header has no description$/],
    ['test', (file) => writeFileSync(file, '---\n---\n'), /^its header has no description$/],
    ['test', (file) => writeFileSync(file, readFileSync(file, 'utf8').replace(named, '')), /^its header has no name$/],
    ['verify', (file) => writeFileSync(file, readFileSync(file, 'utf8').replace(named, 'name: test\n')), /^its header has the name test$/],
    ['test', (file) => writeFileSync(file, readFileSync(file, 'utf8').replace(named, '$&a: [\n')), /^its header is no YAML: [^\n]+$/],
  ] as [string, (file: string) => void, RegExp][]) {
    const { root } = release(t)
    harm(join(root, COMMON[skill]!))
    const given = await readSkill(root, {})
    assert.ok(operations['skill.read'].result.safeParse(given).success, JSON.stringify(given))
    const { pages, unreadable } = given
    assert.deepEqual(
      pages.map(({ name }) => name).sort(),
      Object.keys(COMMON).filter((name) => name !== skill),
    )
    assert.ok(
      pages.every(({ description }) => description),
      'each with its description',
    )
    assert.deepEqual(
      unreadable?.map(({ name, path }) => [name, path]),
      [[skill, COMMON[skill]]],
    )
    assert.match(unreadable![0]!.reason, reason)
  }
})

test('a path that leaves the release, by `..`, from the root or by a link, or that names no Markdown file of its documents is refused with what is allowed, and a page that is not there is said to be missing', async (t) => {
  const { home, root } = release(t, {
    'AGENTS.md': 'not under a directory that is allowed',
    'docs/a.md': '# A\n',
    'docs/settings.yaml': 'no Markdown',
    'packages/api/node_modules/zod/README.md': 'not of the repository',
    'packages/a.md/a.ts': 'code',
  })
  const secret = join(home, '.credentials.yaml')
  symlinkSync(secret, join(root, 'docs', 'login.md'))
  symlinkSync(join(home, 'projects', 'garden'), join(root, 'docs', 'garden'))
  symlinkSync('a.md', join(root, 'docs', 'inside.md'))
  const answer = (page: string) =>
    readSkill(root, { page }).then(
      (given) => assert.fail(`${page}: ${JSON.stringify(given)}`),
      (error: unknown) => (assert.ok(error instanceof ApiError, `${page}: ${String(error)}`), error),
    )
  for (const page of [
    '',
    'docs',
    '..',
    '../../.credentials.yaml',
    '.credentials.yaml',
    'docs/../../../.credentials.yaml',
    'docs/../../../projects/garden/memory.md',
    'docs/../docs/a.md',
    './docs/a.md',
    'docs//a.md',
    'docs/a.md\0',
    'docs\\..\\a.md',
    secret,
    join(root, 'docs/a.md'),
    '~/.system/current/docs/a.md',
    'docs/login.md',
    'docs/garden/memory.md',
    'docs/inside.md',
    'docs/settings.yaml',
    'AGENTS.md',
    'packages/work/workflows/development.yml',
    'packages/api/node_modules/zod/README.md',
  ]) {
    const error = await answer(page)
    assert.equal(error.code, 'refused', page)
    assert.match(
      error.message,
      /a common skill \(.*\bverify\b.*\).*Markdown file under docs\/, packages\/ or \.agents\/, without \.\. and through no link/,
      page,
    )
  }
  for (const page of ['docs/gone.md', 'docs/a.md/b.md', 'packages/a.md', `docs/${'x'.repeat(5_000)}.md`])
    assert.equal((await answer(page)).code, 'not_found', page)
})

test('each common skill of this repository can be read, and each page that the skills system and intent name by a path', async () => {
  assert.deepEqual((await readSkill(REPOSITORY, {})).unreadable, undefined)
  let named = 0
  for (const skill of ['system', 'intent']) {
    const { text = '' } = (await readSkill(REPOSITORY, { page: skill })).pages[0]!
    for (const [, page] of text.matchAll(/`((?:docs|packages|\.agents)\/[^`\s]+)`/g)) {
      assert.ok((await readSkill(REPOSITORY, { page: page! })).pages[0]!.text, page)
      named++
    }
  }
  assert.ok(named > 10, String(named))
})
