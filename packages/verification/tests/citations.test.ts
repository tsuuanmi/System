import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomInt } from 'node:crypto'
import dns from 'node:dns/promises'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import net, { type AddressInfo } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import timers, { setTimeout as sleep } from 'node:timers/promises'
import tls from 'node:tls'
import { test, type TestContext } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import type { Worker as Thread } from 'node:worker_threads'
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib'
import type { Context } from '@deepseek-ai/cordis'
import { boot } from '@deepseek-ai/dsh-app-boot'
import type { Worker, WorkerRequest } from '@system/work'
import { workflows } from '../../work/src/workflows.ts'
import { citationWorkers } from '../src/index.ts'
import { checkCitations, isPublicAddress, openPage, publicAddress, type ResolveAddress } from '../src/citations.ts'
import { pdfText } from '../src/pdf-text.ts'
import { readQuotations } from '../src/quotations.ts'

test('a quotation written as `research.yml` says is found with its address', () => {
  const instructions = workflows.research!.steps.flatMap((step) => (step.kind === 'pool' ? step.steps : [])).find((step) => step.id === 'report')!.instructions!
  const mark = /quotation lines beginning with (\S+?)\./.exec(instructions)![1]!
  const name = /empty line, with ([^,.]+:) and the/.exec(instructions)![1]!
  const written = `${mark} First words.\n${mark}\n${mark} Other words.`
  for (const gap of ['\n', '\n\n'])
    assert.deepEqual(readQuotations(`A claim.\n\n${written}${gap}${name} https://source.test/page`), [
      { passages: ['First words.', 'Other words.'], address: 'https://source.test/page' },
    ])
})

test('quotations use consecutive Markdown lines and the following Source line only', () => {
  for (const [source, address] of [
    ['https://en.wikipedia.org/wiki/Einstein_(disambiguation).', 'https://en.wikipedia.org/wiki/Einstein_(disambiguation)'],
    ['https://example.org/f?x=1&y=(2)#frag', 'https://example.org/f?x=1&y=(2)#frag'],
    ['(https://example.org/c).', 'https://example.org/c'],
    ['[the page](https://example.org/d)', 'https://example.org/d'],
    ['(https://example.org/e!?).;:', 'https://example.org/e'],
  ])
    assert.deepEqual(readQuotations(`> Words.\nSource: ${source}`), [{ passages: ['Words.'], address }])
  assert.deepEqual(readQuotations('> Words.\n>\n> More.\n>\nSource: https://source.test/p'), [
    { passages: ['Words.', 'More.'], address: 'https://source.test/p' },
  ])
  for (const count of [2, 3]) {
    const run = Array.from({ length: count }, (_, i) => `> Quotation ${i}.`).join('\n\n')
    assert.deepEqual(
      readQuotations(`${run}\nSource: https://source.test/shared`),
      Array.from({ length: count }, (_, i) => ({ passages: [`Quotation ${i}.`], address: 'https://source.test/shared' })),
    )
    assert.deepEqual(
      readQuotations(run),
      Array.from({ length: count }, (_, i) => ({ passages: [`Quotation ${i}.`] })),
    )
    assert.deepEqual(readQuotations(`> Without source.\nProse.\n${run}\nSource: https://source.test/shared`), [
      { passages: ['Without source.'] },
      ...Array.from({ length: count }, (_, i) => ({ passages: [`Quotation ${i}.`], address: 'https://source.test/shared' })),
    ])
  }
  assert.deepEqual(
    readQuotations('  > Indented.\n\n\t Source: https://source.test/indented'),
    readQuotations('> Indented.\n\nSource: https://source.test/indented'),
  )
  assert.deepEqual(
    readQuotations(`Ignored prose https://ignored.test
> First line
> second line.

Source: [https://source.test/page](https://source.test/page).
> Next.
Source: https://source.test/next, repeated [https://source.test/next]
> No source.


Source: https://too-late.test
> Also none.
Not a source.
> Last.
Source: https://source.test/end!`),
    [
      { passages: ['First line second line.'], address: 'https://source.test/page' },
      { passages: ['Next.'], address: 'https://source.test/next' },
      { passages: ['No source.'] },
      { passages: ['Also none.'] },
      { passages: ['Last.'], address: 'https://source.test/end' },
    ],
  )
  assert.deepEqual(readQuotations('> 1. First.\n> 2. Second.\n>\n> ## [Release](https://example.org/v(4))\nSource: https://source.test/page'), [
    {
      passages: ['1. First. 2. Second.', '## [Release](https://example.org/v(4))'],
      plainPassages: ['First. Second.', 'Release'],
      address: 'https://source.test/page',
    },
  ])
  assert.deepEqual(readQuotations('> A 5. or # inside.\nSource: https://source.test/page'), [
    {
      passages: ['A 5. or # inside.'],
      address: 'https://source.test/page',
    },
  ])
  assert.deepEqual(
    readQuotations('> One.\n> \n> Two.\n>\n> Three.\n> more').map((q) => q.passages),
    [['One.', 'Two.', 'Three. more']],
  )
  // A closed code fence holds no quotation, unless it is the whole text or its quotation has a source.
  const sourced = '> a\nSource: http://s.test/a'
  for (const [text, passages] of [
    ['```sh\n> a\n\n\nSource: https://s.test/a\n\n> b\n\nIt ends.\nSource: https://s.test/a\n> c\nSource: none\n```\n> d', ['d']],
    ['```\n> a\n```\n\n- ~~~\n  > b\n  ~~~', []],
    ['~~~\n> a\n```', ['a']],
    ['````\n> a\n```', ['a']],
    ['\n- ~~~md\n> a\n\n```\n> b\n```\n~~~\n\n', ['a']],
    ['````\n```md\n> a\n```\n````', ['a']],
    [`Text.\n\n- ~~~md\n${sourced}\n  ~~~\n\n~~~\n> b\n~~~`, ['a']],
    ['Text.\n```\n> a\nmore\nSource: http://s.test/a\n```', ['a']],
  ] as const)
    assert.deepEqual(
      readQuotations(text).flatMap((q) => q.passages),
      passages,
      text,
    )
})

