/**
 * A condition of the UI engine reads the page as it is and never waits (webread-1): an element that is gone between the engine
 * finding it and reading it (the page went to its sign-in) reads as not found, not as Playwright's own 30 s `TimeoutError`.
 * A real tab of the shared Chrome; the test removes the element through the seam `tryResolve`, so no timing is involved. `test:web`.
 */
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { UiEngine } from '../src/driver/ui-ops/engine.ts'
import { loadUiMap } from '../src/driver/ui-ops/map.ts'
import { skipHeaded } from '../../testing/support/headed.ts'
import { page, release } from '../../testing/support/shared-chrome.ts'

const MAP = `
schema: ui-map@1.12
provider: test-site
uiRevision: '2026-12-08'
locales: [en]
elements:
  box:
    candidates: [{ css: '#box' }]
states:
  box.ready: { attr: { of: box, name: data-ready, equals: 'yes' } }
  box.stable: { stableTextMs: 100, of: box }
  box.unmarked: { attr: { of: box, name: data-missing, present: false } }
`

const opened: Array<() => Promise<unknown>> = []
after(async () => {
  for (const close of opened) await close()
})

/** An engine on a tab with `#box`, whose `tryResolve` removes the box right after it found it. */
async function engineThatLosesTheBox(loses = true) {
  const tab = await page()
  await tab.setContent('<div id="box" data-ready="yes">text</div>')
  const engine = new UiEngine(tab, loadUiMap(MAP))
  opened.push(
    async () => engine.dispose(),
    () => release(tab),
  )
  if (!loses) return engine
  const inner = engine as unknown as { tryResolve(id: string): Promise<unknown> }
  const resolve = inner.tryResolve.bind(engine)
  inner.tryResolve = async (id) => {
    const found = await resolve(id)
    await tab.evaluate(() => document.getElementById('box')?.remove())
    return found
  }
  return engine
}

test('an attr condition whose element is gone before it is read is false, at once', { skip: skipHeaded, timeout: 20_000 }, async () => {
  assert.equal(await (await engineThatLosesTheBox()).state('box.ready'), false)
})

test('a stableTextMs condition whose element is gone before it is read is not stable, at once', { skip: skipHeaded, timeout: 20_000 }, async () => {
  assert.equal(await (await engineThatLosesTheBox()).state('box.stable'), false)
})

test('an attr condition on an element that stays is true', { skip: skipHeaded, timeout: 20_000 }, async () => {
  assert.equal(await (await engineThatLosesTheBox(false)).state('box.ready'), true)
})

test('an attr condition with present: false on an element without the attribute is true', { skip: skipHeaded, timeout: 20_000 }, async () => {
  assert.equal(await (await engineThatLosesTheBox(false)).state('box.unmarked'), true)
})

test('a stableTextMs condition on an element that stays becomes true', { skip: skipHeaded, timeout: 20_000 }, async () => {
  const engine = await engineThatLosesTheBox(false)
  // The first read holds the text; ask again until it has been held long enough (no fixed sleep).
  while (!(await engine.state('box.stable'))) await new Promise((resolve) => setImmediate(resolve))
})
