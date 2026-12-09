/**
 * The map's bindings for the generic Procedures and the Site registry, checked at load, before any browser opens. No Chrome
 * here; the Procedures on a page are in conformance.test.ts.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import { bindings, bindingProblems, bindsModel, bindsPower, atOrigin } from '../src/driver/procedures.ts'
import { webDefaults } from '../src/config.ts'
import { loadUiMap } from '../src/driver/ui-ops/map.ts'
import { loadSites, shippedSite } from '../src/sites.ts'
import { POWER_MAP } from './chatgpt-site.ts'

const MAP = `
schema: ui-map@1.10
provider: test-site
uiRevision: '2026-11-08'
locales: [en]
site:
  origin: 'https://chat.example'
answer: { turn: turn.assistant, userTurn: turn.user }
elements:
  composer.input: { candidates: [{ css: 'textarea' }] }
  turn.assistant: { cardinality: many, candidates: [{ css: '.a' }] }
  turn.user: { cardinality: many, candidates: [{ css: '.u' }] }
actions:
  composer.clear: { do: clearText, target: composer.input, verify: { visible: composer.input }, sideEffect: reversible }
  composer.insert: { do: pasteText, target: composer.input, verify: { visible: composer.input }, sideEffect: none }
  composer.send: { do: click, target: composer.input, verify: { countIncreased: turn.user }, sideEffect: irreversible }
states:
  auth.signed-in: { visible: composer.input }
`
/** `MAP` with a section of bindings written into it. */
const withSection = (section: string): string => MAP.replace('elements:', () => `${section}\nelements:`)

describe('the bindings of a map', () => {
  it('lists a binding by its dotted role, with its kind, id and whether the map defines it', () => {
    const list = bindings(loadUiMap(MAP))
    assert.deepEqual(
      list.find((b) => b.role === 'composer.send'),
      {
        role: 'composer.send',
        kind: 'action',
        id: 'composer.send',
        required: true,
        bound: true,
      },
    )
    assert.deepEqual(
      list.find((b) => b.role === 'answer.turn'),
      {
        role: 'answer.turn',
        kind: 'element',
        id: 'turn.assistant',
        required: true,
        bound: true,
      },
    )
    assert.deepEqual(
      list.find((b) => b.role === 'model.open'),
      {
        role: 'model.open',
        kind: 'action',
        id: 'model.open',
        required: false,
        bound: false,
      },
    )
  })

  it('a key the file leaves out is the conventional id, and one it names is that id', () => {
    const map = loadUiMap(
      MAP.replace('composer.send:', 'composer.go:')
        .replace('composer.clear:', 'composer.wipe:')
        .replace('elements:', 'composer: { send: composer.go }\nelements:'),
    )
    assert.equal(map.composer.send, 'composer.go')
    assert.equal(map.composer.clear, 'composer.clear')
    assert.equal(map.auth.signedIn, 'auth.signed-in')
    assert.equal(map.model.showModels, 'model.show-models')
    assert.deepEqual(bindingProblems(map), ['composer.clear: action composer.clear is not defined'])
  })

  it('refuses a binding the file names that the map does not define, naming it, even where the Procedures could do without it', () => {
    assert.throws(() => loadUiMap(withSection('model: { menu: model.nowhere }')), /model\.menu: unknown element model\.nowhere/)
    assert.throws(() => loadUiMap(withSection('auth: { challenge: auth.nowhere }')), /auth\.challenge: unknown state auth\.nowhere/)
  })

  it('names a required binding the map lacks before a browser opens', () => {
    const lacking = bindingProblems(loadUiMap(MAP.replace('answer: { turn: turn.assistant, userTurn: turn.user }\n', '').replace(/  composer\.send:.*\n/, '')))
    assert.ok(lacking.some((p) => p.startsWith('answer.turn')))
    assert.ok(lacking.some((p) => p.startsWith('composer.send')))
  })

  // What ships must start: a shipped map that does not load or bind stops every Account of the row.
  it('every shipped map loads and binds what the Procedures require', () => {
    const { sites, problems } = loadSites()
    assert.deepEqual([...problems], [])
    for (const site of sites.values()) assert.deepEqual(bindingProblems(site.map), [], site.id)
    // Gemini's menu is itself the list, so it has no `showModels` and still has its model chosen by name.
    assert.equal(bindsModel(shippedSite('gemini').map), true)
    assert.equal(bindsPower(shippedSite('gemini').map), false)
  })

  // Gemini shows its page in the Account's language; the map's names are English, so its home is opened in English.
  it("an Account's default URL is the Site's home: its origin, `homePath` and `homeQuery`", () => {
    assert.equal(webDefaults('/p', shippedSite('chatgpt').map).url, 'https://chatgpt.com/')
    assert.equal(webDefaults('/p', shippedSite('gemini').map).url, 'https://gemini.google.com/app?hl=en')
  })

  it('a map binds a model menu with open, close, menu, option and selected; showModels only when the list is a second view', () => {
    assert.equal(bindsModel(loadUiMap(MAP)), false)
    const chatgpt = shippedSite('chatgpt').map
    assert.equal(bindsModel(chatgpt), true)
    const { [chatgpt.model.option]: __, ...elements } = chatgpt.elements
    assert.equal(bindsModel({ ...chatgpt, elements }), false)
    // ChatGPT's menu is itself the list since 2026-12-09: no `showModels` and no Power control. A map that binds them (N-1) still does.
    assert.equal(chatgpt.actions[chatgpt.model.showModels], undefined)
    assert.equal(bindsPower(chatgpt), false)
    assert.equal(bindsModel(POWER_MAP), true)
    assert.equal(bindsPower(POWER_MAP), true)
    const { [POWER_MAP.model.showModels]: _, ...actions } = POWER_MAP.actions
    assert.equal(bindsModel({ ...POWER_MAP, actions }), true)
  })
})

