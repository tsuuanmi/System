/**
 * Unit tests for the strict JUnit reader (`failingTests`, Item i-41).
 *
 * The fixtures are XML strings captured from `node --test
 * --test-reporter=junit` of Node v24.22.3 (the repository's `engines` asks
 * for >=24.9.0), with paths shortened. Node writes: an XML declaration, a
 * `<testsuite>` per describe (nested), a `<testcase file=... failure=...>`
 * per leaf with a `<failure message=...>` child, and for a file that crashed
 * a top-level `<testcase>` named by the file as passed on the command line.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { failingTests } from '../src/junit.ts'

const wrap = (body: string) => `<?xml version="1.0" encoding="utf-8"?>\n<testsuites>\n${body}\n</testsuites>\n`

const nested = wrap(`	<testsuite name="outer" tests="3" failures="1">
		<testsuite name="inner &amp; more" tests="2" failures="1">
			<testcase name="fine" classname="inner" file="/r/a.test.js"/>
			<testcase name="bad > one" classname="inner" file="/r/a.test.js" failure="x">
				<failure type="testCodeFailure" message="Expected values to be strictly equal:&#10;&#10;1 !== 2">
Error [ERR_TEST_FAILURE]: stack &lt;never read> here
				</failure>
			</testcase>
		</testsuite>
	</testsuite>
	<testcase name="/r/b.test.js" classname="test" file="/r/b.test.js" failure="test failed">
		<failure type="testCodeFailure" message="test failed">[Error: test failed]</failure>
	</testcase>
	<!-- tests 3 -->`)

test('a failing leaf in nested suites is the first failing test, named by its file and its own name', () => {
  assert.deepEqual(failingTests(nested), {
    count: 2,
    first: { file: '/r/a.test.js', test: 'bad > one', message: 'Expected values to be strictly equal:' },
  })
})

test('a message with &#10; and entities decodes, and its first line is kept', () => {
  const xml = wrap(`<testcase name="t" file="/f"><failure message="  a &lt;b&gt; &amp; &quot;c&quot; &apos;d&apos; &#65;&#x42;   e&#10;second"/></testcase>`)
  assert.deepEqual(failingTests(xml)?.first.message, `a <b> & "c" 'd' AB e`)
})

test('CDATA sections and comments are skipped, and an unescaped > in a name or text is read', () => {
  const xml = wrap(
    `<!-- <testcase name="no" file="/x"><failure message="no"/></testcase> -->
<testcase name="a > b" file="/f">
<system-out><![CDATA[ <failure message="no"/> </x> ]]></system-out>
<failure message="m > n">text > more</failure></testcase>`,
  )
  assert.deepEqual(failingTests(xml), { count: 1, first: { file: '/f', test: 'a > b', message: 'm > n' } })
})

test('a crashed file, whose testcase name is its file path, names the file alone', () => {
  const xml = wrap(`<testcase name="/r/b.test.js" file="/r/b.test.js"><failure message="test failed"/></testcase>`)
  const got = failingTests(xml)
  assert.deepEqual(got, { count: 1, first: { file: '/r/b.test.js', message: 'test failed' } })
  assert.equal('test' in got!.first, false)
  // Node names the crash by the path as passed, which may be relative.
  const rel = wrap(`<testcase name="t/b.test.js" file="/r/t/b.test.js"><failure message="m"/></testcase>`)
  assert.equal(failingTests(rel)?.first.test, undefined)
})

test('several failures give the count and the first in document order', () => {
  const xml = wrap(
    `<testcase name="one" file="/a"><failure message="1"/></testcase><testcase name="two" file="/b"><failure message="2"/></testcase><testcase name="three" file="/c"/>`,
  )
  assert.deepEqual(failingTests(xml), { count: 2, first: { file: '/a', test: 'one', message: '1' } })
})

test('no failure, a DOCTYPE, a custom entity, a second root, a tag mismatch and a truncated file are undefined', () => {
  const bad = `<testcase name="t" file="/f"><failure message="m"/></testcase>`
  const cases: string[] = [
    wrap(`<testcase name="ok" file="/f"/>`),
    '',
    'not xml',
    `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e "v">]><testsuites>${bad}</testsuites>`,
    wrap(`<testcase name="&e;" file="/f"><failure message="m"/></testcase>`),
    wrap(`<testcase name="&#0;" file="/f"><failure message="m"/></testcase>`),
    `<testsuites>${bad}</testsuites><testsuites/>`,
    `<testsuites>${bad}</testsuite>`,
    `<testsuites>${bad}`,
    `<testsuites>${bad}</testsuites`,
    `<testsuites>${bad}<!-- open</testsuites>`,
    `<testsuites>${bad}<![CDATA[ open</testsuites>`,
    `<testsuites><testcase name="t file="/f"><failure message="m"/></testcase></testsuites>`,
  ]
  for (const xml of cases) assert.equal(failingTests(xml), undefined, xml)
})
