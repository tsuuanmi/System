/**
 * What an attempt reads from the page and sets on it, which only the rendered page can show: a block's text when Copy
 * gives nothing, fences shown as text, an answer that goes on outside its blocks, the model and the Power level asked.
 * Output parsing as such is in outputs.unit tests.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHATGPT, MAP } from './chatgpt-site.ts'
import { evidenceOf, run, skip, text } from './attempt-support.ts'

// WW5b (live 2026-11-07): one widget labelled `review` whose raw text holds ```ts and ```json fences, and Copy gives nothing.
const REVIEW = '## 1. Verdict\n\nneeds changes\n\n## 2. Defects\n\n```ts\nconst before = 1\n```\n\n```json\n{"a":1}\n```'

test('an output is filled verbatim from the rendered block that carries its name, though Copy gives nothing', { skip, timeout: 60_000 }, async () => {
  const { artifacts, result } = await run({ answer: '````review\n' + REVIEW + '\n````', copied: () => '' }, ['review'])
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(await text(artifacts, result.outputs.review!), REVIEW)
  const evidence = await evidenceOf(artifacts, result)
  assert.deepEqual([evidence.filled, evidence.blocks], [{ review: 'block' }, 1])
})

// WW5d (live 2026-11-08): the site shows "~~~~report" as paragraph text and its Copy escapes the Markdown.
const escapedCopy = (markdown: string) => markdown.replace(/[~:]/g, (c) => `\\${c}`).replace(/\n/g, '\\\n')
const PARAGRAPHS = '~~~~report\nThe capital of France is Paris. [s1]\n~~~~\n\n~~~~sources\n[{"id":"s1","url":"https://en.wikipedia.org/wiki/Paris"}]\n~~~~'

test('outputs are filled from the rendered text when the site shows the fences as text', { skip, timeout: 60_000 }, async () => {
  const { artifacts, result } = await run({ answer: PARAGRAPHS, copied: escapedCopy, literalFences: true }, ['report', 'sources'])
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(await text(artifacts, result.outputs.report!), 'The capital of France is Paris. [s1]')
  assert.equal(await text(artifacts, result.outputs.sources!), '[{"id":"s1","url":"https://en.wikipedia.org/wiki/Paris"}]')
  // No code block was rendered: the evidence tells this answer from one shown whole inside a block.
  const evidence = await evidenceOf(artifacts, result)
  assert.deepEqual([evidence.filled, evidence.blocks], [{ report: 'rendered', sources: 'rendered' }, 0])
})

// Live on gemini.google.com (2026-12-06): the page shows no fence name, so a map says its blocks come in the order asked.
test('on a Site whose map says so, unnamed blocks fill the outputs in the order asked', { skip, timeout: 60_000 }, async () => {
  const answer = '~~~~\nThe capital of France is Paris. [s1]\n~~~~\n\n~~~~\n{"sources":[{"id":"s1"}]}\n~~~~'
  const unnamed = await run({ answer, codeWidget: false }, ['report', 'sources'])
  assert.equal(unnamed.result.status, 'failed')
  const site = { ...CHATGPT, id: 'in-order', map: { ...MAP, answer: { ...MAP.answer, blocksInOrder: true } } }
  const { artifacts, result } = await run({ answer, codeWidget: false }, ['report', 'sources'], { extra: { site } })
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(await text(artifacts, result.outputs.report!), 'The capital of France is Paris. [s1]')
  assert.equal(await text(artifacts, result.outputs.sources!), '{"sources":[{"id":"s1"}]}')
  assert.deepEqual((await evidenceOf(artifacts, result)).filled, { report: 'order', sources: 'order' })
})

// The real shape: a three-backtick `review` block that its own inner fence closes, the rest of the review after it.
const CUT =
  '```review\n## 1. Verdict\n\nneeds changes\n\n```ts\nconst before = 1\n```\n\n## 2. Defects\n\n' +
  'A long finding about the code that went on after the block closed. '.repeat(8) +
  '\n\n```json\n{"a":1}\n```'

test('an answer that continues outside its output block fails and keeps what was found as partial output', { skip, timeout: 60_000 }, async () => {
  const { artifacts, result } = await run({ answer: CUT }, ['review'])
  assert.equal(result.status, 'failed')
  assert.deepEqual(result.outputs, {})
  assert.equal(await text(artifacts, result.partial!.review!), '## 1. Verdict\n\nneeds changes\n\n```ts\nconst before = 1')
  assert.ok(result.partial!.conversation)
  assert.ok((await evidenceOf(artifacts, result)).outsideChars > 0)
})

test('the tier of a step selects its Power level before the send, the evidence says what was chosen, and the menu is closed', {
  skip,
  timeout: 60_000,
}, async () => {
  const { artifacts, result, fake } = await run({ menuOpen: true }, ['report'], { tier: 'frontier' })
  assert.equal(result.status, 'succeeded', result.reason)
  const evidence = await evidenceOf(artifacts, result)
  assert.deepEqual([evidence.powerTarget, evidence.power, evidence.powerLevels], ['frontier', 'Max', 5])
  assert.deepEqual([fake.sent[0]!.power, fake.sent[0]!.menuOpen], ['Max', false])
})

test('a model asked through the Account is selected before the prompt is typed, and the evidence records it', { skip, timeout: 60_000 }, async () => {
  const { artifacts, result, fake } = await run({}, ['report'], { extra: { models: { standard: 'GPT-6' } } })
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(fake.sent[0]!.model, 'GPT-6')
  const evidence = await evidenceOf(artifacts, result)
  assert.equal(evidence.modelSelected, 'GPT-6')
  const stages: string[] = evidence.stages.map((stage: { stage: string }) => stage.stage)
  assert.ok(stages.includes('model') && stages.indexOf('model') < stages.indexOf('insert'))
})

test('on a Site with no Power control the tier of a step selects the model the Account names for it, and no Power level', {
  skip,
  timeout: 60_000,
}, async () => {
  const { 'model.power': _power, ...elements } = MAP.elements
  const site = { ...CHATGPT, id: 'no-power', map: { ...MAP, elements } }
  const { artifacts, result, fake } = await run({}, ['report'], { tier: 'frontier', extra: { site, models: { frontier: 'GPT-6' } } })
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(fake.sent[0]!.model, 'GPT-6')
  const evidence = await evidenceOf(artifacts, result)
  assert.deepEqual([evidence.modelSelected, evidence.powerTarget], ['GPT-6', undefined])
})

test('a model the menu does not offer fails the attempt before anything is sent, naming the models offered', { skip, timeout: 60_000 }, async () => {
  const { artifacts, result, fake } = await run({}, ['report'], { extra: { models: { standard: 'No Such Model' } } })
  assert.equal(result.status, 'failed')
  assert.equal(fake.sent.length, 0)
  assert.match(result.reason!, /GPT-6/)
  const evidence = await evidenceOf(artifacts, result)
  assert.equal(evidence.failedStage, 'model')
  assert.equal(evidence.promptSendAttempted, false)
})
