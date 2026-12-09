/** The shipped ChatGPT Site, for the tests that run its map against the fake page. */
import { readFileSync } from 'node:fs'
import { parse, stringify } from 'yaml'
import { loadUiMap } from '../src/driver/ui-ops/map.ts'
import { shippedSite } from '../src/sites.ts'

export const CHATGPT = shippedSite('chatgpt')
export const MAP = CHATGPT.map

/**
 * The shipped map with the Power bindings it had until 2026-12-08 (N-1: other maps may bind Power), for the tests of Power: it runs
 * against the fake page's `powerMenu`. The view toggle that shows the model list is an action of this map only.
 */
export const POWER_SOURCE = parse(readFileSync(new URL('../ui/chatgpt.ui.yaml', import.meta.url), 'utf8')) as {
  site: Record<string, unknown>
  model: Record<string, string>
  elements: Record<string, unknown>
  actions: Record<string, unknown>
}
POWER_SOURCE.site.powerReading = '^\\s*([^,\\n]+),\\s*(\\d+)\\s+of\\s+(\\d+)'
Object.assign(POWER_SOURCE.model, { showModels: 'model.show-models', power: 'model.power', powerStatus: 'model.power-status' })
Object.assign(POWER_SOURCE.elements, {
  'model.view-toggle': { scope: 'model.menu', candidates: [{ css: '[data-model-picker-view-toggle]' }] },
  'model.power': { scope: 'model.menu', candidates: [{ role: 'menuitem', name: { en: '^Power$' } }, { css: '[data-reasoning-slider]' }] },
  'model.power-status': { scope: 'model.menu', candidates: [{ role: 'status' }] },
})
Object.assign(POWER_SOURCE.actions, {
  'model.show-models': {
    do: 'click',
    target: 'model.view-toggle',
    verify: { visible: 'model.option' },
    sideEffect: 'reversible',
    timeouts: { resolveMs: 3000, verifyMs: 3000 },
  },
})
export const POWER_MAP = loadUiMap(stringify(POWER_SOURCE))
export const POWER_CHATGPT = { ...CHATGPT, map: POWER_MAP }
