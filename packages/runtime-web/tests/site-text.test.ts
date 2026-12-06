/**
 * The Site's own text and URL patterns live in its UI map, never in the generic core's code (operator rule, intent 207bc2d27ebf):
 * the code reads them from the map. The core is every file of src, so a Site named there is a Site that cannot be replaced by a map.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { MAP } from './chatgpt-site.ts'

test('the shipped ChatGPT map has generous clocks: nothing a person waits for is cut in a minute or two', () => {
  const { settings } = MAP
  assert.ok(settings.modeReadyMs >= 60_000 && settings.attachWaitMs >= 120_000 && settings.sendAckMs >= 60_000)
  assert.ok(settings.answerTimeoutMs >= 30 * 60_000 && settings.answerBackstopMs >= 6 * 3_600_000)
  assert.ok(settings.readyMs >= 120_000 && settings.loadBackstopMs > settings.readyMs)
})

test('the generic core (all of src) holds no ChatGPT text or site path in its code', () => {
  const src = fileURLToPath(new URL('../src/', import.meta.url))
  const files = (readdirSync(src, { recursive: true }) as string[]).filter((name) => name.endsWith('.ts'))
  assert.ok(files.length > 10, 'the guard sees the sources')
  for (const file of files) {
    const code = readFileSync(join(src, file), 'utf8')
      .split('\n')
      .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line))
      .join('\n')
    for (const text of ['You said', 'ChatGPT said', '/backend-api', '/auth/', 'chatgpt.com', '/still being added/', '/c/', '/detached/'])
      assert.ok(!code.includes(text), `${file} still holds ${text}`)
  }
})
