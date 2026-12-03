/**
 * The site's own text and URL patterns live in the UI map (`ui-map@1.8`), never in the driver's code (operator rule, intent
 * 207bc2d27ebf): the code reads them from `map.site` and `map.answer`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { shippedMap } from '../src/driver/driver.ts'
import { loadUiMap } from '../src/driver/ui-ops/map.ts'

describe('the shipped ChatGPT map holds the site text', () => {
  const map = shippedMap()

  it('carries the URL paths, patterns and prefixes the driver reads', () => {
    assert.equal(map.schema, 'ui-map@1.9')
    const { site, answer } = map
    assert.equal(site!.conversationPath, '/c/{id}')
    assert.deepEqual(site!.cookieDomains, ['chatgpt.com', 'openai.com'])
    const id = '0123abcd-0123-0123-0123-0123456789ab'
    assert.equal(new RegExp(site!.conversationUrl!).exec(`/c/${id}?model=x`)?.[1], id)
    assert.equal(new RegExp(site!.conversationUrl!).exec('/c/short'), null)
    assert.deepEqual(new RegExp(site!.powerReading!).exec('Extended, 2 of 5.')?.slice(1), ['Extended', '2', '5'])
    assert.equal('ChatGPT said: ok'.replace(new RegExp(answer.prefix!, 'i'), ''), 'ok')
  })

  it('has generous clocks: nothing a person waits for is cut in a minute or two', () => {
    const { settings } = map
    assert.ok(settings.modeReadyMs >= 60_000 && settings.attachWaitMs >= 120_000 && settings.sendAckMs >= 60_000)
    assert.ok(settings.answerTimeoutMs >= 30 * 60_000 && settings.answerBackstopMs >= 6 * 3_600_000)
    assert.ok(settings.readyMs >= 120_000 && settings.loadBackstopMs > settings.readyMs)
  })

  it('refuses a pattern that is not a regular expression, in a site field or a prefix', () => {
    const text = readFileSync(new URL('../ui/chatgpt.ui.yaml', import.meta.url), 'utf8')
    assert.throws(() => loadUiMap(text.replace("conversationUrl: '^/c/", "conversationUrl: '[^/c/")), /conversationUrl/)
  })
})

describe('the driver takes the site from the map', () => {
  it('has no ChatGPT text or site path in its code', () => {
    for (const file of ['driver.ts', 'procedures.ts', 'ui-ops/engine.ts']) {
      const code = readFileSync(new URL(`../src/driver/${file}`, import.meta.url), 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line))
        .join('\n')
      for (const text of ['You said', 'ChatGPT said', '/backend-api', '/auth/', 'chatgpt.com', '/still being added/', '/c/', '/detached/'])
        assert.ok(!code.includes(text), `${file} still holds ${text}`)
    }
  })
})