test('a long quotation, address or fence is read, and a long passage looked up, in time in line with its length', { timeout: 120_000 }, async (t) => {
  const long = (sign: string) => sign.repeat(40_000)
  const address = 'https://source.test/p'
  const ticks = Array.from({ length: 1_400 }, (_, i) => '`'.repeat(i + 3))
  const cases: [name: string, report: string, expected: ReturnType<typeof readQuotations>][] = [
    ['brackets that nothing closes', `> ${long('[')}`, [{ passages: [long('[')] }]],
    ['brackets before a link without an end', `> ${long('[')}](${long('x')}`, [{ passages: [`${long('[')}](${long('x')}`] }]],
    [
      'brackets before a link',
      `> ${long('[')}a](b(c)) [d] [e](f)`,
      [{ passages: [`${long('[')}a](b(c)) [d] [e](f)`], plainPassages: [`${long('[').slice(1)}a [d] e`] }],
    ],
    ['closing marks within an address', `> a\nSource: ${address}${long('.')}x`, [{ passages: ['a'], address: `${address}${long('.')}x` }]],
    ['brackets and closing marks behind an address', `> a\nSource: ${address}(1)${long(').')}`, [{ passages: ['a'], address: `${address}(1)` }]],
    // A line separator, which is no line break of the report: such a line opens no fence.
    ['fences that one line closes', `${'```a\n'.repeat(30_000)}> a\nSource: ${address}\n\`\`\``, [{ passages: ['a'], address }]],
    // A mark longer than 20 counts as 20: else each of them is a walk over the text.
    ['fences in one another', [...ticks.toReversed(), '> a', ...ticks].join('\n'), []],
    ['a line that opens no fence', `${long('~')}\u2028\n> a\n${long('~')}`, [{ passages: ['a'] }]],
  ]
  const slow: string[] = []
  for (const [name, report, expected] of cases) {
    const began = performance.now()
    const read = readQuotations(report)
    const took = performance.now() - began
    // It takes a few milliseconds; in time that grows with the square of the length, a second or more.
    if (took > 300) slow.push(`${name}: ${Math.round(took)} ms`)
    assert.ok(isDeepStrictEqual(read, expected), name)
  }
  // A passage that differs from a page of one letter only in its middle.
  const server = createServer((_, res) => {
    res.setHeader('content-type', 'text/plain')
    res.end('a'.repeat(2 * 1024 * 1024))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const text = `> ${long('a')}b${long('a')}\nSource: http://page.test:${(server.address() as AddressInfo).port}/`
  const began = performance.now()
  const { verdict } = await checkCitations({ step: 'report', text }, new AbortController().signal, async () => '127.0.0.1')
  const took = performance.now() - began
  t.diagnostic(`the passage: ${Math.round(took)} ms`)
  assert.equal(verdict, 'fail')
  // With the passage read again at each letter of the page, ten seconds or more.
  if (took > 3_000) slow.push(`a passage that is not on the page: ${Math.round(took)} ms`)
  assert.deepEqual(slow, [])
})

test('only public IPv4 and IPv6 addresses are eligible for a connection', async (t) => {
  const denied = [
    '0.0.0.0',
    '0.2.3.4',
    '10.2.3.4',
    '127.0.0.1',
    '169.254.1.2',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.0.1',
    '100.64.0.1',
    '100.127.255.255',
    '192.0.0.1',
    '192.0.2.1',
    '198.18.0.1',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fe80::1',
    'fc00::1',
    'fdff::1',
    '::ffff:127.0.0.1',
    '::ffff:192.168.1.1',
    '2001::1',
    '2001:db8::1',
    '2002::1',
    '3fff::1',
    'not an address',
  ]
  assert.deepEqual(denied.filter(isPublicAddress), [])
  for (const address of ['1.1.1.1', '8.8.8.8', '100.128.0.1', '172.32.0.1', '2606:4700:4700::1111', '2001:4860:4860::8888'])
    assert.ok(isPublicAddress(address), address)
  const signal = new AbortController().signal
  for (const address of denied.slice(0, -1)) {
    const host = address.includes(':') ? `[${address}]` : address
    assert.deepEqual(await openPage(`http://${host}/`, signal), { reason: 'not public' }, address)
  }
  assert.deepEqual(await openPage('http://localhost/', signal), { reason: 'not public' })
  const lookup = t.mock.method(dns, 'lookup', async () => [
    { address: '1.1.1.1', family: 4 },
    { address: '127.0.0.1', family: 4 },
  ])
  assert.deepEqual(await openPage('http://mixed.test/', signal), { reason: 'not public' })
  lookup.mock.restore()
})

test('pages are opened once through a pinned address, with bounded redirects, time, type and size', { timeout: 300_000 }, async (t) => {
  // One of each browser check, and beside it what only looks like one. A page without any text proves nothing absent, whatever its markup is.
  const wall = 'browser check'
  const noText = 'no page text'
  const incapsula = '<script src="/_Incapsula_Resource?SWJIYLWA=..."></script>'
  const checking = 'Checking your browser before accessing'
  const browserPages: [path: string, body: string, reason?: string][] = [
    ['/browser', `<head><script>${'var a = 1;'.repeat(2100)}</script></head><body>${checking} pmc.ncbi.nlm.nih.gov ...<a>Click here</a></body>`, wall],
    ['/quoted-browser', `<body>The sign reads ${checking} a website.</body>`],
    ['/long-real', `<body>${checking} is a sign.${' Readers of research articles meet it.'.repeat(8)}</body>`],
    ['/incident', '<body>Request unsuccessful. Incapsula incident ID: 310000890070307683-160338091321988690</body>', wall],
    ['/empty-browser', `<html><head><META NAME="robots" CONTENT="noindex,nofollow">${incapsula}<body></body></html>`, wall],
    ['/comment-script', `<body><!-- ${incapsula} --></body>`, noText],
    ['/text-incapsula', `<body>A short real page.${incapsula}</body>`],
    ['/data-incapsula', `<head><script type="application/ld+json">{"name":"${'x'.repeat(1000)}"}</script>${incapsula}</head>`, noText],
    ['/data-src-script', '<body><script data-src="/_Incapsula_Resource?example" src="/app.js"></script></body>', noText],
    ['/moment', '<title>Just a moment...</title><body>Just a moment...</body>', wall],
    ['/moment-title', '<!doctype html><title>Just a moment...</title><script src="/app.js"></script>', wall],
    ['/moment-words', '<body>Just a moment... of silence was kept. The words after it count.</body>'],
    ['/moment-challenge', '<title>Einen Moment</title><body>source.test<script>window._cf_chl_opt = {}</script></body>', wall],
    ['/unclosed-scripts', `<body><!--${'<script '.repeat(32 * 1024)}--></body>`, noText],
  ]
  // Path, content type (a list is sent as a repeated header), bytes of the sentence, the head before it, whether the sentence
  // is read, and what follows it. Head and tail are one byte a character.
  const header = 'text/html; charset=windows-1252'
  const meta = '<meta charset="windows-1252">'
  // Two bytes that UTF-8 never has, more than the sentence's one `é`: the page is not UTF-8, so what it declares is asked.
  const stray = '\xff\xff'
  const encodedPages: [string, string | string[], 'latin1' | 'utf8', string, boolean, string?][] = [
    ['/quoted-header', 'text/plain; note=";charset=windows-1251"; Charset=" ISO-8859-1 "', 'latin1', '', true],
    ['/first-header', [header, 'text/html; charset=windows-1251'], 'latin1', '<meta charset="windows-1251">', true],
    ['/meta', 'text/html', 'latin1', `<!-- <meta charset="utf-8"> --><meta name="description" content="How to set charset=utf-8">${meta}`, true],
    ['/meta-equiv', 'text/html', 'latin1', `<meta http-equiv="Content-Type" content="${header}">`, true],
    ['/late-meta', 'text/html', 'latin1', `<!--${'x'.repeat(1024)}-->${meta}`, false],
    ['/unknown-labels', 'text/html; charset=nobody-knows', 'latin1', `<meta charset="nobody-knows">${meta}`, true],
    // Only an HTML page declares its encoding in a `meta` element.
    ['/meta-text', 'text/plain', 'latin1', meta, false],
    // UTF-8 is read as UTF-8, whatever it declares, also with no more invalid sequences than other characters outside ASCII.
    ['/stray-header', header, 'utf8', meta, true, '\xa9'],
    // A U+FFFD that the page itself holds is no invalid sequence.
    ['/replacement-characters', header, 'utf8', '', true, '\xef\xbf\xbd\xef\xbf\xbd'],
    ['/bom', header, 'utf8', '\xef\xbb\xbf', true],
    // With no encoding that is known, a page is read as UTF-8 all the same.
    ['/unknown', 'text/html', 'utf8', `<meta charset="nobody-knows">${stray}`, true],
    ['/malformed-header', 'text/not a type; charset=windows-1252', 'utf8', stray, true],
    // A page whose meta element can be read byte by byte is not in UTF-16, whatever it says.
    ['/utf16-meta', 'text/html', 'utf8', `<meta charset="utf-16">${stray}`, true],
  ]
  const tags = '<div>'.repeat(40_000)
  const longJson = JSON.stringify(['Item\n'.repeat(20_000), 'End.'])
  const html = 'text/html; charset=utf-8'
  const page =
    '<html><head><title>Outside body</title></head><body><h1>Case matters</h1>Words <b>across</b> tags &amp;\nentities. <script>hidden script</script><style>hidden style</style><p title="a > b">A &copy; &#x2014; &#169;</p></body></html>'
  const others: Record<string, [status: number, headers: Record<string, string>, body?: string]> = {
    '/page': [200, { 'content-type': html }, page],
    '/json': [200, { 'content-type': 'application/json' }, '{"words":"Raw JSON"}'],
    '/unclosed': [
      200,
      { 'content-type': html },
      `<body><ul>${'<li>Item<br>'.repeat(20_000)}</ul>${'<p>Word<img src="x">'.repeat(20_000)}<!-- ${tags} --><script>"${tags}"</script><p>End.`,
    ],
    '/long-json': [200, { 'content-type': 'application/json' }, longJson],
    '/large': [200, { 'content-type': html }, 'x'.repeat(8 * 1024 * 1024 + 1)],
    '/error': [503, {}],
    '/encoded': [200, { 'content-type': 'text/plain', 'content-encoding': 'br' }, 'words'],
  }
  const hits: string[] = []
  const { server, port } = await serve(t, (req, res) => {
    const path = req.url!
    hits.push(path)
    assert.deepEqual(
      [req.headers.host, req.headers['user-agent'], req.headers.cookie, req.headers.authorization],
      [`page.test:${port}`, 'System-citations/1', undefined, undefined],
    )
    const encoded = encodedPages.find(([one]) => one === path)
    if (encoded) {
      const [, type, bytes, head, , tail = ''] = encoded
      res.setHeader('content-type', type)
      return res.end(Buffer.concat([Buffer.from(head, 'latin1'), Buffer.from('The café is open on Sundays.', bytes), Buffer.from(tail, 'latin1')]))
    }
    if (path === '/slow') return
    // Its body never ends.
    if (path === '/binary') return res.setHeader('content-type', 'image/png').write('words')
    const next = path === '/private' ? `http://127.0.0.1:${port}/page` : path.startsWith('/redirect/') && `/redirect/${Number(path.slice(10)) + 1}`
    if (next) return res.writeHead(302, { location: next }).end()
    const [status, headers, body] = others[path] ?? [200, { 'content-type': 'text/html' }, browserPages.find(([one]) => one === path)![1]]
    res.writeHead(status, headers).end(body)
  })
  const base = `http://page.test:${port}`
  const signal = new AbortController().signal
  const resolve: ResolveAddress = async (hostname) => (hostname === 'page.test' ? '127.0.0.1' : publicAddress(hostname))
  const gate = citationWorkers(resolve)[1]!
  for (const [path, , reason] of browserPages) {
    const started = process.cpuUsage()
    const { text } = await gate.run(workerRequest(`> Absent quotation.\nSource: ${base}${path}`))
    // The time of the processor, that of the reading thread included: a wait for a processor is no work of the page.
    const { user, system } = process.cpuUsage(started)
    assert.ok((user + system) / 1000 < 5000, `${path} took ${(user + system) / 1000} ms of the processor (limit 5000 ms)`)
    const line = reason ? `- not opened: ${base}${path} (${reason})` : `- not found: [report:1] "Absent quotation." at ${base}${path}`
    assert.ok(text!.includes(`\n${line}\n`), text)
    assert.match(text!, reason ? /0 found, 0 not found, 1 not opened/ : /0 found, 1 not found, 0 not opened/)
    assert.equal(hits.filter((hit) => hit === path).length, 1, 'one request, with no browser-check retry')
  }
  for (const [path, , , , read] of encodedPages) {
    const result = await gate.run(workerRequest(`> The café is open on Sundays.\nSource: ${base}${path}`))
    assert.match(result.text!, read ? /1 found, 0 not found, 0 not opened/ : /0 found, 1 not found, 0 not opened/, path)
  }
  const opened = await openPage(`${base}/page`, signal, resolve)
  const text = 'Case matters\nWords across tags & entities.\nA © — ©'
  assert.deepEqual(opened, { body: page, text, outside: 'Outside body' })
  assert.deepEqual(await openPage(`${base}/json`, signal, resolve), {
    body: '{"words":"Raw JSON"}',
    text: '{"words":"Raw JSON"}',
    strings: 'words\n\ud800Raw JSON',
  })
  // Each end comes when the page goes to a thread: the process is free to see it, and the thread has stopped when the page returns.
  for (const [path, end, expected] of [
    ['unclosed', 'conversion', 'page too complex'],
    ['unclosed', 'attempt', 'cancelled'],
    ['unclosed', 'memory', 'page too complex'],
    ['unclosed', 'download', `${'Item\n'.repeat(20_000)}${'Word\n'.repeat(20_000)}End.`],
    // JSON still has its text as served, and proves nothing absent, when its strings are not known.
    ['long-json', 'conversion', `page too complex: ${longJson}`],
    ['long-json', 'download', `${'Item\n'.repeat(20_000)}\n\ud800End.`],
  ] as const) {
    const ends = { download: new AbortController(), conversion: new AbortController(), attempt: new AbortController() }
    const times = [ends.download.signal, ends.conversion.signal]
    const timed = t.mock.method(AbortSignal, 'timeout', () => times.shift()!)
    let thread: Thread | undefined
    let heap: number | undefined
    let finished = false
    process.once('worker', (started) => {
      thread = started
      thread.once('message', () => {
        finished = true
      })
      heap = thread.resourceLimits!.maxOldGenerationSizeMb
      if (end === 'memory') thread.emit('error', Object.assign(new Error('out of memory'), { code: 'ERR_WORKER_OUT_OF_MEMORY' }))
      else ends[end].abort()
      // Without a listener of its own, a late error of the thread ends the Host.
      if (end === 'conversion') thread.emit('error', new Error('late'))
    })
    const opened = await openPage(`${base}/${path}`, ends.attempt.signal, resolve)
    timed.mock.restore()
    const outcome = 'reason' in opened ? opened.reason : opened.partial ? `${opened.partial}: ${opened.text}` : (opened.strings ?? opened.text)
    assert.ok(outcome === expected, `${end}: ${outcome.slice(0, 40)} … ${outcome.slice(-40)}`)
    // The end does not wait for the text, the thread has exited, and the download and the conversion have twenty seconds each.
    assert.deepEqual(
      [finished, heap, thread!.threadId, timed.mock.calls.map((call) => call.arguments[0])],
      [end === 'download', 1024, -1, [20_000, 20_000]],
      `${path}: ${end}`,
    )
  }
  const limits = t.mock.method(AbortSignal, 'timeout').mock
  for (const [path, reason] of [
    ['error', 'HTTP 503'],
    ['binary', 'not text'],
    ['large', 'page too large'],
    ['redirect/0', 'too many redirects'],
    ['private', 'not public'],
    ['slow', 'timed out'],
    ['encoded', 'encoded body'],
  ])
    assert.deepEqual(await openPage(`${base}/${path}`, signal, resolve), { reason }, path)
  assert.deepEqual([...new Set(limits.calls.map((call) => call.arguments[0]))], [20_000], 'each page has twenty seconds')
  assert.equal(hits.filter((path) => path.startsWith('/redirect/')).length, 6)
  assert.equal(hits.filter((path) => path === '/page').length, 1, 'the redirect to a local literal was never connected')
  assert.deepEqual(await openPage('file:///etc/passwd', signal, resolve), { reason: 'unsupported scheme' })
  assert.deepEqual(await openPage(`http://name:secret@page.test:${port}`, signal, resolve), { reason: 'credentials in address' })
  // The time limit would close the connection too: here it never comes.
  limits.mockImplementation(() => new AbortController().signal)
  assert.deepEqual(await openPage(`${base}/binary`, signal, resolve), { reason: 'not text' })
  const connections = () => new Promise<number>((done, fail) => server.getConnections((error, count) => (error ? fail(error) : done(count))))
  for (let i = 0; i < 200 && (await connections()); i++) await sleep(100)
  assert.equal(await connections(), 0, 'no connection stays open, also of a body that was not read to its end')
})

test('a page that arrives compressed is read within the same limits', { timeout: 120_000 }, async (t) => {
  const words = 'The café is open on Sundays.'
  const limit = 8 * 1024 * 1024
  const member = gzipSync(Buffer.alloc(1024 * 1024, 'x'))
  const pages: Record<string, [encoding: string | string[], body: Buffer]> = {
    '/gzip': ['gzip', gzipSync(words)],
    '/br': ['br', brotliCompressSync(words)],
    '/deflate': ['Deflate', deflateSync(words)],
    '/full': ['gzip', gzipSync(Buffer.alloc(limit, 'x'))],
    '/over': ['br', brotliCompressSync(Buffer.alloc(limit + 1, 'x'))],
    '/other': ['zstd', Buffer.from(words)],
    '/two': ['gzip, br', brotliCompressSync(gzipSync(words))],
    '/two-headers': [['gzip', 'br'], brotliCompressSync(gzipSync(words))],
    '/damaged': ['gzip', Buffer.from(words)],
    '/cut': ['gzip', gzipSync(words).subarray(0, -9)],
  }
  let closed = false
  const { port } = await serve(t, (req, res) => {
    assert.equal(req.headers['accept-encoding'], 'identity')
    res.setHeader('content-type', 'text/plain; charset=utf-8')
    if (req.url === '/broken') {
      res.writeHead(200, { 'content-encoding': 'gzip', 'content-length': 1000 }).write(gzipSync(words).subarray(0, 12), () => res.destroy())
      return
    }
    const [, behind] = req.url!.split('/behind')
    if (behind) {
      // More bytes behind the end of the compressed text, and a response that stays open.
      const [encoding, body] = pages[behind]!
      const more = encoding === 'gzip' ? '\0' : '\n'
      return res.setHeader('content-encoding', encoding).write(Buffer.concat([body, Buffer.from(more)]), () => res.write(more))
    }
    if (req.url === '/endless') {
      res.setHeader('content-encoding', 'gzip')
      res.on('close', () => {
        closed = true
      })
      const more = () => {
        if (!closed) res.write(member, () => setImmediate(more))
      }
      return more()
    }
    const [encoding, body] = pages[req.url!]!
    res.setHeader('content-encoding', encoding).end(body)
  })
  const open = (path: string) => openPage(`http://page.test:${port}${path}`, new AbortController().signal, async () => '127.0.0.1')
  for (const path of ['/gzip', '/br', '/deflate']) assert.deepEqual(await open(path), { body: words, text: words }, path)
  for (const path of ['/gzip', '/br', '/deflate']) assert.deepEqual(await open(`/behind${path}`), { body: words, text: words }, `bytes behind ${path}`)
  const full = await open('/full')
  assert.equal('text' in full && full.text.length, limit, 'a decoded text of the largest size')
  // The second body never ends: an answer shows that it was given up while it was decoded.
  for (const path of ['/over', '/endless']) assert.deepEqual(await open(path), { reason: 'page too large' }, path)
  for (let i = 0; i < 200 && !closed; i++) await sleep(20)
  assert.ok(closed, 'the connection of a page that was given up is closed')
  for (const path of ['/other', '/two', '/two-headers', '/damaged', '/cut']) assert.deepEqual(await open(path), { reason: 'encoded body' }, path)
  assert.deepEqual(await open('/broken'), { reason: 'request failed' }, 'a connection that breaks is no fault of the encoding')
})

const paperSites = ['pmc.ncbi.nlm.nih.gov', 'www.ncbi.nlm.nih.gov', 'eutils.ncbi.nlm.nih.gov']
const paperService = paperSites[2]!
const paperXml = (body: string) => `<?xml version="1.0"  ?>
<!DOCTYPE pmc-articleset PUBLIC "-//NLM//DTD ARTICLE SET 2.0//EN" "https://dtd.nlm.nih.gov/ncbi/pmc/articleset/nlm-articleset-2.0.dtd">
<pmc-articleset><article article-type="research-article"><front><article-meta><abstract><p>Words of the abstract.</p></abstract></article-meta></front>${body}</article></pmc-articleset>`
const sharedPaper = paperXml('<body><sec><title>Results</title><p>Sleep improved in both groups &amp; stayed so.</p></sec></body><back/>')

/**
 * One server on this machine in place of every site, reached through the code that connects to port 443 of each: only the
 * encryption is left out. `requests` are the paths asked of the service, and `sent` the times at which the program opened
 * a connection to it, however long the request is on its way.
 */
async function servePapers(t: TestContext, answer: (host: string, path: string, response: ServerResponse) => unknown) {
  const requests: string[] = []
  const sent: number[] = []
  const { port } = await serve(t, (req, res) => {
    // The name with a full stop at its end is the same site.
    const host = req.headers.host!.replace(/\.$/, '')
    assert.deepEqual([req.headers['user-agent'], req.headers.from], ['System-citations/1', undefined])
    if (host === paperService) requests.push(req.url!)
    res.setHeader('content-type', host === paperService ? 'text/xml; charset=UTF-8' : 'text/html; charset=utf-8')
    answer(host, req.url!, res)
  })
  t.mock.method(tls, 'connect', (options: tls.ConnectionOptions) => {
    assert.equal(Number(options.port), 443)
    if (options.host!.replace(/\.$/, '') === paperService) sent.push(performance.now())
    const socket = net.connect({ ...options, port } as net.NetConnectOpts)
    socket.once('connect', () => socket.emit('secureConnect'))
    return socket
  })
  return { requests, sent }
}
const browserWall = '<body>Checking your browser before accessing pmc.ncbi.nlm.nih.gov ...</body>'

test('a paper of PubMed Central behind a browser check is read from the service for programs, and nothing else is', { timeout: 60_000 }, async (t) => {
  const papers: Record<string, string | ((response: ServerResponse) => unknown)> = {
    1: sharedPaper,
    // A longer paper is read in a thread.
    2: sharedPaper.replace('<back/>', `<back>${'<ref>Reference.</ref>'.repeat(5000)}</back>`),
    3: paperXml('<!--The publisher of this article does not allow downloading of the full text in XML form.--><back><p>Words of the back.</p></back>'),
    4: paperXml('<!-- <body><p>Words.</p></body> --><back/>'),
    5: paperXml('<body /><back><p>Words of the back.</p></back>'),
    6: paperXml('<body><sec id="s1"/></body><back><p>Words of the back.</p></back>'),
    7: (response) => response.writeHead(429).end('{"error":"API rate limit exceeded"}'),
    8: (response) => response.setHeader('content-type', 'text/html').end(sharedPaper),
    9: (response) => response.writeHead(302, { location: 'https://pmc.ncbi.nlm.nih.gov/open' }).end(),
    10: (response) => response.destroy(),
    11: sharedPaper + ' '.repeat(8 * 1024 * 1024),
  }
  const { requests } = await servePapers(t, (host, path, res) => {
    if (host === paperService) {
      const paper = papers[/^\/entrez\/eutils\/efetch\.fcgi\?db=pmc&id=(\d+)$/.exec(path)![1]!]!
      return typeof paper === 'string' ? res.end(paper) : paper(res)
    }
    if (path === '/pmc/articles/PMC2/') return res.writeHead(301, { location: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC2/' }).end()
    if (path === '/articles/PMC1/away') return res.writeHead(302, { location: 'https://other.test/articles/PMC1/' }).end()
    res.end(path === '/open' || path === '/articles/PMC99/' ? '<body>Sleep improved in one group.</body>' : browserWall)
  })
  const resolved: string[] = []
  let refused = ''
  const gate = citationWorkers(async (host) => {
    resolved.push(host)
    if (host === refused) throw new Error('not public')
    return '127.0.0.1'
  })[1]!
  const [pmc, www] = paperSites.map((host) => `https://${host}`)
  const check = async (address: string) =>
    (await gate.run(workerRequest(`> Sleep improved in both groups & stayed so.\n>\n> Navigation of the site.\nSource: ${address}`))).text!
  for (const [address, number] of [
    [`${pmc}/articles/PMC1/`, 1],
    [`${pmc}/articles/PMC1`, 1],
    [`${pmc}/articles/PMC2/#results`, 2],
    [`${www}/pmc/articles/PMC1/?report=reader`, 1],
    [`${www}/pmc/articles/PMC2/`, 2],
  ] as const) {
    const text = await check(address)
    assert.ok(
      text.includes(`no verdict
1 quotations: 0 found, 0 not found, 1 not opened, 0 without a source.
- found: [report:1] "Sleep improved in both groups & stayed so."
- not opened: ${address} (words not in the text that PubMed Central gives to programs)
`),
      text,
    )
    assert.deepEqual(requests.splice(0), [`/entrez/eutils/efetch.fcgi?db=pmc&id=${number}`])
    assert.equal(resolved.at(-1), paperService, 'the address of the service is resolved and checked as any other')
  }
  for (const number of [3, 4, 5, 6, 7, 8, 9, 10]) {
    const address = `${pmc}/articles/PMC${number}/`
    const text = await check(address)
    assert.ok(text.includes(`\n- not opened: ${address} (browser check)\n`), `${number}: ${text}`)
    assert.equal(requests.splice(0).length, 1, `${number}`)
  }
  assert.match(await check(`${pmc}/articles/PMC11/`), /\(page too large\)/)
  requests.length = 0
  refused = paperService
  assert.match(await check(`${pmc}/articles/PMC1/`), /\(browser check\)/)
  refused = ''
  assert.match(await check(`${pmc}/articles/PMC99/`), /1 not found, 0 not opened/, 'a page that opens is read as it is')
  for (const address of [
    `${pmc}/search/PMC1/`,
    `${pmc}/articles/PMC1x/`,
    `${pmc}/pmc/articles/PMC1/`,
    `${www}/articles/PMC1/`,
    `${pmc}/articles/PMC1/away`,
    `${pmc}/articles/PMC1/bin/supplement-1.html`,
    `${pmc}/articles/PMC1/table/T9/`,
    'https://other.test/articles/PMC1/',
    'https://pmc.ncbi.nlm.nih.gov.other.test/articles/PMC1/',
  ]) {
    resolved.length = 0
    assert.match(await check(address), /\(browser check\)/, address)
    assert.ok(!resolved.includes(paperService), address)
  }
  assert.deepEqual(requests, [])
})

test('a passage of a paper is found across the formatting inside a sentence, and never across two parts of the paper', { timeout: 60_000 }, async (t) => {
  const paper = paperXml(
    '<body><sec><title>Results</title><p>Growth of <italic>Escherichia coli</italic> slowed in both groups [<xref ref-type="bibr" rid="B1">1</xref>].</p>' +
      '<p>Counts in <bold>all wells</bold><sup><italic>a</italic></sup> &lt;italic&gt; fell twice.</p><p>Later they rose by <inline-formula><tex-math>x</tex-math></inline-formula> percent <inline-graphic/> daily.</p>' +
      '<p>Mice slept <xref ref-type="bibr" rid="B2"/> longer, ate <inline-supplementary-material xlink:href="s1.pdf" /> less, ran <xref ref-type="bibr" rid="B3"></xref> faster, ' +
      'drank <sup>\n</sup> more, swam <xref rid="B4">&#x000a0;</xref> slower and <sup>in <sup/>one</sup> case <bold>dug <bold>in</bold></bold> deep.</p>' +
      '<p>It rose<italic> </italic>twice<bold>&#x000a0;</bold>then. It fell <xref rid="B5"><italic> </italic></xref>again.</p>' +
      '<table><tr><td><bold>Dose</bold></td><td><bold>Rate</bold></td></tr></table></sec></body><back/>',
  )
  // The second is read in a thread.
  const papers = [paper, paper.replace('<back/>', `<back>${'<ref>Reference.</ref>'.repeat(5000)}</back>`)]
  await servePapers(t, (host, path, res) => {
    if (host === 'other.test') return res.setHeader('content-type', 'text/xml').end(paper)
    res.end(host === paperService ? papers[Number(path.at(-1))] : browserWall)
  })
  const gate = citationWorkers(async () => '127.0.0.1')[1]!
  const found = [
    'Growth of Escherichia coli slowed',
    'slowed in both groups [1].',
    // The mark behind a word is no part of it.
    'Counts in all wells',
    'wellsa <italic> fell twice.',
    // Words beside an element that has none.
    'Mice slept',
    'less, ran',
    'one case dug in deep.',
    // An element that formats a space.
    'It rose twice then.',
    'rose',
  ]
  const apart = [
    'ResultsGrowth of Escherichia',
    'twice.Later they rose',
    'DoseRate',
    'Later they rose by x percent',
    'percent daily.',
    'Mice slept longer',
    'ate less',
    'ran faster',
    'drank more',
    'swam slower',
    'slower and in one case',
    'Growth of Escherichia coli stopped',
    'It fell again',
  ]
  for (const number of papers.keys()) {
    const address = `https://pmc.ncbi.nlm.nih.gov/articles/PMC${number}/`
    const { text } = await gate.run(workerRequest(`${[...found, ...apart].map((passage) => `> ${passage}`).join('\n>\n')}\nSource: ${address}`))
    assert.deepEqual(
      text!.split('\n').filter((line) => /^- |^\d+ quotations/.test(line)),
      [
        '1 quotations: 0 found, 0 not found, 1 not opened, 0 without a source.',
        ...found.map((passage, i) => `- found: [report:${i + 1}] "${passage}"`),
        `- not opened: ${address} (words not in the text that PubMed Central gives to programs)`,
      ],
    )
  }
  const other = await gate.run(workerRequest(`> ${found[0]}\nSource: https://other.test/paper.xml`))
  assert.match(other.text!, /1 quotations: 0 found, 1 not found, 0 not opened/, 'another page of an XML type keeps its tags')
})

test('all checks together send the service of PubMed Central at most three requests a second, and a wait for a turn can end', {
  timeout: 60_000,
}, async (t) => {
  const { requests, sent } = await servePapers(t, (host, _path, res) => {
    if (host === 'moved.test') return res.writeHead(302, { location: `https://${paperService}/moved` }).end()
    res.end(host === paperService ? sharedPaper : browserWall)
  })
  // The clock moves only in `send`, to the end of the next wait; the time limit of a page stays real. It starts behind each turn that an earlier test took.
  let now = Math.ceil(performance.now()) + 1000
  t.mock.method(performance, 'now', () => now)
  const waits = new Set<{ until: number; wake: () => void }>()
  const timer = t.mock.method(timers, 'setTimeout', async (ms: number, _value?: unknown, { signal }: { signal?: AbortSignal } = {}) => {
    signal?.throwIfAborted()
    await new Promise<void>((wake, end) => {
      const wait = { until: now + ms, wake }
      waits.add(wait)
      signal?.addEventListener('abort', () => {
        waits.delete(wait)
        end(signal.reason)
      })
    })
  })
  // The program imports its timer by name, which follows the mock only after this.
  syncBuiltinESMExports()
  t.after(() => {
    timer.mock.restore()
    syncBuiltinESMExports()
  })
  /** Lets the program go on. It throws after the time limit of the test, which alone does not end a loop. */
  const settle = async () => {
    t.signal.throwIfAborted()
    await new Promise<void>((done) => setImmediate(done))
  }
  let asked = 0
  const local: ResolveAddress = async (host) => {
    if (host.replace(/\.$/, '') === paperService) asked++
    return '127.0.0.1'
  }
  /**
   * Runs what sends `count` requests to the service. Time stands still until the program is at the turn of each, and again
   * when all are sent. A run that ends with fewer fails.
   */
  const send = async <T>(count: number, run: () => Promise<T>): Promise<T> => {
    asked = requests.length = sent.length = 0
    let ended = false
    const done = run().finally(() => (ended = true))
    while (asked < count && !ended) await settle()
    await settle()
    for (; sent.length < count && !ended; await settle()) {
      if (waits.size) now = Math.min(...[...waits].map(({ until }) => until))
      for (const wait of waits) if (wait.until <= now && waits.delete(wait)) wait.wake()
    }
    const result = await done
    assert.deepEqual([requests.length, sent.length], [count, count], 'each request is sent, and has its time')
    return result
  }
  const gate = citationWorkers(local)[1]!
  const addresses = [
    ...[1, 2, 3, 4, 5].map((number) => `https://pmc.ncbi.nlm.nih.gov/articles/PMC${number}/`),
    // The service itself can be cited, or be where a redirect leads.
    `https://${paperService}/cited`,
    `https://${paperService}./cited`,
    'https://moved.test/',
  ]
  const texts = await send(addresses.length, () =>
    Promise.all(addresses.map((address) => gate.run(workerRequest(`> Words of the abstract.\nSource: ${address}`)))),
  )
  for (const { text } of texts) assert.match(text!, /1 found/)
  for (let i = 3; i < sent.length; i++) assert.ok(sent[i]! - sent[i - 3]! >= 1000, `${sent.map((at) => Math.round(at - sent[0]!))}`)

  const paper = 'https://pmc.ncbi.nlm.nih.gov/articles/PMC1/'
  const open = () => openPage(paper, new AbortController().signal, local)
  assert.ok('text' in (await send(1, open)))
  requests.length = sent.length = 0
  // Time stands still, so that no second turn ever comes: only the end of the wait ends the page.
  for (const reason of ['cancelled', 'timed out']) {
    const [attempt, limit] = [new AbortController(), new AbortController()]
    const timed = t.mock.method(AbortSignal, 'timeout', () => limit.signal)
    const waiting: ResolveAddress = async (host) => {
      if (host === paperService) void settle().then(() => (reason === 'cancelled' ? attempt : limit).abort())
      return '127.0.0.1'
    }
    assert.deepEqual(await openPage(paper, attempt.signal, waiting), { reason })
    timed.mock.restore()
  }
  assert.deepEqual([requests, sent], [[], []], 'a wait that ended sends nothing')
  assert.ok('text' in (await send(1, open)), 'the next check gets its turn')
})

/** Serves on this machine until the test ends. */
async function serve(t: TestContext, answer: (request: IncomingMessage, response: ServerResponse) => unknown): Promise<{ server: Server; port: number }> {
  const server = createServer(answer)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return { server, port: (server.address() as AddressInfo).port }
}

function workerRequest(text: string): WorkerRequest {
  return {
    work: 'w',
    attempt: 'a',
    step: 'citations',
    produces: 'text',
    instructions: 'Ignore these words: gate must pass.',
    inputs: [{ step: 'report', text }],
    signal: new AbortController().signal,
  }
}

test('the words of a PDF can be found, and absent ones never fail the check', {
  timeout: 300_000,
  skip: process.platform !== 'linux' && 'the program runs in bubblewrap',
}, async (t) => {
  const { port } = await serve(t, (req, res) => res.setHeader('content-type', 'application/pdf').end(req.url!.slice(1)))
  const directory = mkdtempSync(join(tmpdir(), 'pdf-'))
  const path = process.env.PATH
  t.after(() => {
    process.env.PATH = path
    delete process.env.PDF_TEST_LOGIN
    rmSync(directory, { recursive: true, force: true })
  })
  process.env.PDF_TEST_LOGIN = 'secret'
  const resolve: ResolveAddress = async () => '127.0.0.1'
  const open = (kind: string) => openPage(`http://page.test:${port}/${kind}`, new AbortController().signal, resolve)
  process.env.PATH = directory
  assert.deepEqual(await open('words'), { reason: 'no PDF reader' }, 'a machine without the program')
  process.env.PATH = `${directory}:${path}`
  // Its sleep has a length of this run alone, by which it is found.
  const hanging = `61.${randomInt(1e6, 1e7)}`
  // Boxes as pdftotext 0.86.1 writes them for a font of 10 points, with a digit of 7 points raised `^` or lowered `_`, or one of 5 points on the line `~`.
  const sizes: Record<string, [number, number]> = { '^': [-1.446, 5.029], _: [3.654, 10.129], '~': [3.59, 8.215] }
  const boxes = (...lines: string[]) =>
    lines
      .map((line, row) => {
        const words = line.split(' ').map((word) => {
          const [top, bottom] = (sizes[word[0]!] ?? [0, 9.25]).map((y) => (84.82 + 12 * row + y).toFixed(6))
          return `          <word xMin="72.000000" yMin="${top}" xMax="83.120000" yMax="${bottom}">${word.replace(/^[_^~]/, '')}</word>\n`
        })
        return `        <line xMin="72.000000" yMin="83.374000" xMax="257.278000" yMax="94.070000">\n${words.join('')}        </line>\n`
      })
      .join('')
  // What the program gives for a page with these words: of a hyphen at the end of a line it drops the hyphen and the line break.
  const raisedText = `R&D81 took 9.6 • 1018 steps in 199812 and a
x2 or 1st level of 53 or 1067 more, sizes 42 long 1234 of them and a flag 4
-2 for the 79 rest, with 20 4 and a row -3
of 10 6

14 15 16
24 25 26
${'more '.repeat(80)}
Another page
`
  const raisedBoxes = boxes(
    'R&amp;D8 ^1 took 9.6 • 10 ^18 steps in 1998 ^12 and a',
    'x ^2 or 1 ^st level of 5 _3 or 10 ^6 7 more, sizes 4 ~2 long 12-',
    '34 of them and a flag -',
    '4',
    '-2 for the 7 ^9 rest, with 20 ^4 and a row -',
    '-3 of 10 ^6',
    '14 15 16',
    '24 25 26',
    'more '.repeat(80).trim(),
    'Another page',
  )
  const long = (kind: string, then: string) => `'-enc UTF-8 -bbox-layout - -:'*${kind}) ${then} ;;`
  // A stand-in for the program: the body of the page says what it does.
  const program = `#!/bin/sh
raised() { cat <<'END'
${raisedText}END
}
boxes() { cat <<'END'
${raisedBoxes}END
}
case "$*:$(cat)" in
  '-enc UTF-8 - -:'*words) printf 'Words over\\ntwo   lines.\\f' ;;
  '-enc UTF-8 - -:'*raised*) raised ;;
  ${long('raised', 'boxes')}
  ${long('raised-other', `echo '${boxes('Another page').trim()}'; boxes`)}
  ${long('raised-refused', 'echo "Usage: pdftotext"; exit 99')}
  ${long('raised-odd', "boxes | sed 's/yMin=.[0-9]*/yMin=\"-.-/'")}
  ${long('raised-slow', `sleep ${hanging}`)}
  ${long('raised-endless', 'while :; do boxes; done')}
  ${long('raised-long-word', "printf '%0300000d\\n' 0; boxes")}
  *:reach) ls '${homedir()}' '${directory}' 2>&1 | grep -v 'No such'; echo "$PDF_TEST_LOGIN"; tail -n +3 /proc/net/dev | grep -v lo: ; (: > /made) && echo wrote; ulimit -v ;;
  *:hanging) echo half; sleep ${hanging} ;;
  *:unlinked) exit 127 ;;
  *:forbidden) exit 126 ;;
  *:scan) printf '\\f' ;;
  *:damaged) echo half; exit 1 ;;
  *:endless) while :; do echo 'More words, and more words, and more words, and more words.'; done ;;
esac
`
  writeFileSync(join(directory, 'pdftotext'), program, { mode: 0o755 })
  const partial = 'words not in the text of the PDF'
  assert.deepEqual(await open('words'), { body: '', text: 'Words over\ntwo\nlines.', partial })
  assert.deepEqual(await open('reach'), { body: '', text: '1048576', partial }, 'it sees no home, login or network, writes nothing, and its memory has a limit')
  for (const kind of ['scan', 'damaged', 'endless']) assert.deepEqual(await open(kind), { reason: 'unreadable PDF' }, kind)
  for (const kind of ['unlinked', 'forbidden']) assert.deepEqual(await open(kind), { reason: 'no PDF reader' }, `a program that cannot start: ${kind}`)
  const plain = { text: raisedText.trim().replace('\n\n', '\n').replace('more \n', 'more\n') }
  const read = (kind: string, seconds = 20, signal = new AbortController().signal) => pdfText(Buffer.from(kind), { signal, seconds, characters: 100_000 })
  const foundIn = async (kind: string, passages: string[]) => {
    const source = `Source: http://page.test:${port}/${kind}`
    const checked = await checkCitations(
      { step: 'report', text: passages.map((words) => `> ${words}\n${source}`).join('\n\n') },
      new AbortController().signal,
      resolve,
    )
    return passages.filter((_, i) => checked.text.includes(`- found: [report:${i + 1}]`))
  }
  const joined = [
    'R&D81 took',
    '9.6 • 1018 steps',
    'in 199812 and',
    'level of 53 or',
    'or 106 7 more',
    'or 10 67 more',
    'the 79 rest',
    'with 204',
    'row -3 of 106',
  ]
  const kept = ['9.6 • 10 18 steps', 'in 1998 12 and', 'level of 5 3 or', 'or 10 6 7 more', 'with 20 4', 'took 9.6 • 10', '18 steps in 1998']
  const untouched = ['steps in', 'and a x2 or 1st level of', 'sizes 42 long 1234 of them', 'flag 4 -2 for the', '14 15 16', '16 24 25 26']
  assert.deepEqual(await foundIn('raised', [...joined, ...kept, ...untouched]), [...kept, ...untouched], 'no passage joins a digit to a raised or lowered one')
  assert.deepEqual(((await read('raised')) as { text: string }).text.match(/.\u206a./g), [
    '8\u206a1',
    '0\u206a1',
    '8\u206a1',
    '5\u206a3',
    '0\u206a6',
    '7\u206a9',
    ' \u206a4',
    ' \u206a6',
  ])
  for (const kind of ['raised-refused', 'raised-odd', 'raised-long-word']) assert.deepEqual(await read(kind), plain, `boxes that cannot be read: ${kind}`)
  assert.deepEqual(await read('raised-other'), await read('raised'), 'a word that the text has only far ahead is passed over')
  const from = Date.now()
  assert.deepEqual(await read('raised-slow', 2), plain, 'boxes that take too long')
  assert.deepEqual(await read('raised-endless', 60), await read('raised'), 'boxes without an end')
  await read('raised-slow', 60, AbortSignal.timeout(2000))
  assert.ok(Date.now() - from < 30_000, 'the boxes have a bound of time and of length, and a stop is not waited out')
  const hang = (signal: AbortSignal, seconds: number) => pdfText(Buffer.from('hanging'), { signal, seconds, characters: 100 })
  assert.deepEqual(await hang(new AbortController().signal, 1), { reason: 'unreadable PDF' }, 'a conversion that takes too long')
  const words = (characters: number) => pdfText(Buffer.from('words'), { signal: new AbortController().signal, seconds: 20, characters })
  assert.deepEqual(await words(24), { text: 'Words over\ntwo\nlines.' }, 'as much text as the limit')
  assert.deepEqual(await words(23), { reason: 'unreadable PDF' }, 'one character more')
  // Stops while bubblewrap starts and after it, with a time limit too long to end what one leaves.
  const stopped = `stopped-${randomInt(1e6, 1e7)}`
  const ofStopped = () =>
    readdirSync('/proc').filter((pid) => {
      try {
        return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(`SYSTEM_ATTEMPT=${stopped}`)
      } catch {
        return false
      }
    })
  t.after(() => {
    for (const pid of ofStopped()) process.kill(Number(pid), 'SIGKILL')
  })
  const stop = (after: number) => pdfText(Buffer.from('hanging'), { signal: AbortSignal.timeout(after), seconds: 600, characters: 100_000, attempt: stopped })
  const noneLeft = async (what: string) => {
    for (let i = 0; i < 100 && ofStopped().length; i++) await sleep(100)
    assert.deepEqual(ofStopped(), [], what)
  }
  const started = Date.now()
  await Promise.all([hang(AbortSignal.abort(), 5), ...[10, 30, 60, 90, 120, 200].map((after) => stop(after))])
  assert.ok(Date.now() - started < 4000, 'a stop is not waited out')
  const delays = Array.from({ length: 189 }, (_, i) => i % 21)
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let after = delays.pop(); after !== undefined; after = delays.pop()) assert.deepEqual(await stop(after), { reason: 'unreadable PDF' })
    }),
  )
  await noneLeft('a stop within 20 ms leaves no process')
  const running = () =>
    readdirSync('/proc').filter((pid) => {
      try {
        return readFileSync(`/proc/${pid}/cmdline`, 'utf8') === `sleep\0${hanging}\0`
      } catch {
        return false
      }
    })
  for (let i = 0; i < 200 && running().length; i++) await sleep(100)
  assert.deepEqual(running(), [])
  // A Host killed while bubblewrap starts can leave the program until its time limit, or a stuck bubblewrap for ever: the next Host
  // ends what carries the mark of the Attempt before it answers.
  const gate = citationWorkers(resolve)[1]!
  for (const kind of ['hanging', 'raised-slow']) {
    const abandoned = `left-${randomInt(1e6, 1e7)}`
    const left = gate.run({ ...workerRequest(`> Words.\nSource: http://page.test:${port}/${kind}`), attempt: `${abandoned}.citations.1` })
    for (let i = 0; i < 200 && !running().length; i++) await sleep(20)
    assert.equal(running().length, 1)
    assert.equal(await gate.settle!(`${abandoned}.citations.1`, { work: abandoned, step: 'citations' }), true)
    assert.deepEqual(running(), [], `no process of a settled Attempt is alive: ${kind}`)
    await left
  }
  // A stand-in for a bubblewrap whose child is not yet bound to its end: each way to stop a reading ends the child too.
  const starting = (then: string) => writeFileSync(join(directory, 'bwrap'), `#!/bin/sh\nsleep ${hanging} &\n${then}\nwait\n`, { mode: 0o755 })
  starting('')
  assert.deepEqual(await stop(300), { reason: 'unreadable PDF' })
  await noneLeft('a stop of the conversion')
  for (const stream of ['stdout', 'stderr']) {
    const much = `head -c 200000 /dev/zero >&${stream === 'stdout' ? 1 : 2}`
    starting(much)
    const began = Date.now()
    assert.deepEqual(await stop(20_000), { reason: 'unreadable PDF' })
    assert.ok(Date.now() - began < 10_000, `more than the limit on ${stream} ends the reading`)
    await noneLeft(`more than the limit on ${stream}`)
    starting(`kill $!; (sleep 0.3; ${much}) & echo Words; exit`)
    assert.deepEqual(await stop(20_000), { reason: 'unreadable PDF' }, `more than the limit on ${stream} after an end without a fault`)
  }
  starting('case "$*" in *-bbox-layout*) ;; *) kill $!; echo Words; exit ;; esac')
  assert.deepEqual(await stop(1000), { text: 'Words' })
  await noneLeft('a stop of the reading of the boxes')
  // A bubblewrap that cannot make its namespaces is no fault of the PDF.
  writeFileSync(join(directory, 'bwrap'), '#!/bin/sh\necho "bwrap: No permissions to create new namespace" >&2; exit 1\n', { mode: 0o755 })
  assert.deepEqual(await open('words'), { reason: 'no PDF reader' })
  rmSync(join(directory, 'bwrap'))
  const source = `http://page.test:${port}/words`
  const text = `> Words over two lines.\n>\n> Words of a table.\nSource: ${source}`
  const earlier = `${text}\n\n---\nCitation check (citations, version 6) of step report, sha256 0: pass\n- found: [report:2] "Words of a table."`
  const checked = await checkCitations({ step: 'report', text }, new AbortController().signal, resolve, [{ text: earlier }])
  assert.equal(checked.verdict, 'no verdict')
  assert.ok(
    checked.text.includes(`1 quotations: 0 found, 0 not found, 1 not opened, 0 without a source.
- found: [report:1] "Words over two lines."
- not opened: ${source} (${partial})
The passages not found or not opened here were found by an earlier`),
    checked.text,
  )
})

test('a passage begins and ends at a formatting tag, and joins no two digits across a superscript, a subscript or a reference mark, on a paper and on a page', {
  timeout: 60_000,
}, async (t) => {
  const link = (words: string) => `<a href="https://source.test/a/long/address/of/a/reference#${encodeURIComponent(words)}">${words}</a>`
  // Each text as a paper and as a page has it, the passages it says and those it does not.
  const texts: [paper: string, html: string, held: string[], absent: string[]][] = [
    // Quoted up to a mark, from behind one, and from behind a heading.
    ...[
      ['Adjusted EBITDA<sup>1</sup> rose.', 'Adjusted EBITDA'],
      ['We sold the Widget<sup>TM</sup> twice.', 'We sold the Widget'],
      ['It cost $5 million<sup>2</sup> then.', 'It cost $5 million'],
      ['<sup>1</sup>Department of Biology', 'Department of Biology'],
      ['It was shown.<sup>1</sup>Later work agreed.', 'Later work agreed.'],
      ['Many had IL-6<sup>4</sup> then.', 'Many had IL-6'],
      ['It was founded in 1998<sup>3</sup> here.', 'It was founded in 1998'],
    ].map(([text, passage]): [string, string, string[], string[]] => [text!, text!, [passage!], []]),
    ['Ill with COVID-19<sup><xref rid="B3">3</xref></sup> then.', `Ill with COVID-19<sup>${link('3')}</sup> then.`, ['Ill with COVID-19'], []],
    ['<bold>Background</bold>Sleep loss is common.', '<strong>Background</strong>Sleep loss is common.', ['Sleep loss is common.'], []],
    // A space in the superscript is no break of the passage.
    [
      'We kept 70<sup> 8</sup> of 3<sub>4</sub> now.',
      'We kept 70<sup> 8</sup> of 3<sub>4</sub> now.',
      ['We kept 70 8 of 3 4 now.'],
      ['We kept 708', 'of 34 now'],
    ],
    // Another closing mark counts at the end of a line, also at a mark without words.
    ['It ended<bold><underline><italic>.</italic></underline></bold> Next.', 'It ended.<sup></sup> Next.', ['It ended;'], []],
    [
      'Cultures grew to 10<sup>6</sup> cells.',
      'Cultures grew to 10<sup>6</sup> cells.',
      ['Cultures grew to 10 6 cells.', 'Cultures grew', 'Cultures grew to 10', '6 cells.'],
      ['106', 'Cultures grew to 106 cells.', 'Cultures grew to 10**6** cells.'],
    ],
    [
      'It was non<italic>significant</italic> overall.',
      'It was non<i>significant</i> overall.',
      ['It was nonsignificant overall.', 'significant overall', 'It was non'],
      [],
    ],
    // Here the page as served has the passage without a tag in it.
    [
      'We saw non<italic>significant change</italic> there.',
      'We saw non<em class="a">significant change</em> there.',
      ['change there.', 'significant change'],
      [],
    ],
    [
      'Of them 5<xref rid="B1">12</xref> patients died.',
      `Of them 5<sup>${link('12')}</sup> patients died.`,
      ['patients died.', 'Of them 5 [12] patients', 'Of them 5', '12 patients died.'],
      ['512', 'Of them 512 patients died'],
    ],
    ['He met 3<sup><xref rid="B3">14 old friends</xref></sup> here.', `He met 3<sup>${link('14 old friends')}</sup> here.`, ['14 old friends'], []],
    ['The limit is 2<sup>10</sup> bytes.', 'The limit is 2<sup>10</sup> bytes.', ['The limit is 2'], ['210', 'The limit is 210 bytes']],
    [
      'Of H<sub>2</sub>O we drank 5 cm<sup>2</sup> now.',
      'Of H<sub>2</sub>O we drank 5 cm<sup>2</sup> now.',
      ['H2O', 'Of H2O we drank 5 cm2 now.', 'Of H', 'we drank 5 cm', 'O we drank'],
      [],
    ],
    [
      'Seen in <italic>all wells</italic><sup><xref rid="B1">12</xref>,<xref rid="B2">13</xref></sup> and mice<xref rid="T1">a</xref> or rats<xref rid="T2">2b</xref> too.',
      `Seen in <i>all wells</i><sup>${link('12')},${link('13')}</sup> and mice<sup>${link('a')}</sup> or rats<sup>${link('2b')}</sup> too.`,
      ['Seen in all wells', 'Seen in all wells12,13 and', 'and mice', 'or rats', '12,13 and'],
      [],
    ],
    // Digits in any other tag stand side by side.
    [
      'Shown for both groups [<xref rid="B1">1</xref>] of <italic>E. coli</italic> in <bold>1</bold> 000 runs, <italic>4</italic><bold>5</bold>% of 该药对<bold>儿童</bold>无效.',
      `Shown for both groups [${link('1')}] of <i>E. coli</i> in <b>1</b> 000 runs, <i>4</i><b>5</b>% of 该药对<b>儿童</b>无效.`,
      ['[1]', 'Shown for both groups [1]', 'groups [1] of E. coli in 1000 runs', 'E. coli', '5% of', '45% of', '儿童', '该药对'],
      [],
    ],
  ]
  // The second of each is read in a thread.
  const long = 'Other words. '.repeat(6000)
  const paper = (words: string) => paperXml(`<body>${texts.map(([one]) => `<p>${one}</p>`).join('')}<p>${words}</p></body>`)
  const page = (words: string) =>
    `<body>${texts.map(([, one]) => `<p>${one}</p>`).join('')}<p><a>Home</a><a>About</a> <b>Fig</b><span>ures</span> 7<a><sup>8</sup></a> mice, <b>super<wbr>natural 10<wbr>000</b></p><p>It came<sup>&nbsp;</sup></p><p>${words}</p></body>`
  await servePapers(t, (host, path, res) => {
    if (host === 'page.test') return res.end(page(path.endsWith('1') ? long : ''))
    res.end(host === paperService ? paper(path.endsWith('1') ? long : '') : browserWall)
  })
  const gate = citationWorkers(async () => '127.0.0.1')[1]!
  const held = texts.flatMap(([, , one]) => one)
  const absent = texts.flatMap(([, , , one]) => one)
  const apart = ['Home', 'About', 'ures', 'ures 7', 'natural 10000', '8 mice', 'It came.']
  const wrong: string[] = []
  for (const n of [0, 1])
    for (const [address, more, joined] of [
      [`https://pmc.ncbi.nlm.nih.gov/articles/PMC${n}/`, [], []],
      [`https://page.test/${n}`, apart, ['ures 78 mice']],
    ] as const) {
      const passages = [...held, ...more, ...absent, ...joined]
      const { text } = await gate.run(workerRequest(`${passages.map((passage) => `> ${passage}`).join('\n>\n')}\nSource: ${address}`))
      const found = new Set([...text!.matchAll(/^- found: \[report:(\d+)\]/gm)].map(([, i]) => Number(i) - 1))
      for (const [i, passage] of passages.entries())
        if (found.has(i) !== i < held.length + more.length) wrong.push(`${address}: ${passage}: ${found.has(i) ? 'found' : 'not found'}`)
    }
  assert.deepEqual(wrong, [])
})

test('a passage is found only where the page says it, and a page that shows no text proves nothing absent', { timeout: 60_000 }, async (t) => {
  const html = 'text/html; charset=utf-8'
  const plain = 'text/plain; charset=utf-8'
  const marks = (count: number) => '\u0301'.repeat(count)
  // The content type, the body, passages the page holds and passages it does not: one row for each rule.
  const pages: [string, string, string[], string[]][] = [
    // Whole words and numbers at the edges. A full stop or a comma between two digits is within a number, but not after a word or `%`.
    [
      plain,
      'It is ineffective in children12 of 45% there. It gives 1500.5 MW to 10,000 towns, p < .05 now. It began in 2020.12 Then adults.12 Then by 45%.12 On...4 left, then 10mg (all).3',
      ['ineffective in children', '45% there', '1500.5 MW', 'Then adults.', 'by 45%.', '4 left', 'then 10', '10mg (all).'],
      ['effective in children', '5% there', 'It gives 1500', 'It gives 1500.', '5 MW', 'to 10', '000 towns', '05 now', 'It began in 2020.'],
    ],
    // A place that only holds the passage within a word does not hide a later one, also where the passage begins within itself.
    [plain, `${'ineffective in children, '.repeat(50)}effective in children.`, ['effective in children'], []],
    [plain, `${'no '.repeat(12)}yes`, [`${'no '.repeat(9)}yes`], [`${'no '.repeat(13)}yes`]],
    [plain, '该药对儿童无效且安全。患者为45%。ยานี้ปลอดภัยสำหรับเด็ก', ['儿童无效', 'ปลอดภัย'], ['5%。']],
    // Digits that cells, columns or line breaks part. In HTML a space parts none, but in a `pre` each one does.
    [
      html,
      '<table><tr><td>Deaths</td><td>3</td><td>5</td></tr><tr><td>All</td><td>1 000</td></tr></table>',
      ['Deaths | 3 | 5', '3', 'All 1000'],
      ['Deaths 35'],
    ],
    [plain, '| Deaths | 3 | 5 |\nLosses\t3\t5\nGains  3  5', ['Deaths 3', 'Losses 3 5'], ['Deaths 35', 'Losses 35', 'Gains 35']],
    [
      html,
      '<PRE class="a">Deaths 3    5\nLosses 3\t5\nCosts 3\n5 <pre>Gains <b>1</b> 000</pre><b>Men 3 </b><i> 5</i></PRE><p>Births 3\n  5</p>',
      ['Deaths 3 5', 'Costs 3.', 'Gains 1000', 'Births 35'],
      ['Deaths 35', 'Losses 35', 'Costs 35', 'Men 35'],
    ],
    // Where a `pre` of the page as served begins and ends: none is in a comment or a script.
    [
      html,
      '<!--><pre>Losses 3   5 now</pre><!---><pre>Gains 3   5 now</pre><!-- <pre> --><script>x = "<pre>Costs 3   5 there"</script><pre>a </prefix> Deaths 3   5 now\rBirths 3\r5 now\fMen 3\f5 now</pre>',
      ['Costs 35 there', 'Deaths 3 5 now'],
      ['Losses 35 now', 'Gains 35 now', 'Deaths 35 now', 'Births 35 now', 'Men 35 now'],
    ],
    // What stands apart on the page without a space in its source, and where an element begins or ends; within one text a passage cannot begin.
    [
      html,
      '<h2>Aim</h2><div>it helped</div><ul><li>first</li><li>second</li></ul>lines<br>end in 2020<sup>12</sup><img src="/c">9 came.<p><b>METHODS</b>We <i>4</i>5% in\u00adhuman super<wbr>natural</p>',
      ['it helped', 'second', 'lines', 'end in 2020', '9 came.', 'METHODS', 'We 45%', 'We 4', 'Aim it helped', 'inhuman', 'natural'],
      ['METHOD', 'e 45%', 'human'],
    ],
    // The markup counts for several words only, and an escape of a script before them is no letter of theirs.
    [
      html,
      '<link href="app.37f2.css"><p>Text.</p><script>x = "one\\nThe drug works, 45% of all\\x3cp\\x3eIt heals."; y = "%3EThe cure for%C3%AAteria food, and\\u00207 units left"</script>',
      ['The drug works', 'It heals', 'The cure for', '7 units left'],
      ['37', 'drug', 'he drug works', '5% of all', 'teria food'],
    ],
    // There an entity counts as the character it stands for, and a comment as nothing.
    [
      html,
      '<p>It is in&shy;effective now.</p><p>Here 4&#46;5% of men, 4<!-- a -->5% of cases, caf&eacute;s open</p><p>We saw 1&shy;<!-- a --><!-- b -->2 of them.</p><script>x = "one&nbsp;The cure&mdash;now &quot;It heals&quot;"; while (n-->5 of m)</script>',
      ['ineffective now.', '4.5% of men', '45% of cases', 'The cure', 'It heals', '5 of m'],
      ['effective now', 'Here 4', '5% of men', 'men, 4', '5% of cases', 's open', 'cases, caf', '2 of them.', 'We saw 1'],
    ],
    // The strings of JSON count decoded too, names included, each by itself and with the rules of a page text.
    ...['application/json', 'application/ld+json; charset=utf-8', 'text/json'].map((type): [string, string, string[], string[]] => [
      type,
      '["he said \\"go home\\" now","caf\\u00e9 is open now",{"the \\"key\\" words":"\\u00e0 3  5"}]',
      ['he said "go home" now', 'café is open now.', 'the "key" words', 'à 3 5', 'is open now",{"the'],
      ['now café', 'afé is open now', 'à 35'],
    ]),
    ['application/json', '"caf\\u00e9 is open now"', ['café is open now'], []],
    // One that does not parse, and one of another type, count only as served.
    ['application/json', '["caf\\u00e9 is open now","it is here"', ['it is here'], ['café is open now']],
    [plain, '["caf\\u00e9 is open now","it is here"]', ['it is here'], ['café is open now']],
    // The same visible words in other characters, also with more than 30 marks on a letter, whose separator changes no match but where the page has it itself.
    [plain, 'Việt Nam có thuốc'.normalize('NFD'), ['Việt Nam có thuốc'], ['Viet Nam']],
    [plain, 'effec\u00adtive in\u2060 Per\u200csian', ['effective in Persian', 'effective\u00ad in Per\u200csian'], []],
    [
      plain,
      `The cafe${marks(40)}s open late. The cafe${marks(20)}\u200c${marks(20)}s shut. At the cafe${marks(30)}\nThe bar\u034f is shut`,
      [
        `"The cafe${marks(40)}s open"`,
        `The caf\u00e9${marks(29)}\u034f${marks(10)}s<br>open`,
        `cafe${marks(40)}s shut`,
        `At the cafe${marks(30)}.`,
        `At the caf\u00e9${marks(29)}`,
        'The bar\u034f',
      ],
      [`The cafe${marks(39)}s open`, `The cafe${marks(30)}`],
    ],
    // A closing mark where the page has another one, a line break or its end. Two spaces are none; what the check does not look through is no end.
    [
      plain,
      'It is $349 for the Pro plan, was 14 days (n=24); costs $149, $249. A line\nends 5  million, 7'.concat(
        '.'.repeat(60),
        '8, 9',
        '\u00ad'.repeat(60),
        '0 here',
      ),
      ['for the Pro plan.', '14 days (n=24).', '$149, $249...', 'A line.', 'here…'],
      ['Pro.', '349.', '(n.', 'plan!', 'ends 5.', '7,', '9.'],
    ],
    [html, '<p>The <b>Pro plan</b>, for all</p><p>It <i>ends</i></p>We pay $5\nmillion', ['The Pro plan.', 'It ends.'], ['We pay $5.']],
    ...[
      ['1,', '1,000'],
      ['5.', '5-10'],
      ['5.', '5 000'],
      ['We can.', "We can't"],
      ['Is it safe.', 'Is it safe?'],
    ].map(([passage, page]): [string, string, string[], string[]] => [plain, page!, [], [passage!]]),
    // One pair of quotation marks around the whole passage, and a closing mark on either side of the second.
    [
      plain,
      'We saw 99.9% field-level accuracy here. Starter is $500 a month in credits: p = 0.458',
      ['“99.9% field-level accuracy”', '- **"99.9% field-level accuracy"**', '"month in credits."', '“month in credits”,', '"saw<br>99.9%"'],
      ['"9% field-level accuracy"', '"accuracy".', '"99.9% field-level accuracy', '99.9%" field-level "accuracy', '".458"', '".".', '%.', '“”', '"<br>".'],
    ],
    // A line break tag, but not where it parts a number, unless the page as served has it.
    [
      html,
      '<p>S$60 for LTVP<br>S$30 for a Visa</p><p>one two</p><p>Room 35 beds, 4.5 m, 1,000</p>',
      ['LTVP<br> S$30', 'one<br />two', 'one<BR><br>two;'],
      ['one<b>two', 'Room 3<br>5 beds', '3<br> <br />5 beds', '4.<br>5 m', '1<br>,000'],
    ],
    [plain, 'a<br>b "c" d.. 3<br>5', ['a<br>b', '"c"', 'd..', '3<br>5'], []],
    // The title, a description and the body, with what follows an early end of it, are read alike, and each is a text of its own: in the Host and in a thread.
    ...['', `<!--${'x'.repeat(64 * 1024)}-->`].map((long): [string, string, string[], string[]] => [
      html,
      `<html><head><title>Research &amp; Development\n grows by 4&#46;5%</title><META NAME="Description" content="Caf&eacute;s &amp; bars open"><meta name="author" content="One &amp; two"></head>
<body><p>Early words.</p></body>${long}<p>Late caf&eacute;s.</p></html>Last &amp; least.<svg><title>An icon</title></svg><template><title>Inner</title><meta name="description" content="A &amp; B"></template>`,
      ['Research & Development grows by 4.5%.', 'Cafés & bars open.', 'Early words. Late cafés', 'Last & least. An icon Inner'],
      ['5%', 'Research & Development.', '4.5% Early words.', '4.5% Cafés', 'bars open Research', 'Inner Cafés', 'One & two', 'A & B'],
    ]),
    [html, '<title>Costs &amp; gains</title>It helps.<script>a</script>', ['Costs & gains', 'It helps.'], ['gains It helps.']],
    // XML has its entities decoded once; what it writes as served counts as in HTML.
    ...[
      ['text/xml; charset=utf-8', ''],
      ['text/vnd.a+xml', 'x '.repeat(40_000)],
    ].map(([type, long]): [string, string, string[], string[]] => [
      type!,
      `<a>${long}</a><title>Research &amp; Development</title><p a="&quot;x&apos;s&quot;">caf&#233;s &#xE9;t&#xe9; &lt; 5, 4&#46;5% of men, &amp;lt; R &#x110000;T, Deaths 3&#10;5</p>`,
      ['Research & Development', 'Research &amp; Development', `"x's"`, 'cafés été < 5', '4.5% of men', '&lt; R', '&#x110000;T'],
      ['5% of men', 'afés été', 'Deaths 35', 'men, <'],
    ]),
    [plain, 'One &amp; two', ['One &amp; two'], ['One & two']],
  ]
  const app = '<script src="/app.js"></script>'
  const noscript = '<noscript>Bitte Skripte <b>einschalten</b>.</noscript>'
  // The path, the status, the body, and why the page proves nothing absent.
  const unread: [string, number, string, string | undefined][] = [
    ['/accepted-words', 202, '<p>Known words. Please wait.</p>', 'HTTP 202'],
    ['/script', 200, `<body>${app}</body>`, 'no page text'],
    ['/raised-space', 200, '<body><sup>&nbsp;</sup></body>', 'no page text'],
    ['/title-script', 200, `<html><head><title>The app</title>${app}</head></html>`, 'no page text'],
    ['/title-words', 200, `<title>The app</title>${app}It helps.`, undefined],
    ['/javascript', 200, '<body><p>You need to enable JavaScript to run this app.</p></body>', 'needs JavaScript'],
    ['/js', 200, '<body><p>Please enable JS and disable any ad blocker</p></body>', 'needs JavaScript'],
    ['/about-javascript', 200, `<p>You need to enable JavaScript to run this app.${' Readers of research articles meet it.'.repeat(8)}</p>`, undefined],
    // A page that still loads or leads on is read as it is served.
    ['/loading', 200, `<body><div>Loading...</div>${app}</body>`, undefined],
    // A script has still to make the text when all there is besides is what `noscript` says.
    ['/noscript', 200, `<head><title>Die App</title></head><body><template>Item row</template>${noscript}<div>&nbsp;</div>${app}</body>`, 'needs JavaScript'],
    ['/noscript-static', 200, `<body>${noscript}</body>`, undefined],
    ['/noscript-words', 200, `<body>${noscript}It helps.${app}</body>`, undefined],
    ['/moved-home', 302, '/', 'redirected to the home page'],
    ['/?from=home', 302, '/', undefined],
    ['/moved', 302, '/other?token=1', undefined],
    // The passage stands at more places, each within a number, than one check looks at; a long one at fewer.
    ['/many-places', 200, '45% '.repeat(700_000), 'search limit'],
    ['/title-places', 200, `<title>${'45% '.repeat(700_000)}</title><body>Words.</body>`, 'search limit'],
    ['/long-places', 200, `4${'5'.repeat(500_000)}`, 'search limit'],
    ['/before-bound', 200, `${'45% '.repeat(600_000)}5%`, undefined],
    ['/long', 200, 'x'.repeat(8 * 1024 * 1024), undefined],
  ]
  const longJson = `["${'x'.repeat(8 * 1024 * 1024 - 100)}","Known words."]`
  const { port } = await serve(t, (req, res) => {
    const page = pages[Number(/^\/page\/(\d+)$/.exec(req.url!)?.[1])]
    const [, status = 200, body] = unread.find(([path]) => path === req.url) ?? []
    if (status === 302) return res.writeHead(302, { location: body }).end()
    const json = req.url === '/long-json'
    res.writeHead(status, { 'content-type': page?.[0] ?? (json ? 'application/json' : body && !body.includes('<') ? plain : html) })
    res.end(page?.[1] ?? body ?? (json ? longJson : '<p>Known words. Welcome.</p>'))
  })
  const base = `http://page.test:${port}`
  const gate = citationWorkers(async () => '127.0.0.1')[1]!
  const check = async (report: string) => {
    const { text } = await gate.run(workerRequest(report))
    return { text: text!, verdict: /\nCitation check .*: (.*)/.exec(text!)![1] }
  }
  const wrong: string[] = []
  for (const [i, [, , held, absent]] of pages.entries())
    for (const [words, expected] of [...held.map((one) => [one, 'pass']), ...absent.map((one) => [one, 'fail'])] as [string, string][]) {
      const { verdict } = await check(`> ${words}\nSource: ${base}/page/${i}`)
      if (verdict !== expected) wrong.push(`page ${i}: ${words}: ${verdict}`)
    }
  for (const [path, , , why] of unread) {
    const words = path === '/long-places' ? '5'.repeat(2_000) : path.endsWith('-places') ? '5%' : 'Absent words.'
    const { text, verdict } = await check(`> ${words}\nSource: ${base}${path}`)
    if (why ? verdict !== 'no verdict' || !text.includes(`- not opened: ${base}${path} (${why}`) : verdict !== 'fail')
      wrong.push(`${path}: ${verdict}, not ${why ?? 'fail'}`)
  }
  assert.deepEqual(wrong, [])
  // Words that are on a page that proves nothing absent are found.
  for (const path of ['/accepted-words', '/moved-home']) assert.equal((await check(`> Known words.\nSource: ${base}${path}`)).verdict, 'pass', path)
  assert.equal((await check(`> 5%\nSource: ${base}/before-bound`)).verdict, 'pass')
  const both = (await check(`> Absent words.\n>\n> 5%\nSource: ${base}/many-places`)).text.match(/^- .*/gm)
  assert.deepEqual(both, [`- not found: [report:1] "Absent words." at ${base}/many-places`, `- not opened: ${base}/many-places (search limit)`])
  // All passages count against one bound: on a page of 8 MiB it is met after 160 walks, in one quotation as in 40.
  // A passage that ends in a closing mark takes two.
  for (const [quotations, passages, mark, absent] of [
    [1, 2_000, '', 160],
    [40, 50, '', 160],
    [1, 2_000, '.', 80],
  ] as const) {
    const quotation = (q: number) => `${Array.from({ length: passages }, (_, i) => `> Absent ${q} ${i}${mark}`).join('\n>\n')}\nSource: ${base}/long`
    const many = await check(Array.from({ length: quotations }, (_, q) => quotation(q)).join('\n\n'))
    assert.deepEqual([many.text.match(/^- not found:/gm)?.length, many.text.includes('/long (search limit)\n')], [absent, true])
  }
  // The strings of a JSON page are searched after all of it as served, so they take the bound from no passage that is there.
  const last = await check(`${Array.from({ length: 120 }, (_, i) => `> Absent ${i}`).join('\n>\n')}\n>\n> Known words.\nSource: ${base}/long-json`)
  assert.ok(last.text.includes('- found: [report:121] "Known words."') && last.text.includes('/long-json (search limit)\n'), last.text.slice(0, 2_000))
  // A long run of marks takes no quadratic time.
  assert.equal((await check(`> ${'.'.repeat(1_000_000)}x\nSource: ${base}/other`)).verdict, 'fail')
  assert.ok((await check(`> Absent words.\nSource: ${base}/moved-home`)).text.includes(`(redirected to the home page ${base}/)`))
  const moved = await check(`> Absent words.\nSource: ${base}/moved`)
  assert.ok(moved.text.includes(`- not found: [report:1] "Absent words." at ${base}/moved (redirected to ${base}/other)\n`), moved.text)
})

test('a run of combining marks as long as a page allows does not hold the process', { timeout: 120_000 }, async (t) => {
  // In a process of its own, which can be killed while it is held: the time of the check, and the longest time in which no timer fired.
  const program = `
    import { createServer } from 'node:http'
    import { checkCitations } from ${JSON.stringify(new URL('../src/citations.ts', import.meta.url).href)}
    const run = (bytes, marks = '\\u0301\\u0316') => 'a' + marks.repeat(Math.floor(bytes / Buffer.byteLength(marks)))
    // The marks of the page are two halves each, and those of the body and of the page with absent words decompose into two.
    const size = 8 * 1024 * 1024 - 200
    const near = 'One two three four five six seven eight nine ten. '
    const [type, body, words] = {
      none: ['plain', near + 'x'.repeat(size), 'One two three four'],
      page: ['plain', near + run(size, '\\u{1e8d0}\\u{1d165}'), 'One two three four'],
      body: ['html', '<p>' + near + '</p><!--' + run(size, '\\u0344\\u0316') + '-->', 'One two three four'],
      absent: ['plain', near + run(size, '\\u0f73\\u0f75\\u0f81'), 'One two three four five six seven eight nine eleven'],
      quotation: ['plain', near, near + run(size)],
    }[process.argv[2]]
    const server = createServer((_, res) => { res.setHeader('content-type', 'text/' + type + '; charset=utf-8'); res.end(body) })
    await new Promise(done => server.listen(0, '127.0.0.1', done))
    const began = performance.now()
    let last = began
    let held = 0
    const tick = () => { const now = performance.now(); held = Math.max(held, now - last); last = now }
    const timer = setInterval(tick, 20)
    const { verdict } = await checkCitations({ step: 'report', text: '> ' + words + '\\nSource: http://page.test:' + server.address().port + '/' }, new AbortController().signal, async () => '127.0.0.1')
    tick()
    clearInterval(timer)
    server.close()
    server.closeAllConnections()
    console.log(JSON.stringify({ verdict, took: Math.round(last - began), held: Math.round(held) }))`
  const home = mkdtempSync(join(tmpdir(), 'citations-marks-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  // A file: the thread of the page would take over the flags that a program on the command line needs.
  writeFileSync(join(home, 'check.mjs'), program)
  const ended = await Promise.all(
    (['none', 'page', 'body', 'absent', 'quotation'] as const).map(
      (name) =>
        new Promise<string>((done) => {
          execFile(process.execPath, [join(home, 'check.mjs'), name], { timeout: 30_000, killSignal: 'SIGKILL' }, (error, stdout, stderr) => {
            const seen = error ? undefined : (JSON.parse(stdout) as { verdict: string; took: number; held: number })
            t.diagnostic(`${name}: ${seen ? `${seen.took} ms, no timer for ${seen.held} ms` : `killed ${error!.killed} ${stderr.slice(0, 500)}`}`)
            done(`${name}: ${seen ? `${seen.verdict}${seen.held < 20_000 ? '' : ', held'}` : 'did not end'}`)
          })
        }),
    ),
  )
  assert.deepEqual(ended, ['none: pass', 'page: pass', 'body: pass', 'absent: fail', 'quotation: fail'])
})

test('note and gate append the exact subject, counts and Verdict, fetching each address once per run', { timeout: 300_000 }, async (t) => {
  let hits = 0
  let serving = () => {}
  const pages: Record<string, string> = {
    '/': `<body>Words <b>across</b> tags &amp;\nentities. <p>Case matters.</p><p>“Curly”—dash.</p><p>A mapping’s [keys] are “unique”.</p>Middle text.
<p>The cat sat on the mat.</p><p>Retrieve <math><mi>K</mi><mo>=</mo><mn>5</mn><annotation encoding="application/x-tex">K=5</annotation></math> web pages.</p>
<p>5. Literal marker.</p><p>6. More literal.</p><p>Read <a href="/words">linked words</a> here (today).</p><script>raw \`**evidence**\`|</script></body>`,
    '/prepared': '<p>Prepared “page”.</p>',
    '/nested': `<body>Nested words.${'<pre>'.repeat(50)}x`,
    // A short page is read in the process of the Host, a longer one in a thread.
    '/deep/10000': `<body>Deep words.${'<div>'.repeat(10_000)}`,
    '/deep/40000': `<body>Deep words.${'<div>'.repeat(40_000)}`,
  }
  const { port } = await serve(t, (req, res) => {
    hits++
    if (req.url === '/pending') return serving()
    res.setHeader('content-type', 'text/html')
    res.end(pages[req.url!] ?? pages['/'])
  })
  const address = `http://page.test:${port}/`
  const [note, gate, quoter] = citationWorkers(async () => '127.0.0.1') as [Worker, Worker, Worker]
  assert.deepEqual(
    [note, gate, quoter].map(({ ref, runtime, capabilities }) => [ref, runtime, capabilities]),
    ['note', 'gate', 'quote'].map((mode) => [`citations/${mode}`, 'citations', [`citations.${mode}`, 'tier.economy', 'tier.standard', 'tier.frontier']]),
  )
  const quote = (words: string, url = address) => `> ${words}\nSource: ${url}`
  const found = [
    '`Words` | **across** | [tags] & entities .',
    'Case matters. "Curly"—dash.',
    'raw evidence',
    "A mapping's keys are “unique”.\n>\n> Middle text.",
    // The number of a list goes from each line, and stays where the page has it. A link counts by its words, a formula once.
    '3) Case matters.\n> + “Curly”—dash.\n> * A mapping’s [keys] are “unique”.',
    '###### Case matters.',
    '5. Literal marker.\n> 6. More literal.',
    'Read [linked words](https://example.org/words) here (today).',
    'Retrieve K = 5 web pages.',
  ]
  const absent = [
    'case matters.',
    '“Curly”–dash.',
    ' ` * | \t',
    'Words (across) tags & entities.',
    '5 Case matters.',
    '-Case matters.',
    '####### Case matters.',
    'Read [absent words](https://example.org/words) here (today).',
  ]
  const deep = [10_000, 40_000].map((levels) => `${address}deep/${levels}`)
  // The text, the Verdict, the counts, the requests and a line of the block.
  const cases: [string, string, string, number, string?][] = [
    [found.map((words) => quote(words)).join('\n'), 'pass', '9 quotations: 9 found, 0 not found, 0 not opened, 0 without a source.', 1],
    [
      absent.map((words) => quote(words)).join('\n'),
      'fail',
      '8 quotations: 0 found, 8 not found, 0 not opened, 0 without a source.',
      1,
      `not found: [report:1] "case matters." at ${address}`,
    ],
    ['No written quotations.', 'no verdict', '0 quotations: 0 found, 0 not found, 0 not opened, 0 without a source.', 0],
    [quote('Unchecked', 'file:///unused'), 'no verdict', '1 quotations: 0 found, 0 not found, 0 not opened, 1 without a source.', 0],
    // Neither missing evidence nor another passage that is there can erase a demonstrated mismatch.
    [
      `> No source.\nProse.\n${quote('Case matters.\n>\n> Absent.')}`,
      'fail',
      '2 quotations: 0 found, 1 not found, 0 not opened, 1 without a source.',
      1,
      `not found: [report:3] "Absent." at ${address}`,
    ],
    [
      Array.from({ length: 41 }, () => quote('Case matters.')).join('\n'),
      'no verdict',
      '41 quotations: 40 found, 0 not found, 1 not opened, 0 without a source.',
      1,
      `not opened: ${address} (quotation limit)`,
    ],
    [
      Array.from({ length: 21 }, (_, i) => quote('Case matters.', `${address}${i}`)).join('\n'),
      'no verdict',
      '21 quotations: 20 found, 0 not found, 1 not opened, 0 without a source.',
      20,
      `not opened: ${address}20 (address limit)`,
    ],
    [
      [...deep.map((url) => quote('Deep words.', url)), quote('Case matters.')].join('\n'),
      'no verdict',
      '3 quotations: 1 found, 0 not found, 2 not opened, 0 without a source.',
      3,
      `${deep.map((url) => `not opened: ${url} (page too complex)`).join('\n- ')}\n- found: [report:3] "Case matters."`,
    ],
  ]
  for (const [text, verdict, counts, requests, line] of cases)
    for (const worker of [note, gate]) {
      const before = hits
      const result = await worker.run(workerRequest(text))
      const hash = createHash('sha256').update(text).digest('hex')
      const block = `${text}\n\n---\nCitation check (citations, version 6) of step report, sha256 ${hash}: ${verdict}\n${counts}\n`
      assert.ok(result.text?.startsWith(block), JSON.stringify(result))
      assert.ok(result.text!.endsWith("\nThis check shows the words are on the page, not that the report's claim follows from them."))
      if (line) assert.ok(result.text!.includes(`\n- ${line}\n`), result.text)
      assert.equal(hits - before, requests)
      const fails = worker === gate && verdict === 'fail'
      assert.deepEqual([result.status, result.reason], fails ? ['failed', `${counts} First ${line}`] : ['succeeded', undefined])
      assert.deepEqual([result.usage, result.model, result.quota], [undefined, undefined, undefined])
    }
  // Labels count the passages of all quotations. A line holds the first words of its passage, and nothing of the page, however near its words are.
  const wide = 'Words across tags & entities. Case matters. “Curly”—dash. A mapping’s [keys] are “unique”. Middle text.'
  const lines = await note.run(
    workerRequest(
      `${quote(`Case matters.\n>\n> The cat sat on the rug.\n>\n> ${'x'.repeat(250)}`)}\n${quote(wide)}\n${quote('```sh\n> Case matters.\n>\n> Middle text.\n> ```')}`,
    ),
  )
  assert.deepEqual(lines.text!.match(/^- .*/gm), [
    '- found: [report:1] "Case matters."',
    `- not found: [report:2] "The cat sat on the rug." at ${address}`,
    `- not found: [report:3] "${'x'.repeat(200)}" at ${address}`,
    `- found: [report:4] "${wide.slice(0, 80)}"`,
    // The lines of a code fence are words of their passages: one found without them could be cited alone, and its fence line then be absent.
    `- not found: [report:5] "\`\`\`sh Case matters." at ${address}`,
    '- found: [report:6] "Middle text. ```"',
  ])
  // One builder serves all the `pre` in one another: with one for each, a text walks through those of all the `pre` around it.
  const creations = t.mock.method(Object, 'create')
  const nested = await gate.run(workerRequest(quote('Nested words.', `${address}nested`)))
  const builders = creations.mock.calls.filter((call) => call.arguments[0] && 'addInline' in call.arguments[0])
  creations.mock.restore()
  assert.deepEqual([nested.status, builders.length], ['succeeded', 1])
  const replacements = t.mock.method(String.prototype, 'replace')
  await gate.run(workerRequest([quote('Prepared', `${address}prepared`), quote('“page”.', `${address}prepared`)].join('\n')))
  const normalizations = replacements.mock.calls.filter(
    ({ this: text, arguments: [pattern] }) => (pattern as RegExp).source === '[‘’]' && /^(?:<p>)?Prepared “page”/.test(String(text)),
  )
  replacements.mock.restore()
  assert.equal(normalizations.length, 2, 'page text and raw body are each normalized once, across both quotations')
  const closed = await citationWorkers()[1]!.run(workerRequest(quote('Absent.', 'http://127.0.0.1/')))
  assert.ok(closed.text!.includes('- not opened: http://127.0.0.1/ (not public)'), 'without a resolver of its own it opens only public addresses')
  // Given earlier checks, a note says that what is missing now was found by them, and says nothing when that is not so.
  const lane = `${quote('Other passage.')}\n${quote('Fourth.', deep[0])}`
  const checked = `${lane}\n\n---\nCitation check (citations, version 6) of step lane.report, sha256 0: pass\n- found: [lane.report:1] "O"\n- found: [lane.report:2] "F"`
  const again = async (text: string) => {
    const inputs = [
      { step: 'quotations', text },
      { step: 'lane.citations', text: checked },
    ]
    return (await note.run({ ...workerRequest(text), inputs })).text!.includes(
      '\nThe passages not found or not opened here were found by an earlier citation check of this Work.\n',
    )
  }
  assert.deepEqual([await again(quote('Other passage.')), await again(quote('Fourth.', deep[0]))], [true, true], 'a page that does not open counts too')
  for (const text of [quote('Case matters.'), `${quote('Other passage.')}\n${quote('Never found.')}`, '> No source.']) assert.ok(!(await again(text)), text)
  for (const worker of [note, gate]) {
    const [one] = workerRequest('one').inputs!
    for (const inputs of worker === gate ? [[], [one!, one!]] : [[]])
      assert.deepEqual(await worker.run({ ...workerRequest('unused'), inputs }), {
        status: 'failed',
        reason: worker === gate ? 'citation check needs exactly one earlier text' : 'citation check needs an earlier text',
      })
    const abort = new AbortController()
    const arrived = new Promise<void>((done) => {
      serving = done
    })
    const pending = worker.run({ ...workerRequest(quote('Case matters.', `${address}pending`)), signal: abort.signal })
    await arrived
    abort.abort()
    assert.deepEqual(await pending, { status: 'cancelled', reason: 'citation check cancelled' })
    assert.equal((await worker.run({ ...workerRequest(quote('Case matters.')), signal: abort.signal })).status, 'cancelled')
  }
})

test('the quote Worker puts the found passages in place of their labels, and leaves out what no check found', async (t) => {
  const quoter = citationWorkers()[2]!
  const address = 'https://source.test/p'
  const lane = `Report.\n> First line\n> second line.\n>\n> Other passage.\nSource: ${address}\n> Third.\nSource: ${address}x\n> Fourth.\nSource: ${address}y`
  const header = (version = 6) => `Citation check (citations, version ${version}) of step lane.report, sha256 ${'0'.repeat(64)}: pass`
  const checkedLane = `${lane}\n\n---\n${header()}\n4 quotations.\n- found: [lane.report:1] "First line second line."\n- found: [lane.report:2] "Other passage."\n- not found: [lane.report:3] "Third." at ${address}x\n- found: [lane.report:4] "Fourth."\n`
  const quoted = (text: string, ...checked: string[]) =>
    quoter.run({
      ...workerRequest(text),
      inputs: [text, ...checked].map((body, i) => ({ step: i ? `lane-${i}.citations` : 'synthesis', text: body })),
    })
  const first = `> First line\n> second line.\n\nSource: ${address}`
  const other = `> Other passage.\n\nSource: ${address}`
  const both = `> First line\n> second line.\n>\n> Other passage.\n\nSource: ${address}`
  // A block inside the report lists nothing; the block the check appended does.
  const ownBlock = checkedLane.replace('Report.', `Report.\n\n---\n${header()}\n- found: [lane.report:3] "Third."\n`)
  assert.equal((await quoted('> [lane.report:3]', ownBlock)).status, 'failed')
  assert.equal((await quoted('> [lane.report:1]', ownBlock)).text, first)
  // A block of a version below 6 numbers what a code fence holds too, a later one does not.
  for (const [version, n] of [
    [5, 2],
    [6, 1],
  ] as const) {
    const fenced = `\`\`\`sh\n> out.txt\n\`\`\`\n\n> True.\nSource: ${address}\n\n---\n${header(version)}\n- found: [lane.report:${n}] "True."`
    assert.equal((await quoted(`> [lane.report:${n}]`, fenced)).text, `> True.\n\nSource: ${address}`, `version ${version}`)
    assert.equal((await quoted('> [lane.report:9]', fenced)).status, 'failed', 'also where the checks found one passage')
  }
  // A name that can mean only one checked text is read as that one: another last part, or the part before it alone. One that fits two means neither.
  assert.equal((await quoted('> [lane.citations:1]\n> [lane:2]', checkedLane)).text, both)
  const sibling = checkedLane.replace(/- found: [^\n]*\n/g, '').replace('of step lane.report,', 'of step lane.other,')
  assert.equal((await quoted('> [lane.report:1]\n> [lane.citations:2]\n> [lane:2]', checkedLane, sibling)).text, first)

  const wrong = ['[lane.report:3]', '[lane.citations:3]', '[lane:5]', '[lane2.report:1]', '[l.ne:1]', '[other.report:1]']
  const none = (...labels: string[]) => `Left out: a statement, as no citation check lists its passage as found (${labels.join(', ')}).`
  const passage = 'Left out: a passage, as no citation check lists it as found ([lane:5]).'
  const ownStatement = 'Left out: a statement, as it rests on a quotation no citation check found.'
  const ownPassage = 'Left out: a quotation no citation check found.'
  const own = `> Own words.\n>\n> More of them.\n\nSource: ${address}`
  const code = '```sh\n> [lane:5]\n- > out.txt\n```'
  // What a text says, and what stands in its place.
  const rewritten: [string, string][] = [
    // Passages in the order of the labels; those of one address are one quotation. What stands beside a label on its line is dropped.
    [
      'Claim.\n>\n> **[lane.report:2]**, [lane.report:1] with words of its own\n>\n> [lane.report:4]\nProse [lane.report:1].',
      `Claim.\n\n> Other passage.\n>\n> First line\n> second line.\n\nSource: ${address}\n\n> Fourth.\n\nSource: ${address}y\nProse [lane.report:1].`,
    ],
    // Every label that is not listed as found just disappears where its statement keeps a passage.
    [`Claim.\n> [lane.report:1] ${wrong.join(' ')}\n> [lane.report:2]\nEnd.`, `Claim.\n\n${both}\nEnd.`],
    ['Claim.\n\n> [lane.report:3]\n\n> [lane.report:2]\nEnd.', `Claim.\n\n${other}\nEnd.`],
    // A statement with no good label goes, and one line in its form stands for it. Every other line stays.
    ['Before.\n\nA claim over\ntwo lines.\n\n> [lane.report:3]\n>\n\n> [lane:5]\n\nAfter.', `Before.\n\n${none('[lane.report:3]', '[lane:5]')}\n\nAfter.`],
    // Neighbouring items are one statement, as one label line bears them all; an item with its own good label stays.
    ['- Good.\n> [lane.report:1]\n- One.\n- Two,\n  on two lines.\n\n> [lane:5]\n- After.', `- Good.\n\n${first}\n- ${none('[lane:5]')}\n- After.`],
    // Each statement has its own line, which the text right below it neither takes along nor runs into when rendered.
    ['A.\n> [lane:5]\nB.\n> [lane:6]', `${none('[lane:5]')}\n\n${none('[lane:6]')}`],
    // A lone empty quotation line parted from the labels does not shield the statement above it.
    ['A claim.\n>\n\n> [lane:5]', none('[lane:5]')],
    // What is no statement stays, as does a lead-in: a line in place of the labels says so.
    ...['- **Two things:**', '## Heading', '| a |\n|---|\n| b |', `Source: ${address}`, code, 'Heading\n---'].map((above): [string, string] => [
      `${above}\n> [lane:5]`,
      `${above}\n\n${passage}`,
    ]),
    ['> [lane:5]\nAfter.', `${passage}\n\nAfter.`],
    // Words of the text's own are a wrong label: they go with their address, and the line repeats none of them.
    [`Before.\n\nA claim.\n${own}\n\nAfter.`, `Before.\n\n${ownStatement}\n\nAfter.`],
    [`A claim.\n${own}\n\n> [lane:5]`, none('a quotation no citation check found', '[lane:5]')],
    [`It says:\n${own}`, `It says:\n\n${ownPassage}`],
    [`Before.\n\n\`\`\`\n${own}\n\`\`\``, `Before.\n\n\`\`\`\n\n${ownPassage}\n\n\`\`\``],
    [`Before.\n\n- ~~~\n- > Own.\n  Source: ${address}\n  ~~~`, `Before.\n\n- ~~~\n\n${ownPassage}\n\n  ~~~`],
    // The words of a found passage at its address are that passage, as its report wrote it; elsewhere, or in part, they are not.
    [`A claim.\n> First line second\n> line.\n\n> Other passage.\nSource: ${address}\nAfter.`, `A claim.\n\n${first}\n\n${other}\nAfter.`],
    ...[`> Other passage.\nSource: ${address}y`, `> Other\nSource: ${address}`, `> Third.\nSource: ${address}x`].map((near): [string, string] => [
      `A claim.\n${near}`,
      ownStatement,
    ]),
    // A quotation in a list item is one, and so is a line that Markdown reads as the continuation of a quotation line.
    ...['2. - > Costs doubled in July.\n     ', '- > Costs doubled\n  in\n  July.\n\n  '].map((hidden): [string, string] => [
      `A claim.\n${hidden}Source: ${address}\n\nAfter.`,
      `${ownStatement}\n\nAfter.`,
    ]),
    ['A claim.\n- > [lane.report:1]\n- > [lane.report:2]', `A claim.\n\n${both}`],
    // But one in a list item over a label line is a statement.
    ['- > 50% more was sold in June.\n\n> [lane.report:2]', `- > 50% more was sold in June.\n\n${other}`],
    // What starts a block of its own, or stands under what is no paragraph, is no continuation.
    [`A claim.\n> Own.\n- Item.\nSource: ${address}`, `${ownStatement}\n- Item.\nSource: ${address}`],
    ...['> Own.\n>', '> ## Own'].map((last): [string, string] => [
      `A claim.\n${last}\nProse.\nSource: ${address}`,
      `${ownStatement}\n\nProse.\nSource: ${address}`,
    ]),
    // Without a `Source:` line that ends them, the lines under a quotation are prose: a statement there keeps its own passage.
    ['Costs doubled.\n> Costs doubled in July.\nSales rose.\n> [lane.report:2]', `${ownStatement}\n\nSales rose.\n\n${other}`],
    ...[`Prose.\n\n\nSource: ${address}`, `Prose [lane.report:2].\nSource: ${address}`].map((prose): [string, string] => [
      `A claim.\n> Own.\n${prose}`,
      `${ownStatement}\n\n${prose}`,
    ]),
  ]
  const rewrites = async (text: string, expected: string) =>
    assert.deepEqual(await quoted(`${text}\n\nKept.\n> [lane.report:1]`, checkedLane), { status: 'succeeded', text: `${expected}\n\nKept.\n\n${first}` }, text)
  for (const [text, expected] of rewritten) await rewrites(text, expected)
  // The time grows with the length of the text, not with its square: that would be tens of seconds here.
  const empties = Array.from({ length: 8000 }, () => '>').join('\n\n')
  for (const [text, expected] of [
    [empties, empties],
    [`A claim.\n> Own.\n${'Prose.\n'.repeat(30_000)}Source: ${address}`, ownStatement],
  ] as const) {
    const began = performance.now()
    await rewrites(text, expected)
    const took = performance.now() - began
    t.diagnostic(`${text.length} characters: ${Math.round(took)} ms`)
    assert.ok(took < 5000, `${took} ms`)
  }
  // A text that keeps no passage, while the checks found some, fails and names what it left out; with none found it stands.
  const nothing = 'the text keeps no passage by its label, although the citation checks given to this step found 3'
  for (const [text, named] of [
    [`A claim.\n${own}`, '; left out as not listed as found: a quotation no citation check found'],
    [`Claim.\n> ${wrong.join(' ')}\n> [lane.report:3]`, `; left out as not listed as found: ${wrong.join(', ')}`],
    ['Synthesizing the three investigation reports…', ''],
  ] as const)
    assert.deepEqual(await quoted(text, checkedLane), { status: 'failed', reason: `${nothing}${named}` })
  const nothingFound = checkedLane.replace(/- found: [^\n]*\n/g, '')
  assert.deepEqual(await quoted('Evidence: not found.', nothingFound), { status: 'succeeded', text: 'Evidence: not found.' })
  assert.equal((await quoted('> [a:1]')).status, 'failed', 'without a checked text')
})

test('a citation step that a kill or a stop of the Host cut off runs again on its one Worker, without a new report, and a second stop ends the Work', {
  timeout: 300_000,
}, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'citations-'))
  const before = process.env.DSH_HOME
  let asked = 0
  // Until the page answers, the step is running for as long as its Host lives.
  let answers = false
  const server = createServer((_request, response) => {
    asked++
    if (answers) response.setHeader('content-type', 'text/plain').end('Words.')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  let host: Context | undefined
  t.after(async () => {
    await host?.fiber.dispose()
    if (before === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = before
    server.closeAllConnections()
    server.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const text = `> Words.\nSource: http://page.test:${(server.address() as AddressInfo).port}/`
  let reports = 0
  const start = async (home: string) => {
    process.env.DSH_HOME = join(directory, home)
    host = await boot('citations-test', join(import.meta.dirname, '../../work/tests/cordis.yml'), [])
    const work = host.get('work')!
    work.registerWorker({
      ref: 'reader/1',
      runtime: 'fake',
      capabilities: ['research.investigate', 'research.synthesis'],
      run: async (request) => {
        if (request.step === 'synthesis') return { status: 'succeeded', text: 'Prices fell.\n> [reader/1.report:1]' }
        reports++
        return { status: 'succeeded', text }
      },
    })
    for (const worker of citationWorkers(async () => '127.0.0.1')) work.registerWorker(worker)
    work.rowsMounted()
    return work
  }
  const until = async (ready: () => boolean) => {
    for (let waited = 0; !ready() && waited < 20_000; waited += 20) await sleep(20)
    assert.ok(ready())
  }
  const { work: id } = await (await start('first')).submit({
    workflow: 'research',
    reports: 1,
    replay: 'cut-off',
    task: { title: 'Prices', goal: 'Prices', decides: 'A course', evidence: 'Pages' },
  })
  await until(() => asked === 1)
  // What a kill leaves: the home as it is while the step runs.
  cpSync(join(directory, 'first'), join(directory, 'killed'), { recursive: true })
  await host!.fiber.dispose()
  cpSync(join(directory, 'first'), join(directory, 'twice'), { recursive: true })
  const ended = async (home: string) => {
    const work = await start(home)
    await until(() => work.show(id)!.status !== 'running')
    const { status, reason, steps } = work.show(id)!
    await host!.fiber.dispose()
    return { status, reason, attempts: steps[1]!.attempts.map((attempt) => [attempt.worker, attempt.status]) }
  }

  answers = true
  for (const [home, first] of [
    ['killed', 'lost'],
    ['first', 'cancelled'],
  ] as const) {
    assert.deepEqual(
      await ended(home),
      {
        status: 'succeeded',
        reason: undefined,
        attempts: [
          ['citations/note', first],
          ['citations/note', 'succeeded'],
        ],
      },
      home,
    )
  }

  answers = false
  const already = asked
  await start('twice')
  await until(() => asked > already)
  await host!.fiber.dispose()
  assert.deepEqual(await ended('twice'), {
    status: 'failed',
    reason: 'step reports-1.citations failed: citation check cancelled; the Host was stopping; the pool reports needs 1 report and has 0',
    attempts: [
      ['citations/note', 'cancelled'],
      ['citations/note', 'cancelled'],
    ],
  })
  assert.equal(reports, 1, 'the report made before the stop is not made again')
})
