/**
 * The Account's browser session (session.ts) on a real Chrome: tabs of one Chrome on a display of its own, a popup
 * closed without touching the tabs, nothing left running after the last tab, and a Chrome that dies under its tabs.
 * The session's logic on a stand-in is in session.unit.test.ts.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { processAlive } from '@system/attempt'
import { TIMEOUT_DEFAULTS } from '../src/config.ts'
import { startXvfb, type Display } from '../src/display.ts'
import { killChrome, profileLockPid } from '../src/launch.ts'
import { BrowserSession } from '../src/session.ts'
import { CHROME, skipHeaded } from '../../testing/support/headed.ts'
import { realSubprocess } from '../../testing/support/process.ts'

const root = mkdtempSync(join(tmpdir(), 'system-session-'))
after(() => rmSync(root, { recursive: true, force: true }))
let count = 0
/** A session on a new profile; `displays` are the Xvfbs it started. */
function session() {
  const profileDir = join(root, `profile-${count++}`)
  const displays: Display[] = []
  const made = new BrowserSession({
    web: { profileDir, executablePath: CHROME, timeouts: { ...TIMEOUT_DEFAULTS } },
    subprocess: realSubprocess(),
    display: async () => {
      const display = await startXvfb(realSubprocess())
      displays.push(display)
      return display
    },
  })
  return { session: made, profileDir, displays }
}
const eventually = async (what: () => boolean | Promise<boolean>, message: string) => {
  for (let i = 0; i < 200; i++) {
    if (await what()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail(message)
}

test('three tabs of one Account are one Chrome on a display that is not the Host’s; a popup is closed and the tabs stay; nothing runs after the last tab', {
  skip: skipHeaded,
}, async (t) => {
  const was = { DISPLAY: process.env.DISPLAY, WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY }
  // A desktop Host: an X display and a Wayland compositor of its own.
  process.env.DISPLAY = ':0'
  process.env.WAYLAND_DISPLAY = 'wayland-of-the-host'
  try {
    const { session: s, profileDir, displays } = session()
    const tabs = await Promise.all([s.tab(), s.tab(), s.tab()])
    // A failed assertion must not leave the Chrome running.
    t.after(() => Promise.all(tabs.map((tab) => tab.release())))
    assert.equal(displays.length, 1)
    assert.notEqual(displays[0]!.display, ':0')
    const chrome = profileLockPid(profileDir)!
    assert.ok(processAlive(chrome))
    // Invisible on a Wayland desktop too: Chrome is told to be an X client, so it opens on the private display and never on the compositor.
    // (Chrome rewrites its own environment area and joins its command line with spaces, so the line is searched as one text.)
    assert.ok(readFileSync(`/proc/${chrome}/cmdline`, 'utf8').includes('--ozone-platform=x11'))
    // Each tab is a page of its own that the session did not take for a foreign one, and they do not share what is typed.
    for (const [i, tab] of tabs.entries()) {
      await tab.page.setContent(`<textarea></textarea>`)
      await tab.page.locator('textarea').fill(`text of tab ${i}`)
    }
    for (const [i, tab] of tabs.entries()) {
      tab.check()
      assert.equal(await tab.page.locator('textarea').inputValue(), `text of tab ${i}`)
      assert.equal(await tab.page.evaluate(() => document.visibilityState), 'visible')
    }
    assert.equal(tabs[0]!.facts().closedLate, 0)
    await tabs[1]!.page.evaluate(() => {
      window.open('about:blank')
    })
    await eventually(() => tabs[0]!.facts().closedLate === 1, 'the popup was not closed')
    for (const tab of tabs) tab.check()
    assert.equal(await tabs[1]!.page.locator('textarea').inputValue(), 'text of tab 1')
    await tabs[0]!.release()
    await tabs[1]!.release()
    assert.ok(processAlive(chrome), 'Chrome stays while a tab is open')
    assert.equal(await tabs[2]!.page.locator('textarea').inputValue(), 'text of tab 2')
    assert.equal(await tabs[2]!.release(), undefined)
    assert.equal(processAlive(chrome), false)
    assert.equal(processAlive(displays[0]!.pid), false)
    assert.equal(s.foreignHolder(), undefined)
  } finally {
    for (const [key, value] of Object.entries(was)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('a Chrome that dies under two tabs fails both, and the next tab is a new Chrome on a new display', { skip: skipHeaded }, async () => {
  const { session: s, profileDir, displays } = session()
  const [a, b] = await Promise.all([s.tab(), s.tab()])
  const first = profileLockPid(profileDir)!
  killChrome(first)
  await eventually(() => {
    try {
      a.check()
      return false
    } catch {
      return true
    }
  }, 'the tabs did not see the browser end')
  assert.throws(() => b.check(), /browser ended/)
  const c = await s.tab()
  const second = profileLockPid(profileDir)!
  assert.notEqual(second, first)
  await c.page.setContent('<p>alive</p>')
  await Promise.all([a.release(), b.release()])
  c.check()
  assert.ok(processAlive(second), 'the old tabs’ release does not end the new Chrome')
  await c.release()
  assert.equal(processAlive(second), false)
  assert.equal(displays.length, 2)
  assert.ok(displays.every((display) => !processAlive(display.pid)))
})
