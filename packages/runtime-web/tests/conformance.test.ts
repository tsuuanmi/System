/**
 * The Procedure contract (conformance.ts) on three Sites, each a map and a fake page: the invented hostile Site
 * (fake-other.ts, fake-other.ui.yaml), and ChatGPT's and Gemini's shipped maps, each on its fake page. Headed Chrome on a private Xvfb; no network.
 * Belongs to `test:web`.
 */
import { readFileSync } from 'node:fs'
import { after } from 'node:test'
import { skipHeaded } from '../../testing/support/headed.ts'
import { page, release } from '../../testing/support/shared-chrome.ts'
import { loadUiMap } from '../src/driver/ui-ops/map.ts'
import { conformance, type Fixture, type Scenario } from './conformance.ts'
import { FakeChatGpt } from './fake-chatgpt.ts'
import { FakeGemini } from './fake-gemini.ts'
import { FakeOther } from './fake-other.ts'
import { shippedSite } from '../src/sites.ts'
import { MAP, POWER_MAP } from './chatgpt-site.ts'

const skip = skipHeaded
const opened: Array<() => Promise<unknown>> = []
after(async () => {
  for (const close of opened) await close()
})

const env = { skip, page, release }

const other: Fixture = {
  name: 'fake-other (hostile)',
  map: loadUiMap(readFileSync(new URL('./fake-other.ui.yaml', import.meta.url), 'utf8')),
  shows: { model: 'Nova', power: null },
  models: ['Nova', 'Quill', 'Basalt'],
  async start(scenario: Scenario) {
    const fake = new FakeOther({
      ...(scenario.slow ? { thinkMs: 1500 } : {}),
      signedIn: !scenario.signedOut,
      challenge: scenario.challenge ?? false,
      challengeWithApp: scenario.challengeWithApp ?? false,
      errorWithApp: scenario.errorWithApp ?? false,
      failAnswer: scenario.siteError ?? false,
      dropSend: scenario.loseSend ?? false,
      ...(scenario.attachChip ? { attachOver: 100 } : {}),
      ...(scenario.plainBlocks ? { plainBlocks: true } : {}),
      ...(scenario.answer ? { answer: scenario.answer } : {}),
      modelsInMenu: scenario.modelsInMenu ?? false,
      ...(scenario.tip ? { tip: scenario.tip } : {}),
    })
    await fake.start()
    opened.push(() => fake.stop())
    return { origin: fake.origin, stop: () => fake.stop(), sent: () => fake.sent.length, models: () => fake.models }
  },
}

/** The fake ChatGPT's page for a scenario, with the Chat menu of 2026-12-09 or (`powerMenu`) the older one with the Power slider. */
async function startChatgpt(scenario: Scenario, powerMenu: boolean) {
  const fake = new FakeChatGpt({
    powerMenu,
    thinkMs: scenario.slow ? 1500 : 300,
    menuOpen: scenario.menuOpen ?? false,
    powerStuck: scenario.powerStuck ?? false,
    copied: (markdown) => markdown,
    codeWidget: !scenario.plainBlocks,
    signedIn: !scenario.signedOut,
    captcha: scenario.challenge ?? false,
    challengeShown: scenario.challengeWithApp ?? false,
    loadFailure: scenario.siteError ?? false,
    dropSend: scenario.loseSend ?? false,
    ...(scenario.attachChip ? { attachOver: 100, attachAddingMs: 300 } : {}),
    chatToggleBroken: scenario.forbiddenMode ?? false,
    ...(scenario.workComposer ? { startOnWork: false, workComposer: true } : {}),
    modeSwitch: !scenario.noModeSwitch,
    ...(scenario.noModeSwitch ? { startOnWork: false } : {}),
    ...(scenario.answer ? { answer: scenario.answer } : {}),
  })
  await fake.start()
  opened.push(() => fake.stop())
  return { origin: fake.origin, stop: () => fake.stop(), sent: () => fake.sent.length, models: () => fake.sent.map((sent) => sent.model) }
}

const noOverlays = 'the fake ChatGPT puts nothing over its page, and its map has no `overlays`'
const chatgpt: Fixture = {
  name: 'chatgpt-web',
  map: MAP,
  shows: { model: 'Latest', power: null },
  models: ['Latest', 'GPT-6', 'GPT-5.6 Sol', 'GPT-5.5'],
  unsupported: {
    'error page beside the app': 'the fake ChatGPT shows its error page only in place of the app, as its map defines the state',
    'tip over the page': noOverlays,
    'tip under the click': noOverlays,
    'tip under the send': noOverlays,
    'tip the map does not know': noOverlays,
  },
  start: (scenario: Scenario) => startChatgpt(scenario, false),
}
/** The older menu, with the Power slider, under a map that still binds Power (N-1; the Power procedures are tested here). */
const chatgptPower: Fixture = {
  ...chatgpt,
  name: 'chatgpt-web (Power menu)',
  map: POWER_MAP,
  shows: { model: 'Latest', power: 'Instant' },
  levels: ['Instant', 'Low', 'Medium', 'High', 'Max'],
  unsupported: { ...chatgpt.unsupported, 'select model, listed in the menu': 'the older fake ChatGPT menu lists its models only behind the toggle' },
  start: (scenario: Scenario) => startChatgpt(scenario, true),
}

/** The shipped map with its click and send clocks shortened, as the other fixtures' maps have them: the cases that wait out a clock would take half a minute. */
const shippedGemini = shippedSite('gemini').map
const geminiMap = {
  ...shippedGemini,
  settings: { ...shippedGemini.settings, clickMs: 1500 },
  actions: {
    ...shippedGemini.actions,
    [shippedGemini.composer.send]: {
      ...shippedGemini.actions[shippedGemini.composer.send]!,
      timeouts: { ...shippedGemini.actions[shippedGemini.composer.send]!.timeouts, verifyMs: 2000 },
    },
  },
}
const gemini: Fixture = {
  name: 'gemini-web',
  map: geminiMap,
  shows: { model: 'Fast', power: null },
  models: ['Fast', 'Thinking', 'Pro'],
  unsupported: {
    'error page beside the app': 'the fake Gemini shows its error page only in place of the app, as its map defines the state',
    'attach as chip': 'the map pastes nothing, so no pasted text becomes a file chip',
  },
  async start(scenario: Scenario) {
    const fake = new FakeGemini({
      thinkMs: scenario.slow ? 1500 : 300,
      signedIn: !scenario.signedOut,
      challenge: scenario.challenge ?? false,
      challengeWithApp: scenario.challengeWithApp ?? false,
      failAnswer: scenario.siteError ?? false,
      dropSend: scenario.loseSend ?? false,
      plainBlocks: scenario.plainBlocks ?? false,
      menuOpen: scenario.menuOpen ?? false,
      ...(scenario.answer ? { answer: scenario.answer } : {}),
      ...(scenario.tip ? { tip: scenario.tip } : {}),
    })
    await fake.start()
    opened.push(() => fake.stop())
    return { origin: fake.origin, stop: () => fake.stop(), sent: () => fake.sent.length, models: () => fake.models }
  },
}

conformance(other, env)
conformance(chatgpt, env)
conformance(chatgptPower, env)
conformance(gemini, env)