describe('whether a page is at the Site', () => {
  it('compares origins, not the start of a string', () => {
    assert.equal(atOrigin('https://chatgpt.com/c/1', 'https://chatgpt.com'), true)
    assert.equal(atOrigin('https://chatgpt.com.evil.example/', 'https://chatgpt.com'), false)
    assert.equal(atOrigin('https://chatgpt.com:8443/', 'https://chatgpt.com'), false)
    assert.equal(atOrigin('about:blank', 'https://chatgpt.com'), false)
    assert.equal(atOrigin('not a url', 'https://chatgpt.com'), false)
  })
})

describe('the Site registry', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sites-'))
  after(() => rmSync(dir, { recursive: true, force: true }))
  /** A fresh directory holding the given files (the registry keeps what it read by path). */
  const dirWith = (name: string, files: Record<string, string>): string => {
    const at = join(dir, name)
    mkdirSync(at)
    for (const [file, text] of Object.entries(files)) writeFileSync(join(at, file), text)
    return at
  }

  it('a broken file is a problem of its own Site only; the others load', () => {
    const shipped = dirWith('shipped-a', { 'alpha.ui.yaml': MAP })
    const extra = dirWith('extra-a', { 'beta.ui.yaml': 'not: a map\n' })
    const { sites, problems } = loadSites([join(extra, 'beta.ui.yaml')], shipped)
    assert.deepEqual([...sites.keys()], ['alpha'])
    assert.deepEqual([...problems.keys()], ['beta'])
  })

  it('a listed file with a shipped Site id replaces it', () => {
    const shipped = dirWith('shipped-b', { 'alpha.ui.yaml': MAP })
    const extra = dirWith('extra-b', {
      'alpha.ui.yaml': MAP.replace('test-site', 'replaced'),
    })
    const { sites } = loadSites([join(extra, 'alpha.ui.yaml')], shipped)
    assert.equal(sites.get('alpha')!.map.provider, 'replaced')
  })

  it('a file not named <site>.ui.yaml is a problem', () => {
    const shipped = dirWith('shipped-c', { 'alpha.ui.yaml': MAP })
    const extra = dirWith('extra-c', { 'map.yaml': MAP })
    const file = join(extra, 'map.yaml')
    const { sites, problems } = loadSites([file], shipped)
    assert.deepEqual([...sites.keys()], ['alpha'])
    assert.ok(problems.has(file))
  })

  it('a map that names a binding it does not define is a problem of its Site, naming the binding', () => {
    const shipped = dirWith('shipped-d', {
      'alpha.ui.yaml': withSection('composer: { send: composer.nowhere }'),
    })
    const { sites, problems } = loadSites([], shipped)
    assert.equal(sites.size, 0)
    assert.match(problems.get('alpha')!, /composer\.send/)
  })
})
