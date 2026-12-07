/**
 * One whole attempt on the shipped Gemini map and a fake Gemini page (webconf-1): a model chosen through the Account, two
 * outputs read from code blocks the Site does not name (`answer.blocksInOrder`), and the map's send and done bindings
 * shown to matter. The bindings these tests cover: `composer.input`, `composer.insert`, `composer.send` with its button,
 * `composer.stop`, `turn.user`, `turn.assistant`, `answer.finished` (`turn.assistant.done`), `answer.prefix`,
 * `answer.code` and `answer.blocksInOrder`, `composer.model`, `model.menu`, `model.option`, `model.selected`,
 * `auth.signed-in` (`auth.account`) and `site.temporaryChat`. The conformance suite covers the rest.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { webDefaults } from '../src/config.ts'
import { shippedSite } from '../src/sites.ts'
import { webWorker } from '../src/worker.ts'
import { FakeGemini, type GeminiOptions } from './fake-gemini.ts'
import { account, evidenceOf, memory, request, root, skip, task, text } from './attempt-support.ts'
import { CHROME } from '../../testing/support/headed.ts'

const GEMINI = shippedSite('gemini')
const fakes: FakeGemini[] = []
after(async () => {
  await Promise.all(fakes.map((fake) => fake.stop()))
})

// What the prompt asks for: two blocks in order, neither one named on the page (the Site's header reads "Code snippet").
const REPORT = 'The capital of France is Paris. [s1]'
const SOURCES = '{"sources":[{"id":"s1"}]}'
const FENCE = '`'.repeat(3)
const ANSWER = [REPORT, SOURCES].map((code) => `${FENCE}Code snippet\n${code}\n${FENCE}`).join('\n\n')
let profiles = 0

async function attempt(options: GeminiOptions = {}, map = GEMINI.map) {
  const fake = new FakeGemini({ thinkMs: 100, answer: ANSWER, ...options })
  await fake.start()
  fakes.push(fake)
  const { artifacts } = memory()
  const web = {
    ...webDefaults(join(root, `gemini-profile-${profiles++}`), map),
    url: `${fake.origin}/app`,
    executablePath: CHROME,
    // The shipped clocks are wide backstops; the fake answers in a moment.
    timeouts: { load: 10, answer: 5, stable: 0.5 },
  }
  const worker = webWorker(account(web, { ref: 'web/gemini/1', site: { ...GEMINI, map }, models: { standard: 'Pro' } }), artifacts, join(root, 'attempts'))
  const result = await worker.run(request({ task: await task(artifacts, 'Explain the fake topic.') }, ['report', 'sources']))
  return { artifacts, result, fake }
}
type Run = Awaited<ReturnType<typeof attempt>>
async function holds({ artifacts, result, fake }: Run): Promise<void> {
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(fake.sent.length, 1)
  assert.deepEqual(fake.models, ['Pro'])
  assert.equal(fake.clicks, 1, 'the prompt went out through the Send button')
  assert.equal(await text(artifacts, result.outputs.report!), REPORT)
  assert.equal(await text(artifacts, result.outputs.sources!), SOURCES)
  const evidence = await evidenceOf(artifacts, result)
  assert.deepEqual(evidence.filled, { report: 'order', sources: 'order' })
  assert.equal(evidence.modelSelected, 'Pro')
}

test('an attempt on the Gemini map chooses the model and reads two unnamed blocks in the order asked', { skip, timeout: 120_000 }, async () => {
  await holds(await attempt())
})

// Red first: a copy of the map with one binding broken fails the same checks.
test('with the Send button binding broken the same attempt fails', { skip, timeout: 120_000 }, async () => {
  const map = {
    ...GEMINI.map,
    elements: { ...GEMINI.map.elements, 'composer.send-button': { candidates: [{ css: 'button.no-such-send' }] } },
  }
  await assert.rejects(async () => holds(await attempt({}, map)), { message: /Send button/ })
})

test('with the done marker broken the same attempt fails', { skip, timeout: 120_000 }, async () => {
  const map = {
    ...GEMINI.map,
    elements: { ...GEMINI.map.elements, 'turn.assistant.done': { cardinality: 'many' as const, candidates: [{ css: 'message-actions.no-such-row' }] } },
  }
  await assert.rejects(async () => holds(await attempt({}, map)), { message: /answer\.finished/ })
})
