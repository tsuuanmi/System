import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomInt } from 'node:crypto'
import dns from 'node:dns/promises'
import { chmodSync, cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import type { Worker as Thread } from 'node:worker_threads'
import { Context } from '@deepseek-ai/cordis'
import { boot } from '@deepseek-ai/dsh-app-boot'
import type { Worker, WorkerRequest } from '@system/work'
import { workflows } from '../../work/src/workflows.ts'
import * as verifiers from '../src/index.ts'
import { citationWorkers } from '../src/index.ts'
import { checkCitations, readQuotations, isPublicAddress, openPage, publicAddress, type ResolveAddress } from '../src/citations.ts'
import { pdfText } from '../src/pdf-text.ts'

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
    readQuotations('> One.\n>\n> Two.\nSource: https://s.test/a').map((q) => q.passages),
    [['One.', 'Two.']],
  )
  assert.deepEqual(
    readQuotations('> One.\n> \n> Two.\n>\n> Three.\n> more').map((q) => q.passages),
    [['One.', 'Two.', 'Three. more']],
  )
})

test('quotations are read in time in line with the length of the report', () => {
  const long = (sign: string) => sign.repeat(40_000)
  const address = 'https://source.test/p'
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
  const browserPages: [string, string, boolean][] = [
    [
      '/browser',
      `<head><script>${'var a = 1;'.repeat(2100)}</script></head><body>Checking your browser before accessing pmc.ncbi.nlm.nih.gov ...<a>Click here</a> if you are not automatically redirected after 5 seconds.</body>`,
      true,
    ],
    ['/incident', '<body>Request unsuccessful. Incapsula incident ID: 310000890070307683-160338091321988690</body>', true],
    [
      '/empty-browser',
      '<html><head><META NAME="robots" CONTENT="noindex,nofollow"><script src="/_Incapsula_Resource?SWJIYLWA=..."></script><body></body></html>',
      true,
    ],
    ['/short-real', '<body>A short real page.</body>', false],
    ['/moment', '<title>Just a moment...</title><body>Just a moment...</body>', true],
    ['/moment-title', '<!doctype html><title>Just a moment...</title><script src="/app.js"></script>', true],
    ['/moment-challenge', '<title>Einen Moment</title><body>source.test<script>window._cf_chl_opt = {}</script></body>', true],
    ['/moment-words', '<body>Just a moment... of silence was kept. The words after it count.</body>', false],
    ['/empty-script', '<body><script src="/app.js"></script></body>', false],
    ['/comment-script', '<body><!-- <script src="/_Incapsula_Resource?example"></script> --></body>', false],
    ['/data-src-script', '<body><script data-src="/_Incapsula_Resource?example" src="/app.js"></script></body>', false],
    ['/text-incapsula', '<body>A short real page.<script src="/_Incapsula_Resource?example"></script></body>', false],
    [
      '/data-incapsula',
      `<head><script type="application/ld+json">{"name":"${'x'.repeat(1000)}"}</script><script src="/_Incapsula_Resource?example"></script></head><body></body>`,
      false,
    ],
    ['/quoted-browser', '<body>The sign reads Checking your browser before accessing a website.</body>', false],
    ['/quoted-incident', '<body>The sign reads Request unsuccessful. Incapsula incident ID: 1</body>', false],
    ['/long-real', `<body>Checking your browser before accessing is a sign.${' Readers of research articles meet it.'.repeat(8)}</body>`, false],
    ['/unclosed-scripts', `<body><!--${'<script '.repeat(32 * 1024)}--></body>`, false],
  ]
  // Path, content type (a list is sent as a repeated header), bytes of the sentence, the head before it, whether the sentence
  // is read, and what follows it. Head and tail are one byte a character.
  const header = 'text/html; charset=windows-1252'
  const meta = '<meta charset="windows-1252">'
  const bom = '\xef\xbb\xbf'
  // Two bytes that UTF-8 never has, more than the sentence's one `é`: the page is not UTF-8, so what it declares is asked.
  const stray = '\xff\xff'
  const encodedPages: [string, string | string[], 'latin1' | 'utf8', string, boolean, string?][] = [
    ['/header', header, 'latin1', '', true],
    ['/quoted-header', 'text/plain; Charset=" ISO-8859-1 "', 'latin1', '', true],
    ['/quoted-parameter', 'text/html; note=";charset=windows-1251"; charset=windows-1252', 'latin1', '', true],
    ['/meta', 'text/html', 'latin1', meta, true],
    ['/meta-equiv', 'text/html', 'latin1', `<meta http-equiv="Content-Type" content="${header}">`, true],
    ['/first-attribute', 'text/html', 'latin1', '<meta charset=windows-1252 charset=windows-1251>', true],
    [
      '/meta-parameter-name',
      'text/html',
      'latin1',
      '<meta http-equiv="Content-Type" content="text/html; notcharset=windows-1251; charset=windows-1252">',
      true,
    ],
    ['/meta-quoted-parameter', 'text/html', 'latin1', `<meta http-equiv="Content-Type" content='text/html; charset=" windows-1252 "'>`, true],
    ['/late-meta', 'text/html', 'latin1', `<!--${'x'.repeat(1024)}-->${meta}`, false],
    ['/comment-meta', 'text/html', 'latin1', `<!-- <meta charset="utf-8"> -->${meta}`, true],
    ['/attribute-meta', 'text/html', 'latin1', `<div data-example='<meta charset="windows-1251">'></div>${meta}`, true],
    ['/title-meta', 'text/html', 'latin1', `<title><meta charset="windows-1251"></title>${meta}`, true],
    // Only `http-equiv="Content-Type"` makes the words of a `content` attribute a declaration.
    ['/description-meta', 'text/html', 'latin1', `<meta name="description" content="How to set charset=utf-8">${meta}`, true],
    ['/header-before-meta', header, 'latin1', '<meta charset="windows-1251">', true],
    ['/repeated-header', [header, header], 'latin1', meta, true],
    ['/first-header', [header, 'text/html; charset=windows-1251'], 'latin1', '', true],
    ['/repeated-type', ['text/html', 'text/html'], 'latin1', meta, true],
    ['/unknown-label', 'text/html; charset=nobody-knows', 'latin1', meta, true],
    ['/unknown-first-meta', 'text/html', 'latin1', `<meta charset="nobody-knows">${meta}`, true],
    // Only an HTML page declares its encoding in a `meta` element.
    ['/meta-text', 'text/plain', 'latin1', meta, false],
    // UTF-8 is read as UTF-8, whatever it declares, also with no more invalid sequences than other characters outside ASCII.
    ['/stray-header', 'text/html; charset=ISO-8859-1', 'utf8', '', true, '\xa9'],
    ['/stray-meta', 'text/html', 'utf8', meta, true, '\xa9'],
    // A U+FFFD that the page itself holds is no invalid sequence.
    ['/replacement-characters', header, 'utf8', '', true, '\xef\xbf\xbd\xef\xbf\xbd'],
    ['/bom-header', 'text/html; charset=ISO-8859-1', 'utf8', bom, true],
    ['/bom-meta', 'text/html', 'utf8', `${bom}${meta}`, true],
    ['/bom-text', 'text/plain; charset=ISO-8859-1', 'utf8', bom, true],
    ['/attribute-text', 'text/html', 'utf8', `<div data-example='${meta}'></div>`, true],
    ['/two-charsets', 'text/html', 'utf8', '<meta charset=utf-8 charset=windows-1252>', true],
    ['/parameter-text', 'text/html; note=";charset=windows-1252"; charset=utf-8', 'utf8', '', true],
    ['/json-header', 'application/json; charset=iso-8859-1', 'utf8', '', true],
    // With no encoding that is known, a page is read as UTF-8 all the same.
    ['/undeclared', 'text/html', 'utf8', stray, true],
    ['/unknown-header', 'text/html; charset=nobody-knows', 'utf8', stray, true],
    ['/unknown-meta', 'text/html', 'utf8', `<meta charset="nobody-knows">${stray}`, true],
    ['/malformed-header', 'text/not a type; charset=windows-1252', 'utf8', stray, true],
    // A page whose meta element can be read byte by byte is not in UTF-16, whatever it says.
    ['/utf16-meta', 'text/html', 'utf8', `<meta charset="utf-16">${stray}`, true],
  ]
  const hits: string[] = []
  const longJson = JSON.stringify(['Item\n'.repeat(20_000), 'End.'])
  const server = createServer((req, res) => {
    hits.push(req.url!)
    assert.equal(req.headers.host?.split(':')[0], 'page.test')
    assert.equal(req.headers['user-agent'], 'System-citations/1')
    assert.equal(req.headers.cookie, undefined)
    assert.equal(req.headers.authorization, undefined)
    const browserPage = browserPages.find(([path]) => path === req.url)
    if (browserPage) {
      res.setHeader('content-type', 'text/html')
      res.end(browserPage[1])
      return
    }
    const encodedPage = encodedPages.find(([path]) => path === req.url)
    if (encodedPage) {
      const [, type, bytes, head, , tail = ''] = encodedPage
      res.setHeader('content-type', type)
      res.end(Buffer.concat([Buffer.from(head, 'latin1'), Buffer.from('The café is open on Sundays.', bytes), Buffer.from(tail, 'latin1')]))
      return
    }
    if (req.url === '/slow') return
    if (req.url === '/unclosed') {
      const tags = '<div>'.repeat(40_000)
      res.setHeader('content-type', 'text/html')
      res.end(`<body><ul>${'<li>Item<br>'.repeat(20_000)}</ul>${'<p>Word<img src="x">'.repeat(20_000)}<!-- ${tags} --><script>"${tags}"</script><p>End.`)
      return
    }
    if (req.url === '/long-json') {
      res.setHeader('content-type', 'application/json')
      res.end(longJson)
      return
    }
    if (req.url === '/error') {
      res.writeHead(503)
      res.end()
      return
    }
    if (req.url === '/encoded') {
      res.setHeader('content-type', 'text/plain')
      res.setHeader('content-encoding', 'br')
      res.end('words')
      return
    }
    if (req.url === '/binary') {
      res.setHeader('content-type', 'image/png')
      res.write('words')
      return
    } // Its body never ends.
    if (req.url!.startsWith('/redirect/')) {
      res.writeHead(302, { location: `/redirect/${Number(req.url!.split('/').at(-1)) + 1}` })
      res.end()
      return
    }
    if (req.url === '/private') {
      res.writeHead(302, { location: `http://127.0.0.1:${port}/page` })
      res.end()
      return
    }
    res.setHeader('content-type', req.url === '/json' ? 'application/json' : 'text/html; charset=utf-8')
    res.end(
      req.url === '/large'
        ? 'x'.repeat(8 * 1024 * 1024 + 1)
        : req.url === '/json'
          ? '{"words":"Raw JSON"}'
          : '<html><head><title>Outside body</title></head><body><h1>Case matters</h1>Words <b>across</b> tags &amp;\nentities. <script>hidden script</script><style>hidden style</style><p>Unchanged “quotes”—dashes.</p><p title="a > b">A &copy; &#x2014; &#169;</p></body></html>',
    )
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const port = (server.address() as AddressInfo).port
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const base = `http://page.test:${port}`
  const signal = new AbortController().signal
  const resolved: string[] = []
  const resolve: ResolveAddress = async (hostname) => {
    resolved.push(hostname)
    if (hostname !== 'page.test') return publicAddress(hostname)
    return '127.0.0.1'
  }
  const opened = []
  for (const [path] of browserPages) {
    const started = process.cpuUsage()
    opened.push(await openPage(`${base}${path}`, signal, resolve))
    if (path === '/unclosed-scripts') {
      // The time of the processor, that of the reading thread included: a wait for a processor is no work of the page.
      const { user, system } = process.cpuUsage(started)
      const worked = (user + system) / 1000
      assert.ok(worked < 5000, `${path} took ${worked} ms of the processor (limit 5000 ms)`)
    }
  }
  assert.deepEqual(
    opened.map((page) => ('reason' in page ? page.reason : 'opened')),
    browserPages.map(([, , wall]) => (wall ? 'browser check' : 'opened')),
  )
  const gate = citationWorkers(resolve)[1]!
  for (const [path, , wall] of browserPages) {
    const result = await gate.run(workerRequest(`> Absent quotation.\nSource: ${base}${path}`))
    // A page without any text proves nothing absent, whatever its markup is.
    const reason = wall ? 'browser check' : /script|incapsula/.test(path) && path !== '/text-incapsula' ? 'no page text' : undefined
    assert.equal(result.status, reason ? 'succeeded' : 'failed', path)
    assert.ok(
      result.text!.includes(reason ? `- not opened: ${base}${path} (${reason})` : `- not found: [report:1] "Absent quotation." at ${base}${path}`),
      result.text,
    )
    assert.match(result.text!, reason ? /0 found, 0 not found, 1 not opened/ : /0 found, 1 not found, 0 not opened/)
    assert.equal(hits.filter((hit) => hit === path).length, 2, 'one request per open, with no browser-check retry')
  }
  for (const [path, , , , read] of encodedPages) {
    const result = await gate.run(workerRequest(`> The café is open on Sundays.\nSource: ${base}${path}`))
    assert.match(result.text!, read ? /1 found, 0 not found, 0 not opened/ : /0 found, 1 not found, 0 not opened/, path)
  }
  for (const [path, words = 'The café is closed on Sundays.'] of [
    ['/header'],
    ['/meta'],
    ['/meta-equiv'],
    ['/repeated-header'],
    ['/first-header'],
    ['/unknown-label'],
    ['/replacement-characters', 'The cafÃ© is open on Sundays.'],
  ] as [string, string?][]) {
    const absent = await gate.run(workerRequest(`> ${words}\nSource: ${base}${path}`))
    assert.match(absent.text!, /0 found, 1 not found, 0 not opened/, path)
  }
  const page = await openPage(`${base}/page`, signal, resolve)
  assert.ok('body' in page, JSON.stringify(page))
  if (!('body' in page)) return
  assert.equal(page.text, 'Case matters\nWords across tags & entities.\nUnchanged “quotes”—dashes.\nA © — ©')
  assert.match(page.body, /<b>across<\/b>/)
  assert.deepEqual(await openPage(`${base}/json`, signal, resolve), {
    body: '{"words":"Raw JSON"}',
    text: '{"words":"Raw JSON"}',
    strings: 'words\n\ud800Raw JSON',
  })
  // Each end comes when the page goes to a thread: the process is free to see it, and the thread has stopped when the page returns.
  const read = `${'Item\n'.repeat(20_000)}${'Word\n'.repeat(20_000)}End.`
  const strings = `${'Item\n'.repeat(20_000)}\n\ud800End.`
  for (const [path, end, expected] of [
    ['unclosed', 'conversion', 'page too complex'],
    ['unclosed', 'attempt', 'cancelled'],
    ['unclosed', 'memory', 'page too complex'],
    ['unclosed', 'download', read],
    // JSON still has its text as served, and proves nothing absent, when its strings are not known.
    ['long-json', 'conversion', `page too complex: ${longJson}`],
    ['long-json', 'download', strings],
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
    assert.equal(finished, end === 'download', `${end}: the end does not wait for the text`)
    assert.equal(heap, 1024)
    assert.equal(thread!.threadId, -1, `${end}: the thread has exited`)
    assert.deepEqual(
      timed.mock.calls.map((call) => call.arguments[0]),
      [20_000, 20_000],
      'the download and the conversion have twenty seconds each',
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
  assert.ok(resolved.length >= hits.length)
  assert.equal(hits.filter((path) => path === '/page').length, 1, 'the redirect to a local literal was never connected')
  assert.deepEqual(await openPage('file:///etc/passwd', signal, resolve), { reason: 'unsupported scheme' })
  assert.deepEqual(await openPage(`http://name:secret@page.test:${port}`, signal, resolve), { reason: 'credentials in address' })
  const abort = new AbortController()
  const arrived = new Promise<void>((done) => server.once('request', () => done()))
  const pending = openPage(`${base}/slow`, abort.signal, resolve)
  await arrived
  abort.abort()
  assert.deepEqual(await pending, { reason: 'cancelled' })
  // The time limit would close the connection too: here it never comes.
  limits.mockImplementation(() => new AbortController().signal)
  assert.deepEqual(await openPage(`${base}/binary`, signal, resolve), { reason: 'not text' })
  const connections = () => new Promise<number>((done, fail) => server.getConnections((error, count) => (error ? fail(error) : done(count))))
  for (let i = 0; i < 200 && (await connections()); i++) await sleep(100)
  assert.equal(await connections(), 0, 'no connection stays open, also of a body that was not read to its end')
})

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
  let served = 0
  const server = createServer((req, res) => {
    const kind = req.url!.slice(1)
    const text = kind === 'text-then-words' && !served++
    res.setHeader('content-type', text ? 'text/plain' : 'application/pdf')
    res.end(text ? 'Words of a table.' : kind)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const directory = mkdtempSync(join(tmpdir(), 'pdf-'))
  const path = process.env.PATH
  t.after(() => {
    process.env.PATH = path
    rmSync(directory, { recursive: true, force: true })
    server.close()
  })
  process.env.PDF_TEST_LOGIN = 'secret'
  t.after(() => {
    delete process.env.PDF_TEST_LOGIN
  })
  const { port } = server.address() as AddressInfo
  const resolve: ResolveAddress = async () => '127.0.0.1'
  const open = (kind: string) => openPage(`http://page.test:${port}/${kind}`, new AbortController().signal, resolve)
  process.env.PATH = directory
  assert.deepEqual(await open('words'), { reason: 'no PDF reader' }, 'a machine without the program')
  process.env.PATH = `${directory}:${path}`
  // Its sleep has a length of this run alone, by which it is found.
  const hanging = `61.${randomInt(1e6, 1e7)}`
  // A stand-in for the program: the body of the page says what it does.
  writeFileSync(
    join(directory, 'pdftotext'),
    `#!/bin/sh
case "$*:$(cat)" in
  '-enc UTF-8 - -:'*words) printf 'Words over\\ntwo   lines.\\f' ;;
  *:reach) ls '${homedir()}' '${directory}' 2>&1 | grep -v 'No such'; echo "$PDF_TEST_LOGIN"; tail -n +3 /proc/net/dev | grep -v lo: ; (: > /made) && echo wrote; ulimit -v ;;
  *:hanging) echo half; sleep ${hanging} ;;
  *:unlinked) exit 127 ;;
  *:forbidden) exit 126 ;;
  *:scan) printf '\\f' ;;
  *:damaged) echo half; exit 1 ;;
  *:endless) while :; do echo 'More words, and more words, and more words, and more words.'; done ;;
esac
`,
  )
  chmodSync(join(directory, 'pdftotext'), 0o755)
  assert.deepEqual(await open('words'), { body: '', text: 'Words over\ntwo\nlines.', partial: 'words not in the text of the PDF' })
  assert.deepEqual(
    await open('reach'),
    { body: '', text: '1048576', partial: 'words not in the text of the PDF' },
    'it sees no home, login or network, writes nothing, and its memory has a limit',
  )
  for (const kind of ['scan', 'damaged', 'endless']) assert.deepEqual(await open(kind), { reason: 'unreadable PDF' }, kind)
  for (const kind of ['unlinked', 'forbidden']) assert.deepEqual(await open(kind), { reason: 'no PDF reader' }, `a program that cannot start: ${kind}`)
  const hang = (signal: AbortSignal, seconds: number) => pdfText(Buffer.from('hanging'), { signal, seconds, characters: 100 })
  assert.deepEqual(await hang(new AbortController().signal, 1), { reason: 'unreadable PDF' }, 'a conversion that takes too long')
  // bubblewrap can outlive a stop that comes while it starts: what it then starts has the time limit still.
  const started = Date.now()
  await Promise.all([10, 30, 60, 90, 120, 200].map((after) => hang(AbortSignal.timeout(after), 5)))
  assert.ok(Date.now() - started < 4000, 'a stop is not waited out')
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
  // A Host killed while bubblewrap starts leaves the program until its time limit: the next Host ends it before it answers.
  const gate = citationWorkers(resolve)[1]!
  const abandoned = `left-${randomInt(1e6, 1e7)}`
  const left = gate.run({ ...workerRequest(`> Words.\nSource: http://page.test:${port}/hanging`), attempt: `${abandoned}.citations.1` })
  for (let i = 0; i < 200 && !running().length; i++) await sleep(20)
  assert.equal(running().length, 1)
  assert.equal(await gate.settle!(`${abandoned}.citations.1`, { work: abandoned, step: 'citations' }), true)
  assert.deepEqual(running(), [], 'no process of a settled Attempt is alive')
  await left
  // A bubblewrap that cannot make its namespaces is no fault of the PDF.
  writeFileSync(join(directory, 'bwrap'), '#!/bin/sh\necho "bwrap: No permissions to create new namespace" >&2; exit 1\n', { mode: 0o755 })
  assert.deepEqual(await open('words'), { reason: 'no PDF reader' })
  rmSync(join(directory, 'bwrap'))
  const source = `http://page.test:${port}/words`
  const result = await gate.run(workerRequest(`> Words over two lines.\n>\n> Words of a table.\nSource: ${source}`))
  assert.equal(result.status, 'succeeded')
  assert.ok(
    result.text!.includes(`1 quotations: 0 found, 0 not found, 1 not opened, 0 without a source.
- found: [report:1] "Words over two lines."
- not opened: ${source} (words not in the text of the PDF)`),
    result.text,
  )
  const changing = { step: 'report', text: `> Words of a table.\nSource: ${source.replace('words', 'text-then-words')}` }
  const before = await checkCitations(changing, new AbortController().signal, resolve)
  const after = await checkCitations(changing, new AbortController().signal, resolve, [before])
  assert.match(after.text, /\(words not in the text of the PDF\)\nThe passages not found or not opened here were found by an earlier/)
})

test('a passage is found only where the page says it, and a page that shows no text proves nothing absent', { timeout: 60_000 }, async (t) => {
  // The content type, the body, passages the page holds and passages it does not.
  const html = 'text/html; charset=utf-8'
  const plain = 'text/plain; charset=utf-8'
  const pages: [string, string, string[], string[]][] = [
    [
      html,
      '<p>It helped 45% of patients.</p><p>Of these, 5% of adults left.</p>',
      ['45% of patients.', '5% of adults left.', '% of patients.'],
      ['5% of patients.'],
    ],
    [
      html,
      '<p>The dose was 100 mg, then 10mg.</p><p>The rate was 4.5% of all, of 10,000 people.</p>',
      ['The dose was 100', 'then 10', '4.5% of all', '10,000 people'],
      ['The dose was 10', '5% of all', 'The rate was 4', 'of 10', '000 people'],
    ],
    [
      plain,
      'It is ineffective in children12 and in 2020. It is safe, effective in adults.',
      ['ineffective in children', 'effective in adults', 'in 2020', 'in 2020.'],
      ['effective in children', 'effective in child'],
    ],
    // A place that only holds the passage within a word does not hide a later one.
    [plain, `${'ineffective in children, '.repeat(50)}effective in children.`, ['effective in children'], []],
    [
      html,
      '<table><tr><td>Deaths</td><td>3</td><td>5</td></tr><tr><td>Births</td><td>35</td></tr><tr><td>All</td><td>1 000</td></tr></table>',
      ['Deaths 3 5', 'Deaths | 3 | 5', 'Deaths', '3', 'Births 35', '35', 'All 1000'],
      ['Deaths 35'],
    ],
    [plain, '| Deaths | 3 | 5 |\nLosses\t3\t5\nGains  3  5', ['Deaths 3', '| Deaths | 3 | 5 |', 'Losses 3 5'], ['Deaths 35', 'Losses 35', 'Gains 35']],
    // In preformatted text a line break and columns part digits, also where elements stand between; in other text neither does.
    [
      html,
      '<pre>Deaths 3\n5 of <i>the men</i>\nleft early, 1 <b>000</b> stayed</pre><p>Births 3\n5, twins 4   6</p><script>x = "Costs 3   5 there"</script>',
      ['Deaths 3 5', 'Deaths 3.', 'of the men left early', '1000 stayed', 'Births 35', 'twins 46', 'Costs 35 there'],
      ['Deaths 35'],
    ],
    [
      html,
      '<PRE class="a">Deaths 3    5\nLosses 3\t5\nIt pays 6  million\n<pre>Gains <b>1</b> 000</pre><b>Costs 3 </b><i> 5</i></PRE><p>Births 3   5</p>',
      ['Deaths 3 5', 'Costs 3 5', 'Gains 1000', 'Births 35'],
      ['Deaths 35', 'Losses 35', 'Costs 35', 'pays 6.'],
    ],
    // Where a `pre` of the page as served begins and ends, and every line break in it.
    [
      html,
      '<!-- <pre> --><script>x = "<pre>Costs 3   5 there"</script><script>y = "Gains 3   5 here"</script><pre>a </prefix> Deaths 3   5 now\rLosses 3\r5 now\fBirths 3\f5 now</pre>',
      ['Costs 35 there', 'Gains 35 here', 'Deaths 3 5 now'],
      ['Deaths 35 now', 'Losses 35 now', 'Births 35 now'],
    ],
    [
      html,
      '<p>Text.</p><!--><pre>Deaths 3   5 now</pre><!---><pre>Births 3   5 now</pre><!-- a -->',
      ['Deaths 3 5 now', 'Births 3 5 now'],
      ['Deaths 35 now', 'Births 35 now'],
    ],
    // What stands apart on the page without a space in its source, footnote numbers included.
    [
      html,
      '<h2>Results</h2><div>it helped</div><ul><li>first</li><li>second</li></ul>lines<br>end <span>menu</span><span>of drugs</span> in 2020<sup>12</sup><p><b>Methods</b>We asked them.</p>',
      ['it helped', 'first', 'second', 'lines', 'end menu', 'of drugs', 'in 2020', 'We asked them.', 'Results it helped', 'helpedfirst'],
      [],
    ],
    // Where an element begins or ends a passage can, whatever stands beside it; within one text it cannot.
    [
      html,
      '<p><strong>METHODS</strong>We asked them all.</p><p><strong>AIM</strong>To assess the drug.</p><p><b>Results</b>HIV patients improved.<b><i>Limits</i></b>it was short.</p>',
      ['We asked them all.', 'METHODS', 'METHODS We asked', 'To assess the drug.', 'HIV patients improved.', 'it was short.'],
      ['e asked them all.', 'METHOD', 'o assess the drug.', 'IV patients improved.'],
    ],
    [
      html,
      '<p><strong>Table 1</strong>45% of patients left.</p><p>Aim<sup>2</sup><b>Drug</b>it works.<a href="/a">12</a>30 left <a href="/b">there</a>after.<img src="/c">9 came. Over 1500.<i>5</i> MW</p>',
      ['45% of patients left.', 'it works.', '30 left', 'left there', 'after.', '9 came.', 'Over 1500', 'Over 1500.'],
      ['5% of patients left.', '0 left', 'fter.'],
    ],
    [
      html,
      '<p><b>Hyper</b>tension fell, <b>in</b>effective <i>4</i>5% in\u00adhuman super<wbr>natural</p>',
      ['tension fell', 'Hypertension fell', 'ineffective 45%', 'inhuman', 'supernatural', 'natural'],
      ['ension fell', 'human'],
    ],
    [
      html,
      '<p>Text.</p><script>x = "\\x3cp\\x3eThe drug works well."; y = "%3Cp%3EThe cure helps all."; z = "for%C3%AAteria food, \\x4Another one\\u00207 units left"</script>',
      ['The drug works well.', 'The cure helps all.', '7 units left'],
      ['teria food', 'nother one'],
    ],
    // A full stop or a comma between two digits is within a number, also when it is the end of a sentence and a footnote number.
    [
      plain,
      'The plant gives 1500.5 MW to 1,2 of 12,50 towns, p < .05 there. It began in 2020.12 Then it helped adults.12 Then 7, 8 or by 45%.12 Then (all).3 Then on...4 left.',
      ['The plant gives 1500.5', '1500.5 MW', 'it helped adults.', '12 Then 7', '8 or by 45%.', 'Then (all).', '4 left.'],
      [
        'The plant gives 1500',
        'The plant gives 1500.',
        '.5 MW',
        '5 MW',
        'MW to 1',
        'MW to 1,',
        '2 of',
        ',50 towns',
        '50 towns',
        '05 there',
        'It began in 2020',
        'It began in 2020.',
      ],
    ],
    [plain, '该药对儿童无效且安全。患者为45%。ยานี้ปลอดภัยสำหรับเด็ก', ['儿童无效', '安全。', '患者为', 'ปลอดภัย'], ['5%。']],
    // The markup counts for several words, and there too only for whole ones.
    [
      html,
      '<link href="app.37f2.css"><p>Text.</p><script>x = {"a":"one\\nThe drug works, 45% of all.","b":"该药对儿童有效。"}</script>',
      ['The drug works', '45% of all', '该药对儿童有效。'],
      ['37', 'drug', 'he drug works', '5% of all'],
    ],
    // There an entity counts as the character it stands for, and a comment as nothing.
    [
      html,
      '<p>It is in&shy;effective in adults.</p><p>The rate was 4&#46;5% of patients.</p><p>The share was 4<!-- a note -->5% of cases.</p><p>The caf&eacute;s open late.</p><p>We saw 1&shy;<!-- a --><!-- b -->2 of them.</p>',
      ['ineffective in adults.', '4.5% of patients.', '45% of cases.', 'cafés open late.'],
      [
        'effective in adults.',
        'It is in',
        '5% of patients.',
        'The rate was 4',
        '5% of cases.',
        'The share was 4',
        's open late.',
        'The caf',
        '2 of them.',
        'We saw 1',
      ],
    ],
    [
      html,
      '<p>one&nbsp;the drug works&mdash;now &quot;it helps all&quot;<!-- a -->.</p><script>x = "one&nbsp;The cure works&mdash;now &quot;It heals all&quot; 7<!-- a -->."; while (n-->5 of m) "in&shy;effective for all"</script><i title="4&#46;5% of all&nbsp;men"></i>',
      ['the drug works', 'it helps all', 'The cure works', 'It heals all', '5 of m', 'of all'],
      ['effective for all', '5% of all'],
    ],
    ['application/json', '{"a":"one\\nThe","b":"\\u003cp\\u003eWords"}', ['The', 'Words'], ['he']],
    // Its strings count decoded too, names included, each by itself and with the rules of a page text.
    [
      'application/json',
      '["he said \\"go home\\" now","caf\\u00e9 is open now",{"the \\"key\\" words":"\\u00e0 3  5"},"\\u00e0 6  million"]',
      ['he said "go home" now', 'café is open now', 'café is open now.', 'the "key" words', 'à 3 5', 'is open now",{"the'],
      ['now café', 'now café is open now', 'afé is open now', 'à 35', 'à 6.'],
    ],
    ...['application/ld+json; charset=utf-8', 'text/json'].map(
      (type) => [type, '"caf\\u00e9 is open now"', ['café is open now'], []] as [string, string, string[], string[]],
    ),
    // One that does not parse, and one of another type, count only as served.
    ['application/json', '["caf\\u00e9 is open now","it is here"', ['it is here'], ['café is open now']],
    [plain, '["caf\\u00e9 is open now","it is here"]', ['it is here'], ['café is open now']],
    // The same visible words in other characters.
    [plain, 'Việt Nam có thuốc'.normalize('NFD'), ['Việt Nam có thuốc'], ['Viet Nam']],
    [plain, 'Việt Nam có thuốc', ['Việt Nam có thuốc'.normalize('NFD')], []],
    // Also with more than 30 marks on a letter, in the same spelling.
    [plain, `cafe${'\u0301\u0316'.repeat(20)}s open late`, [`cafe${'\u0301\u0316'.repeat(20)}s open`], []],
    // The separator of a long run of marks changes no match: in words composed twice, beside a dropped character.
    [
      plain,
      `The cafe${'\u0301'.repeat(40)}s open late today.`,
      [
        `"The cafe${'\u0301'.repeat(40)}s open"`,
        `The cafe${'\u0301'.repeat(40)}s<br>open late`,
        `The caf\u00e9${'\u0301'.repeat(29)}\u034f${'\u0301'.repeat(10)}s open late today.`,
      ],
      [`The cafe${'\u0301'.repeat(39)}s open`, `The cafe${'\u0301'.repeat(30)}`],
    ],
    [plain, `The cafe${'\u0301'.repeat(20)}\u200c${'\u0301'.repeat(20)}s open`, [`The cafe${'\u0301'.repeat(40)}s open`], []],
    // Nor at the end of a word, where a U+034F of the page itself stays.
    [
      plain,
      `The cafe${'\u0301'.repeat(30)} is open at the cafe${'\u0301'.repeat(30)}\nThe bar\u034f is shut`,
      [`The cafe${'\u0301'.repeat(30)}`, `The caf\u00e9${'\u0301'.repeat(29)}`, `at the cafe${'\u0301'.repeat(30)}.`, 'The bar\u034f'],
      [],
    ],
    [plain, 'effec\u00adtive in\u2060 Per\u200csian', ['effective in Persian', 'effective\u00ad in Per\u200csian'], []],
    // A digit that the page parts from the next one is no part of a passage that ends before it.
    [plain, 'Chapter\n1\n1 more', ['1.'], ['11.']],
    // A closing mark where the page has another one, a line break or its end.
    [
      plain,
      'It is $349 for the Pro plan, was 14 days (n=24); costs $149, $249, or 7: all. A line\nends  \nhere',
      ['for the Pro plan.', '14 days (n=24).', '$149, $249...', 'or 7;', 'A line.', 'ends.', 'here.', 'here…'],
      ['Pro.', 'It is.', '349.', '(n.', '49, $249.', 'plan!', 'Pro; plan.'],
    ],
    [html, '<p>The <b>Pro plan</b>, for all</p><p>It <i>ends</i></p>We pay $5\nmillion', ['The Pro plan.', 'It ends.'], ['We pay $5.']],
    [html, 'We pay $5\nmillion', [], ['We pay $5.']],
    // Two spaces are none; what the check does not look through is no end of the text.
    [plain, `pays 5  million, 6${' '.repeat(60)}million, 7${'.'.repeat(60)}8, 9${'\u00ad'.repeat(60)}0 more`, [], ['pays 5.', '6.', '7,', '9.']],
    // One pair of quotation marks around the whole passage, and a closing mark on either side of the second.
    [
      plain,
      'We saw 99.9% field-level accuracy here. Starter is $500 a month in credits: p = 0.458 and ×.12',
      [
        '"99.9% field-level accuracy"',
        '“99.9% field-level accuracy”',
        '- **"99.9% field-level accuracy"**',
        '"month in credits."',
        '“month in credits”,',
        '"saw<br>99.9%"',
        '"×.12"',
      ],
      [
        '"9% field-level accuracy"',
        '"accuracy."',
        '"accuracy".',
        '"99.9% field-level accuracy',
        '99.9%" field-level "accuracy',
        '".458"',
        '×12',
        '"."',
        '".".',
        '"%"',
        '%.',
        '...',
        '“”',
        '<br>',
        '"<br>".',
      ],
    ],
    // A line break tag, but not where it parts a number.
    [
      html,
      '<table><tr><td>S$60 for issuance of LTVP<br>S$30 for a Visa</td></tr></table><p>one two</p><p>Room 35 beds, 4.5 m, 1,000</p>',
      ['issuance of LTVP<br> S$30 for', 'LTVP<br>S$30', 'LTVP<BR/>S$30', 'one<br />two', 'one<br><br>two;'],
      ['one<br>three', 'one<b>two', 'Room 3<br>5 beds', '3<br> <br />5 beds', '3<BR>5 beds', '4.<br>5 m', '1<br>,000'],
    ],
    [plain, 'They said "one two", then left', ['"one<br>two",'], []],
    // What is found as the page is served.
    [plain, 'a<br>b "c" d.. 3<br>5', ['a<br>b', '"c"', 'd..', '3<br>5', '"a<br>b"'], []],
    // Another number, word or sign.
    ...([
      ['$99.', '$99.50'],
      ['1,', '1,000'],
      ['99%', '99'],
      ['99%.', '99, all'],
      ['at 5.', 'at 5:30'],
      ['1.', '1/2'],
      ['5.', '5-10'],
      ['5.', '5 000'],
      ['5.', '5 million'],
      ['5.', '5 M'],
      ['9.', '9‰'],
      ['4.', '4·5'],
      ['We can.', "We can't"],
      ['C.', 'C#'],
      ['pro.', 'pro-choice'],
      ['Is it safe.', 'Is it safe?'],
      ['Room 3<br>5 beds', 'Room 35 beds'],
    ].map(([passage, page]) => [plain, page, [], [passage]]) as [string, string, string[], string[]][]),
    // The title, a description and the body, with what follows an early end of it, are read alike, and each is a text of its own.
    ...['', `<!--${'x'.repeat(64 * 1024)}-->`].map(
      (long) =>
        [
          html,
          `<html><head><title>Research &amp; Development\n grows by 4&#46;5% of all</title><META NAME="Description" content="Caf&eacute;s &amp; bars open"><meta name="author" content="One &amp; two"></head>
<body><p>Early words.</p></body>${long}<p>Late caf&eacute;s <b>&amp;</b> bars.</p></html>Last &amp; least.`,
          [
            'Research & Development grows',
            'Development',
            'grows by 4.5% of all.',
            'Cafés & bars open.',
            'Late cafés & bars.',
            'Early words. Late cafés',
            'Last & least.',
          ],
          [
            'Research & Development shrinks',
            '5% of all',
            'esearch & Development',
            'Research & Development.',
            'afés & bars',
            '4.5% of all Early words.',
            'of all Cafés & bars',
            'bars open Research & Development',
            'bars open Early words',
            'least. Research & Development',
            'One & two',
          ],
        ] as [string, string, string[], string[]],
    ),
    [
      html,
      '<title>Costs &amp; gains</title><meta name="description" content="A &amp; B">It helps.<svg><title>An icon</title></svg>there',
      ['Costs & gains', 'It helps.', 'A & B', 'It helps. An icon there'],
      ['gains It helps.', 'there A & B'],
    ],
    [
      html,
      '<body><title>Costs &amp; gains</title>It helps.<template><title>Inner</title><meta name="description" content="A &amp; B"></template><svg><meta name="description" content="C &amp; D"></svg>',
      ['Costs & gains', 'It helps. Inner'],
      ['gains It helps.', 'A & B', 'C & D'],
    ],
    // XML has its entities decoded once; what it writes as served counts as in HTML.
    ...['text/xml; charset=utf-8', 'text/vnd.a+xml'].map(
      (type) =>
        [
          type,
          '<title>Research &amp; Development grows</title><p a="&quot;x&apos;s&quot;">caf&#233;s &#xE9;t&#xe9; &lt; 5, 4&#46;5% of men, &amp;lt; R &#x110000;T, Deaths 3&#10;5</p>',
          ['Research & Development grows', 'Research &amp; Development grows', `"x's"`, 'cafés été < 5', '4.5% of men', '&lt; R', '&#x110000;T'],
          ['Research & Development shrinks', '5% of men', 'afés été', 'Deaths 35', 'men, <'],
        ] as [string, string, string[], string[]],
    ),
    ['text/xml', `<a>${'x '.repeat(40_000)}</a><b>One &amp; two</b>`, ['One & two'], ['One & three']],
    [plain, 'One &amp; two', ['One &amp; two'], ['One & two']],
  ]
  const filler = ' Readers of research articles meet it.'.repeat(8)
  const app = '<script src="/app.js"></script>'
  // The path, the status, the body, and why the page proves nothing absent.
  const unread: [string, number, string, string | undefined][] = [
    ['/accepted', 202, '', 'HTTP 202'],
    ['/accepted-words', 202, '<p>Known words. Please wait.</p>', 'HTTP 202'],
    ['/script', 200, '<body><script src="/app.js"></script></body>', 'no page text'],
    ['/javascript', 200, '<body><noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div></body>', 'needs JavaScript'],
    ['/js', 200, '<body><p>Please enable JS and disable any ad blocker</p></body>', 'needs JavaScript'],
    ['/title-script', 200, '<html><head><title>The app</title><script src="/app.js"></script></head></html>', 'no page text'],
    ['/title-words', 200, '<title>The app</title><script src="/app.js"></script>It helps.', undefined],
    // The passage stands at more places, each within a number, than one check looks at; a long one at fewer.
    ['/many-places', 200, '45% '.repeat(700_000), 'search limit'],
    ['/long-places', 200, `4${'5'.repeat(500_000)}`, 'search limit'],
    ['/about-javascript', 200, `<p>You need to enable JavaScript to run this app.${' Readers of research articles meet it.'.repeat(8)}</p>`, undefined],
    ['/before-bound', 200, `${'45% '.repeat(600_000)}5%`, undefined],
    ['/long', 200, 'x'.repeat(8 * 1024 * 1024), undefined],
    ['/moved-home', 302, '/', 'redirected to the home page'],
    ['/?from=home', 302, '/', undefined],
    ['/moved', 302, '/other?token=1', undefined],
    ['/title-places', 200, `<title>${'45% '.repeat(700_000)}</title><body>Words.</body>`, 'search limit'],
    // A page that still loads or leads on is read as it is served.
    ['/refresh', 200, '<meta http-equiv="refresh" content="0; url=/target">Redirecting...', undefined],
    ['/loading', 200, `<body><div>Loading...</div>${app}</body>`, undefined],
    // A script has still to make the text when all there is besides is what `noscript` says.
    [
      '/noscript-template',
      200,
      `<head><template>Item row</template></head><body><noscript>Bitte Skripte einschalten.</noscript>${app}</body>`,
      'needs JavaScript',
    ],
    ['/template-only', 200, `<body><template>Item row</template>${app}</body>`, 'needs JavaScript'],
    ['/template-words', 200, `<body><template>Item row</template>It helps.${app}</body>`, undefined],
    [
      '/noscript',
      200,
      `<head><title>Die App</title></head><body><noscript>Bitte Skripte <b>einschalten</b>.</noscript><div id="root">&nbsp;</div>${app}</body>`,
      'needs JavaScript',
    ],
    ['/noscript-title', 200, `<title>Die App</title>${app}<noscript>Bitte Skripte einschalten.</noscript>`, 'needs JavaScript'],
    ['/noscript-static', 200, '<body><noscript>Bitte Skripte einschalten.</noscript></body>', undefined],
    ['/noscript-words', 200, `<body><noscript>Bitte Skripte einschalten.</noscript>It helps.${app}</body>`, undefined],
    ['/noscript-long', 200, `<body><noscript>Bitte.${filler}</noscript>${app}</body>`, undefined],
  ]
  const server = createServer((req, res) => {
    if (req.url === '/long-json') {
      res.setHeader('content-type', 'application/json')
      res.end(`["${'x'.repeat(8 * 1024 * 1024 - 100)}","Known words."]`)
      return
    }
    const page = pages[Number(/^\/page\/(\d+)$/.exec(req.url!)?.[1])]
    const [, status, body] = unread.find(([path]) => path === req.url) ?? []
    if (status === 302) {
      res.writeHead(302, { location: body })
      res.end()
      return
    }
    res.writeHead(status ?? 200, { 'content-type': page?.[0] ?? (body && !body.includes('<') ? plain : html) })
    res.end(page?.[1] ?? body ?? '<p>Known words. Welcome.</p>')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const base = `http://page.test:${(server.address() as AddressInfo).port}`
  const gate = citationWorkers(async () => '127.0.0.1')[1]!
  const check = async (report: string) => {
    const { text, status } = await gate.run(workerRequest(report))
    const verdict = /\nCitation check .*: (.*)/.exec(text!)![1]
    assert.equal(status, verdict === 'fail' ? 'failed' : 'succeeded')
    return { text: text!, verdict }
  }
  const wrong: string[] = []
  for (const [i, [, , held, absent]] of pages.entries())
    for (const [words, expected] of [...held.map((one) => [one, 'pass']), ...absent.map((one) => [one, 'fail'])] as [string, string][]) {
      const { verdict } = await check(`> ${words}\nSource: ${base}/page/${i}`)
      if (verdict !== expected) wrong.push(`page ${i}: ${words}: ${verdict}`)
    }
  for (const [path, , , why] of unread) {
    const { text, verdict } = await check(
      `> ${/^\/(?:many|title)-places$/.test(path) ? '5%' : path === '/long-places' ? '5'.repeat(2_000) : 'Absent words.'}\nSource: ${base}${path}`,
    )
    if (why ? verdict !== 'no verdict' || !text.includes(`- not opened: ${base}${path} (${why}`) : verdict !== 'fail')
      wrong.push(`${path}: ${verdict}, not ${why ?? 'fail'}`)
  }
  assert.deepEqual(wrong, [])
  assert.equal((await check(`> 5%\nSource: ${base}/before-bound`)).verdict, 'pass')
  const both = await check(`> Absent words.\n>\n> 5%\nSource: ${base}/many-places`)
  assert.ok(
    both.verdict === 'fail' &&
      both.text.includes('- not found: [report:1] "Absent words."') &&
      !both.text.includes('[report:2]') &&
      both.text.includes('/many-places (search limit)\n'),
    both.text,
  )
  // All passages count against one bound: on a page of 8 MiB it is met after 160 walks, in one quotation as in 40.
  // A passage that ends in a closing mark takes two.
  for (const [quotations, passages, mark, absent] of [
    [1, 2_000, '', 160],
    [40, 50, '', 160],
    [1, 2_000, '.', 80],
  ] as const) {
    const many = await check(
      Array.from(
        { length: quotations },
        (_, q) => `${Array.from({ length: passages }, (_, i) => `> Absent ${q} ${i}${mark}`).join('\n>\n')}\nSource: ${base}/long`,
      ).join('\n\n'),
    )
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
  for (const path of ['/accepted-words', '/moved-home']) assert.equal((await check(`> Known words.\nSource: ${base}${path}`)).verdict, 'pass', path)
})

test('a run of combining marks or of one letter as long as a page allows does not hold the process', { timeout: 120_000 }, async (t) => {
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
      letters: ['plain', 'a'.repeat(size), 'a'.repeat(size / 8) + 'b' + 'a'.repeat(size / 8)],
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
    (['none', 'page', 'body', 'absent', 'quotation', 'letters'] as const).map(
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
  assert.deepEqual(ended, ['none: pass', 'page: pass', 'body: pass', 'absent: fail', 'quotation: fail', 'letters: fail'])
})

test('the places of a passage are looked at in time in line with the page and the passage together', { timeout: 120_000 }, async (t) => {
  // Each passage stands at many places of its page, always with an edge within a word or number, or with digits side by side that the page parts.
  // `most` is near the longest page that the bound on searching lets the check decide.
  const cases: Record<string, { most: number; of: (length: number) => [type: string, page: string, passage: string] }> = {
    // The count of digits before the end is a multiple of 4, as the page repeats after 4, or one place is always enough.
    'digits that the page parts in two places by turns': { most: 71_680, of: (n) => ['plain', '1\n1\n11\n'.repeat(n / 7), `${'1 '.repeat(n / 8)}111`] },
    'a start within a number': { most: 72_000, of: (n) => ['plain', '11\n'.repeat(n / 3), `1${' 11'.repeat(n / 12)}`] },
    'an end within a number': { most: 72_000, of: (n) => ['plain', '11\n'.repeat(n / 3), `${'11 '.repeat(n / 12)}1`] },
    'digits joined only at the end': { most: 72_000, of: (n) => ['plain', '11\n'.repeat(n / 3), `${'11 '.repeat(n / 12)}1111`] },
    'places far behind the start of a comment': {
      most: 56_000,
      of: (n) => ['html', `<p>Words.</p><!--${'<-'.repeat((n / 16) * 7)}${'-->a bc '.repeat(n / 64)}`, Array(12).fill('a b').join('\n>\n> ')],
    },
    'places within one comment': { most: 56_000, of: (n) => ['html', `<p>Words.</p>${'a b<!--'.repeat(n / 7)}-->c`, 'a b'] },
  }
  const server = createServer((req, res) => {
    const [, name, length] = req.url!.split('/')
    const [type, page] = cases[decodeURIComponent(name!)]!.of(Number(length))
    res.setHeader('content-type', `text/${type}; charset=utf-8`)
    res.end(page)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const time = async (name: string, length: number) => {
    const text = `> ${cases[name]!.of(length)[2]}\nSource: http://page.test:${(server.address() as AddressInfo).port}/${encodeURIComponent(name)}/${length}`
    let least = Infinity
    for (let run = 0; run < 5; run++) {
      const began = performance.now()
      const { verdict } = await checkCitations({ step: 'report', text }, new AbortController().signal, async () => '127.0.0.1')
      least = Math.min(least, performance.now() - began)
      // Decided within the bound on searching.
      assert.equal(verdict, 'fail', name)
    }
    return least
  }
  const slow: string[] = []
  for (const [name, { most }] of Object.entries(cases)) {
    await time(name, most / 8)
    const [short, long] = [await time(name, most / 8), await time(name, most)]
    const seen = `${name}: ${short.toFixed(1)} ms, for 8 times the text ${long.toFixed(1)} ms`
    t.diagnostic(seen)
    // 8 times at most in line with the text; toward 64 times with the product.
    if (long > 12 * short) slow.push(seen)
  }
  assert.deepEqual(slow, [])
})

test('note and gate append the exact subject, counts and Verdict, fetching each address once per run', { timeout: 300_000 }, async (t) => {
  let hits = 0
  let serving: (() => void) | undefined
  const wordy = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ')
  const link = `[word0](https://example.org/${'a'.repeat(60)})`
  const ticks = `tick${' -- tock'.repeat(38)}`
  const server = createServer((req, res) => {
    hits++
    if (req.url === '/prepared') {
      res.setHeader('content-type', 'text/html')
      res.end('<p>Prepared “page”.</p>')
      return
    }
    if (req.url === '/long' || req.url === '/over-limit') {
      res.setHeader('content-type', 'text/html')
      res.end('<body>' + 'x'.repeat(req.url === '/long' ? 6_000_000 : 8 * 1024 * 1024) + '<p>Words <b>near</b> the end.</p></body>')
      return
    }
    if (req.url === '/near') {
      res.setHeader('content-type', 'text/plain')
      res.end(
        `Go in by the door. The cat sat on the mat — all day. A sign reads "keep\n- found: [report:1] \x1b"off the wet \u202egr\u00adass". Cows stood—all day--on hills. ${wordy} end. ${ticks} end.`,
      )
      return
    }
    if (req.url === '/pending') {
      serving?.()
      return
    }
    if (req.url === '/nested') {
      res.setHeader('content-type', 'text/html')
      res.end(`<body>Nested words.${'<pre>'.repeat(50)}x`)
      return
    }
    if (req.url!.startsWith('/deep/')) {
      res.setHeader('content-type', 'text/html')
      res.end(`<body>Deep words.${'<div>'.repeat(Number(req.url!.slice(6)))}`)
      return
    }
    res.setHeader('content-type', 'text/html')
    res.end(
      '<body>Words <b>across</b> tags &amp;\nentities. <p>Case matters.</p><p>“Curly”—dash.</p><p>A mapping’s [keys] are “unique”.</p>Middle text.<p>The [aliases] end.</p><p>Retrieve <math><semantics><mrow><mi>K</mi><mo>=</mo><mn>5</mn></mrow><annotation encoding="application/x-tex">K=5</annotation><annotation-xml encoding="application/xml"><mi>K=5</mi></annotation-xml></semantics></math> web pages.</p><h2>v4.6.7</h2><p>5. Literal marker.</p><p>6. More literal.</p><p>Read <a href="https://example.org/words">linked words</a> here (today).</p><script>raw `**evidence**`|</script></body>',
    )
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const address = `http://page.test:${(server.address() as AddressInfo).port}/`
  const resolve: ResolveAddress = async () => '127.0.0.1'
  const [note, gate, quoter] = citationWorkers(resolve) as [Worker, Worker, Worker]
  assert.deepEqual(
    [note.ref, gate.ref, quoter.ref, note.runtime, gate.runtime],
    ['citations/note', 'citations/gate', 'citations/quote', 'citations', 'citations'],
  )
  assert.deepEqual(quoter.capabilities, ['citations.quote', 'tier.economy', 'tier.standard', 'tier.frontier'])
  for (const worker of [note, gate])
    assert.deepEqual(worker.capabilities, [`citations.${worker === note ? 'note' : 'gate'}`, 'tier.economy', 'tier.standard', 'tier.frontier'])
  const quote = (words: string, url = address) => `> ${words}\nSource: ${url}`
  const cases: [string, string, string][] = [
    [
      [
        quote('Words across tags & entities .'),
        quote('Case matters. “Curly”—dash.'),
        quote('`Words` | **across** | tags & entities.'),
        quote('raw evidence'),
        quote('“Curly”—dash.'),
      ].join('\n'),
      'pass',
      '5 quotations: 5 found, 0 not found, 0 not opened, 0 without a source.',
    ],
    [
      [
        quote('case matters.'),
        quote('"Curly"-dash.'),
        quote('“Curly”–dash.'),
        quote(' ` * | \t'),
        quote('Words-across tags & entities.'),
        quote('Words (across) tags & entities.'),
      ].join('\n'),
      'fail',
      '6 quotations: 0 found, 6 not found, 0 not opened, 0 without a source.',
    ],
    [
      [
        quote('A mapping\'s keys are "unique".'),
        quote('A mapping’s [keys] are “unique”.'),
        quote('Words across [tags] & entities.'),
        quote('The aliases end.'),
        quote('Case matters.\n>\n> Middle text.\n>\n> The [aliases] end.'),
      ].join('\n'),
      'pass',
      '5 quotations: 5 found, 0 not found, 0 not opened, 0 without a source.',
    ],
    ['No written quotations.', 'no verdict', '0 quotations: 0 found, 0 not found, 0 not opened, 0 without a source.'],
    ['> Missing source.', 'no verdict', '1 quotations: 0 found, 0 not found, 0 not opened, 1 without a source.'],
    [quote('Unchecked', 'file:///unused'), 'no verdict', '1 quotations: 0 found, 0 not found, 0 not opened, 1 without a source.'],
  ]
  for (const [text, verdict, counts] of cases) {
    for (const worker of [note, gate]) {
      const before = hits
      const result = await worker.run(workerRequest(text))
      const hash = createHash('sha256').update(text).digest('hex')
      assert.ok(
        result.text?.startsWith(`${text}\n\n---\nCitation check (citations, version 6) of step report, sha256 ${hash}: ${verdict}\n${counts}\n`),
        JSON.stringify(result),
      )
      assert.match(result.text!, /words are on the page.*not that the report's claim follows from them/)
      assert.equal(hits - before, verdict === 'pass' || verdict === 'fail' ? 1 : 0)
      assert.deepEqual([result.usage, result.model, result.quota], [undefined, undefined, undefined])
      assert.equal(result.status, worker === gate && verdict === 'fail' ? 'failed' : 'succeeded')
      if (verdict === 'fail') {
        assert.ok(result.text!.includes(`- not found: [report:1] "case matters." at ${address}`))
        if (worker === gate) assert.equal(result.reason, `${counts} First not found: [report:1] "case matters." at ${address}`)
      }
    }
  }
  for (const marker of ['5.', '3)', '-', '*', '+', '#', '######']) {
    const result = await gate.run(workerRequest(quote(`${marker} Case matters.`)))
    assert.match(result.text!, /1 quotations: 1 found, 0 not found/, marker)
  }
  assert.equal((await gate.run(workerRequest(quote('5. Literal marker.\n> 6. More literal.')))).status, 'succeeded')
  assert.equal((await gate.run(workerRequest(quote('## v4.6.7')))).status, 'succeeded')
  const twoItems = await gate.run(workerRequest(quote('1. Case matters.\n> 2. “Curly”—dash.')))
  assert.match(twoItems.text!, /1 quotations: 1 found, 0 not found/)
  // The lines of a code fence are words of their passages: one found without them could be cited alone, and its fence line then be absent.
  const fenced = await gate.run(workerRequest(quote('```sh\n> Case matters.\n>\n> Middle text.\n> ```')))
  assert.deepEqual(fenced.text!.match(/^- (?:not )?found: .*"/gm), ['- not found: [report:1] "```sh Case matters."', '- found: [report:2] "Middle text. ```"'])
  for (const words of ['5 Case matters.', 'Case 5. matters.', 'Case # matters.', '####### Case matters.', '-Case matters.', '5. Absent words.']) {
    const result = await gate.run(workerRequest(quote(words)))
    assert.equal(result.status, 'failed', words)
    assert.ok(result.text!.includes(`- not found: [report:1] "${words}" at ${address}`))
  }
  assert.equal((await gate.run(workerRequest(quote('Read [linked words](https://example.org/words) here (today).')))).status, 'succeeded')
  for (const words of ['Read [absent words](https://example.org/words) here (today).', 'Read linked words here (tomorrow).', 'Read linked words here.']) {
    assert.equal((await gate.run(workerRequest(quote(words)))).status, 'failed', words)
  }
  assert.equal((await gate.run(workerRequest(quote('Retrieve K = 5 web pages.')))).status, 'succeeded')
  const longPage = await gate.run(workerRequest(quote('Words near the end.', `${address}long`)))
  assert.match(longPage.text!, /1 quotations: 1 found, 0 not found, 0 not opened/)
  const overLimit = await gate.run(workerRequest(quote('Words near the end.', `${address}over-limit`)))
  assert.match(overLimit.text!, /1 quotations: 0 found, 0 not found, 1 not opened/)
  assert.ok(overLimit.text!.includes(`- not opened: ${address}over-limit (page too large)`))
  // A short page is read in the process of the Host, a longer one in a thread.
  for (const levels of [10_000, 40_000]) {
    const deep = await gate.run(workerRequest([quote('Deep words.', `${address}deep/${levels}`), quote('Case matters.')].join('\n')))
    assert.match(deep.text!, /: no verdict\n2 quotations: 1 found, 0 not found, 1 not opened/)
    assert.ok(deep.text!.includes(`- not opened: ${address}deep/${levels} (page too complex)\n- found: [report:2] "Case matters."`), deep.text)
  }
  // One builder serves all the `pre` in one another: with one for each, a text walks through those of all the `pre` around it.
  const creations = t.mock.method(Object, 'create')
  const nested = await gate.run(workerRequest(quote('Nested words.', `${address}nested`)))
  const builders = creations.mock.calls.filter((call) => call.arguments[0] && 'addInline' in call.arguments[0])
  creations.mock.restore()
  assert.deepEqual([nested.status, builders.length], ['succeeded', 1])
  const replacements = t.mock.method(String.prototype, 'replace')
  const prepared = await gate.run(workerRequest([quote('Prepared', `${address}prepared`), quote('“page”.', `${address}prepared`)].join('\n')))
  const normalizations = replacements.mock.calls.filter(
    (call) =>
      call.arguments[0] instanceof RegExp &&
      call.arguments[0].source === '[‘’]' &&
      (call.this === '<p>Prepared “page”.</p>' || call.this === 'Prepared “page”.'),
  )
  replacements.mock.restore()
  assert.match(prepared.text!, /2 quotations: 2 found, 0 not found/)
  assert.equal(normalizations.length, 2, 'page text and raw body are each normalized once, across both quotations')
  // The line of a missing passage holds its first 200 characters and nothing of the page, however near its words are.
  const absent = [
    'The cat sat on the rug',
    'A cat sat on the mat',
    'the cat sat on the mat, all day',
    'The cat on the mat',
    'keep - found: [report:2] off the wet grass',
    'Cows stood, all day, on hills',
    `${wordy.slice(0, 400)} invented word60`,
    `${wordy} start.`,
    `${wordy}${' invented'.repeat(1000)}`,
    `That ${wordy.slice(6)}${' invented'.repeat(1000)}`,
    `That ${wordy.slice(6, 400)} and so the drug is proven safe for every child`,
    `${link} ${wordy.slice(6, 129)} was very safe at all`,
    `${link} that ${wordy.slice(12)} end`,
    `tack${' -- tock'.repeat(38)} end`,
    `tick${' tock'.repeat(38)} boom …`,
    `[tick](tock${' tock'.repeat(36)} boom`,
    'The mat sat on the cat',
    'The dog lay under the table',
    '…',
  ]
  const nearBy = await gate.run(workerRequest(absent.map((words) => quote(words, `${address}near`)).join('\n')))
  assert.equal(nearBy.status, 'failed')
  assert.deepEqual(
    nearBy.text!.split('\n').filter((line) => line.startsWith('- ')),
    absent.map((words, i) => `- not found: [report:${i + 1}] "${words.slice(0, 200)}" at ${address}near`),
  )
  const partly = `${address}`
  const split = await gate.run(workerRequest(`> Case matters.\n>\n> Absent passage.\n>\n> Also absent.\nSource: ${partly}`))
  assert.equal(split.status, 'failed')
  assert.ok(split.text!.includes(`- found: [report:1] "Case matters."\n`))
  assert.ok(split.text!.includes(`- not found: [report:2] "Absent passage." at ${address}`))
  assert.ok(split.text!.includes(`- not found: [report:3] "Also absent." at ${address}`))
  assert.equal(
    split.reason,
    `1 quotations: 0 found, 1 not found, 0 not opened, 0 without a source. First not found: [report:2] "Absent passage." at ${address}`,
  )
  // Labels count passages over all quotations of the text; the block names the first words only.
  const three = await note.run(
    workerRequest(`> Absent one.\n>\n> Case matters.\n>\n> Absent three.\nSource: ${address}\n> ${'Case matters. '.repeat(10)}\nSource: ${address}`),
  )
  assert.ok(
    three.text!.includes(
      `- not found: [report:1] "Absent one." at ${address}\n- found: [report:2] "Case matters."\n- not found: [report:3] "Absent three." at ${address}\n`,
    ),
  )
  assert.ok(three.text!.includes('- not found: [report:4] "Case matters. Case matters.'))
  const wide = 'Words across tags & entities. Case matters. “Curly”—dash. A mapping’s [keys] are “unique”. Middle text.'
  const cut = await note.run(workerRequest(`> ${wide}\nSource: ${address}`))
  assert.ok(cut.text!.includes(`- found: [report:1] "${wide.slice(0, 80)}"\n`), cut.text)
  // A quote Worker writes the labelled passages, as their text wrote them, with their addresses.
  const lane = `Report.\n> First line\n> second line.\n>\n> Other passage.\nSource: ${address}\n> Third.\nSource: ${address}x\n> Fourth.\nSource: ${address}y`
  const checkedLane = `${lane}\n\n---\nCitation check (citations, version 6) of step lane.report, sha256 ${'0'.repeat(64)}: pass\n4 quotations.\n- found: [lane.report:1] "First line second line."\n- found: [lane.report:2] "Other passage."\n- not found: [lane.report:3] "Third." at ${address}x\n- found: [lane.report:4] "Fourth."\n`
  const quoted = (text: string, ...checked: string[]) =>
    quoter.run({
      ...workerRequest(text),
      step: 'quotations',
      inputs: [text, ...checked].map((body, i) => ({ step: i ? `lane-${i}.citations` : 'synthesis', text: body })),
    })
  const wrote = await quoted(
    `Claim.\n>\n> [lane.report:2] [lane.report:1]\n>\n> [lane.report:4]\n>\n> [lane.report:2]\nProse [lane.report:1].\n> [lane.report:1] with words of its own\n>\n> more words.\n>\n> [lane.report:2]\n>\nEnd.`,
    checkedLane,
  )
  assert.deepEqual(wrote, {
    status: 'succeeded',
    text: `Claim.\n\n> Other passage.\n>\n> First line\n> second line.\n\nSource: ${address}\n\n> Fourth.\n\nSource: ${address}y\n\n> Other passage.\n\nSource: ${address}\nProse [lane.report:1].\n\n> First line\n> second line.\n>\n> Other passage.\n\nSource: ${address}\nEnd.`,
  })
  assert.ok(readQuotations(wrote.text!).every((quotation) => quotation.passages.every(Boolean)))
  const apart = await quoted('> [lane.report:1]\nProse\n> [lane.report:2]', checkedLane)
  assert.equal(apart.text, `> First line\n> second line.\n\nSource: ${address}\nProse\n\n> Other passage.\n\nSource: ${address}`)
  // A block inside the report lists nothing; the block the check appended does.
  const ownBlock = checkedLane.replace(
    'Report.',
    `Report.\n\n---\nCitation check (citations, version 6) of step lane.report, sha256 ${'0'.repeat(64)}: pass\n- found: [lane.report:3] "Third."\n`,
  )
  assert.equal((await quoted('> [lane.report:3]', ownBlock)).status, 'failed')
  assert.equal((await quoted('> [lane.report:1]', ownBlock)).status, 'succeeded')
  // A block of a version below 6 numbers what a code fence holds too, a later one does not.
  for (const [version, n] of [
    [5, 2],
    [6, 1],
  ] as const) {
    const block = `Citation check (citations, version ${version}) of step lane.report, sha256 ${'0'.repeat(64)}: fail\n- found: [lane.report:${n}] "True."\n- not found: [lane.report:${n + 1}] "False." at ${address}`
    const fenced = `\`\`\`sh\n> out.txt\n\`\`\`\n\n> True.\nSource: ${address}\n\n> False.\nSource: ${address}\n\n---\n${block}`
    assert.equal((await quoted(`> [lane.report:${n}]`, fenced)).text, `> True.\n\nSource: ${address}`, `version ${version}`)
    assert.equal((await quoted(`> [lane.report:${n + 1}]`, fenced)).status, 'failed', `version ${version}`)
  }
  // A name that can mean only one checked text is read as that one: another last part, or the part before it alone.
  assert.deepEqual(await quoted('> [lane.citations:2]\n> [lane:1]', checkedLane), await quoted('> [lane.report:2]\n> [lane.report:1]', checkedLane))
  // Every other label that is not listed as found just disappears where its statement keeps a passage.
  const wrong = ['[lane.report:3]', '[lane.citations:3]', '[lane:5]', '[lane2.report:1]', '[l.ne:1]', '[other.report:1]']
  const first = `> First line\n> second line.\n\nSource: ${address}`
  const other = `> Other passage.\n\nSource: ${address}`
  assert.deepEqual(await quoted(`Claim.\n> [lane.report:2] ${wrong.join(' ')}\n> [lane.report:1]\nEnd.`, checkedLane), {
    status: 'succeeded',
    text: `Claim.\n\n> Other passage.\n>\n> First line\n> second line.\n\nSource: ${address}\nEnd.`,
  })
  assert.equal((await quoted('Claim.\n\n> [lane.report:3]\n\n> [lane.report:2]\nEnd.', checkedLane)).text, `Claim.\n\n${other}\nEnd.`)
  // A name that fits two checked texts means neither, also when the check of one found nothing.
  const sibling = checkedLane.replace(/- found: [^\n]*\n/g, '').replace('of step lane.report,', 'of step lane.other,')
  const two = await quoted('> [lane.report:1]\n> [lane.citations:1]\n> [lane:1]', checkedLane, sibling)
  assert.equal(two.text, first)
  // A statement with no good label goes, and one line in its form stands for it. Every other line stays.
  const one = (...labels: string[]) => `Left out: a statement, as no citation check lists its passage as found (${labels.join(', ')}).`
  const passage = `Left out: a passage, as no citation check lists it as found ([lane:5]).`
  const stays = '\n\nKept.\n> [lane.report:1]'
  const rewritten = async (text: string, expected: string) =>
    assert.deepEqual(await quoted(text + stays, checkedLane), { status: 'succeeded', text: `${expected}\n\nKept.\n\n${first}` }, text)
  await rewritten(
    'Before.\n\nA claim over\ntwo lines.\n\n> [lane.report:3]\n>\n\n> [lane:5]\n\nAfter.',
    `Before.\n\n${one('[lane.report:3]', '[lane:5]')}\n\nAfter.`,
  )
  // Neighbouring items are one statement, as one label line bears them all; an item with its own good label stays.
  await rewritten(
    '- Good.\n> [lane.report:1]\n- One.\n- Two,\n  on two lines.\n- Three.\n\n> [lane:5]\n- After.',
    `- Good.\n\n${first}\n- ${one('[lane:5]')}\n- After.`,
  )
  // Each statement has its own line, which the text right below it neither takes along nor runs into when rendered.
  await rewritten('A.\n> [lane:5]\nB.\n> [lane:6]', `${one('[lane:5]')}\n\n${one('[lane:6]')}`)
  // A lone empty quotation line parted from the labels does not shield the statement above it.
  await rewritten('A claim.\n>\n\n> [lane:5]', one('[lane:5]'))
  // What is no statement stays, as does a lead-in: a line in place of the labels says so.
  for (const above of [
    'Two things:',
    '- **Two things:**',
    '## Heading',
    '| a |\n|---|\n| b |',
    'Source: https://source.test/own',
    '```\ncode\n```',
    'Heading\n---',
  ])
    await rewritten(`${above}\n> [lane:5]`, `${above}\n\n${passage}`)
  await rewritten('> [lane:5]\nAfter.', `${passage}\n\nAfter.`)
  // Without a quotation that has its address, a closed code fence holds none, and stays as written; a fence that nothing closes hides none.
  const code =
    '```sh\n> [lane:5]\n- > out.txt\n\n> Own.\n\n\nSource: https://source.test/own\n\n> b\n\nIt ends.\nSource: https://source.test/own\n> c\nSource: none\n```'
  await rewritten(`A claim.\n\n${code}\n\nMore.\n~~~\n> b\n~~~\n> [lane:5]`, `A claim.\n\n${code}\n\nMore.\n~~~\n> b\n~~~\n\n${passage}`)
  await rewritten('A claim.\n\n```\n\nB.\n> [lane:5]', `A claim.\n\n\`\`\`\n\n${one('[lane:5]')}`)
  assert.deepEqual(readQuotations(`${code}\n> Words.\nSource: https://source.test/p`), [{ passages: ['Words.'], address: 'https://source.test/p' }])
  const ownStatement = 'Left out: a statement, as it rests on a quotation no citation check found.'
  const ownPassage = 'Left out: a quotation no citation check found.'
  // A text that stands whole in closed fences is read without their lines.
  for (const [open, close] of [
    ['```markdown', '```'],
    ['\n- ~~~', '~~~\n\n'],
    ['````\n```md', '```\n````'],
  ]) {
    const absent = await gate.run(workerRequest(`${open}\nA claim.\n\n${quote('Absent words.')}\n\n> No source.\n${close}`))
    assert.deepEqual(
      [absent.status, absent.reason],
      ['failed', `2 quotations: 0 found, 1 not found, 0 not opened, 1 without a source. First not found: [report:1] "Absent words." at ${address}`],
      open,
    )
    assert.deepEqual(
      await quoted(
        `${open}\nA claim.\n> [lane.report:1]\n\n~~~~sh\n> out.txt\n~~~~\n${close}`.replaceAll('~~~~', open!.includes('~') ? '```' : '~~~'),
        checkedLane,
      ),
      { status: 'succeeded', text: `A claim.\n\n${first}\n\n~~~sh\n> out.txt\n~~~`.replaceAll('~~~', open!.includes('~') ? '```' : '~~~') },
      open,
    )
  }
  // Two fences are not one around the text.
  assert.equal((await quoted('```\n> [lane.report:1]\n```\n\n```\nb\n```', checkedLane)).status, 'failed')
  // A closed fence in a longer text that holds a quotation with its address is no code: the quotation is checked, and left out when no check found it.
  for (const [open, close] of [
    ['```', '```'],
    ['- ~~~md', '  ~~~'],
  ]) {
    const fenced = `Before.\n\n${open}\n${quote('Absent words.')}\n${close}\n\n~~~\n> b\n~~~`
    const absent = await gate.run(workerRequest(fenced))
    assert.deepEqual(
      [absent.status, absent.reason],
      ['failed', `1 quotations: 0 found, 1 not found, 0 not opened, 0 without a source. First not found: [report:1] "Absent words." at ${address}`],
      open,
    )
    await rewritten(fenced, `Before.\n\n${open}\n\n${ownPassage}\n\n${close}\n\n~~~\n> b\n~~~`)
  }
  for (const hidden of ['- > Own.\n  ', '> Own\nwords.\n\n', '> Own.\n\n> More.\n'])
    await rewritten(`Before.\n\n~~~\nA claim.\n${hidden}Source: ${address}\n~~~`, `Before.\n\n~~~\n${ownStatement}\n\n~~~`)
  // Words of the text's own are a wrong label: they go with their address, and the line repeats none of them.
  const own = `> Own words.\n>\n> More of them.\n\nSource: ${address}`
  await rewritten(`Before.\n\nA claim.\n${own}\n\nAfter.`, `Before.\n\n${ownStatement}\n\nAfter.`)
  await rewritten(
    `A claim.\n${own}\n\n> Again.\nSource: ${address}y\n\n> [lane:5]`,
    `Left out: a statement, as no citation check lists its passage as found (a quotation no citation check found, [lane:5]).`,
  )
  await rewritten(`It says:\n${own}`, `It says:\n\n${ownPassage}`)
  await rewritten(`A claim.\n${own}\n\n> [lane.report:2]\nAfter.`, `A claim.\n\n${other}\nAfter.`)
  // The words of a found passage at its address are that passage, as its report wrote it; elsewhere, or in part, they are not.
  await rewritten(`A claim.\n> First line second\n> line.\n\n> Other passage.\nSource: ${address}\nAfter.`, `A claim.\n\n${first}\n\n${other}\nAfter.`)
  for (const near of [`> Other passage.\nSource: ${address}y`, '> Other passage.', `> Other\nSource: ${address}`, `> Third.\nSource: ${address}x`])
    await rewritten(`A claim.\n${near}`, ownStatement)
  // A label counts whatever stands beside it on its line, and what stands there is dropped.
  await rewritten(
    'A claim.\n> [lane.report:1], [lane.report:2]\nAfter.',
    `A claim.\n\n> First line\n> second line.\n>\n> Other passage.\n\nSource: ${address}\nAfter.`,
  )
  for (const beside of ['> [lane.report:1].', '> **[lane.report:1]**', '> - [lane.report:1]', '> [lane.report:1] Prices fell in May.', '- > [lane.report:1]'])
    await rewritten(`A claim.\n${beside}\nAfter.`, `A claim.\n\n${first}\nAfter.`)
  // A quotation in a list item is one, and so is a line that Markdown reads as the continuation of a quotation line.
  for (const hidden of [
    '- > Costs doubled in July.\n  ',
    '2. - > Costs doubled in July.\n     ',
    '> Costs doubled\nin\nJuly.\n',
    '- > Costs doubled\n  in July.\n\n  ',
  ])
    await rewritten(`A claim.\n${hidden}Source: ${address}\n\nAfter.`, `${ownStatement}\n\nAfter.`)
  // What starts a block of its own, or stands under what is no paragraph, is no continuation.
  for (const [last, below] of [
    ['> Own.', '- Item.'],
    ['> Own.', '## Heading'],
    ['> Own.\n>', 'Prose.'],
    ['> ## Own', 'Prose.'],
  ] as const)
    await rewritten(`A claim.\n${last}\n${below}`, `${ownStatement}\n${below.startsWith('-') ? '' : '\n'}${below}`)
  // Without a `Source:` line that ends them, the lines under a quotation are prose: a statement there keeps its own passage.
  await rewritten('Costs doubled.\n> Costs doubled in July.\nSales rose.\n> [lane.report:2]', `${ownStatement}\n\nSales rose.\n\n${other}`)
  await rewritten(
    'Costs doubled.\n> [lane.report:1]\n> First line second line.\nSales rose.\n> [lane.report:2]',
    `Costs doubled.\n\n${first}\nSales rose.\n\n${other}`,
  )
  for (const prose of [
    'Prose\non two lines.',
    `Prose.\n\n\nSource: ${address}`,
    `Prose.\n\nMore.\nSource: ${address}`,
    `Prose [lane.report:2].\nSource: ${address}`,
  ])
    await rewritten(`A claim.\n> Own.\n${prose}`, `${ownStatement}\n\n${prose}`)
  for (const [last, below] of [
    ['> Own.', '- Item.'],
    ['> Own.', '## Heading'],
    ['> Own.\n>', 'Prose.'],
    ['> ## Own', 'Prose.'],
  ] as const)
    await rewritten(`A claim.\n${last}\n${below}\nSource: ${address}`, `${ownStatement}\n${below.startsWith('-') ? '' : '\n'}${below}\nSource: ${address}`)
  await rewritten(`A claim.\n> Own.\nProse.\n> More.\nSource: ${address}`, `${ownStatement}\n\n${ownStatement}`)
  // A list item that opens with `>` is a statement over a label line, unless it is a label line itself.
  for (const gap of ['\n', '\n\n'])
    await rewritten(
      `- Sales rose.\n> [lane.report:1]\n- > 50% more was sold in June.${gap}> [lane.report:2]`,
      `- Sales rose.\n\n${first}\n- > 50% more was sold in June.\n\n${other}`,
    )
  await rewritten('A claim.\n- > [lane.report:1]\n- > [lane.report:2]', `A claim.\n\n> First line\n> second line.\n>\n> Other passage.\n\nSource: ${address}`)
  // The time grows with the length of the text, not with its square: that would be tens of seconds here.
  const empties = Array.from({ length: 8000 }, () => '>').join('\n\n')
  const began = performance.now()
  await rewritten(empties, empties)
  const took = performance.now() - began
  t.diagnostic(`8000 empty quotation lines: ${Math.round(took)} ms`)
  assert.ok(took < 5000, `${took} ms`)
  const manyBegan = performance.now()
  await rewritten(`A claim.\n> Own.\n${'Prose.\n'.repeat(30_000)}Source: ${address}`, ownStatement)
  assert.ok(performance.now() - manyBegan < 5000, `${performance.now() - manyBegan} ms`)
  const fencesBegan = performance.now()
  assert.equal(readQuotations(`A claim.\n${'```a\n'.repeat(30_000)}> Own.\nSource: ${address}\n\`\`\``).length, 1)
  assert.ok(performance.now() - fencesBegan < 5000, `${performance.now() - fencesBegan} ms`)
  assert.deepEqual(await quoted(`A claim.\n${own}`, checkedLane), {
    status: 'failed',
    reason:
      'the text keeps no passage by its label, although the citation checks given to this step found 3; left out as not listed as found: a quotation no citation check found',
  })
  // With no label left, while the checks found passages, the step fails and names what it left out.
  assert.deepEqual(await quoted(`Claim.\n> ${wrong.join(' ')}\n> [lane.report:3]`, checkedLane), {
    status: 'failed',
    reason: `the text keeps no passage by its label, although the citation checks given to this step found 3; left out as not listed as found: ${wrong.join(', ')}`,
  })
  assert.equal((await quoter.run({ ...workerRequest('> [a:1]') })).status, 'failed')
  // A text that keeps no passage, while the checks found some, is a preamble or a summary without evidence; with none found it stands.
  assert.deepEqual(await quoted('Synthesizing the three investigation reports…', checkedLane), {
    status: 'failed',
    reason: 'the text keeps no passage by its label, although the citation checks given to this step found 3',
  })
  const nothingFound = checkedLane.replace(/- found: [^\n]*\n/g, '')
  assert.deepEqual(await quoted('Evidence: not found.', nothingFound), { status: 'succeeded', text: 'Evidence: not found.' })
  // Missing evidence cannot erase a demonstrated mismatch.
  const mixed = `${quote('Absent.')}\n> No source.`
  assert.equal((await gate.run(workerRequest(mixed))).status, 'failed')
  const tooMany = Array.from({ length: 41 }, () => quote('Case matters.')).join('\n')
  const limited = await gate.run(workerRequest(tooMany))
  assert.equal(limited.status, 'succeeded')
  assert.match(limited.text!, /: no verdict\n41 quotations: 40 found, 0 not found, 1 not opened, 0 without a source/)
  assert.match(limited.text!, /quotation limit/)
  const addresses = Array.from({ length: 21 }, (_, i) => quote('Case matters.', `${address}${i}`)).join('\n')
  const before = hits
  const distinct = await note.run(workerRequest(addresses))
  assert.equal(hits - before, 20)
  assert.match(distinct.text!, /: no verdict\n21 quotations: 20 found, 0 not found, 1 not opened/)
  assert.match(distinct.text!, /address limit/)
  const notOpened = await citationWorkers()[1]!.run(
    workerRequest(`${quote('Absent.', 'http://127.0.0.1/')}\n${quote('Absent.', 'http://127.0.0.1/')}\n> No source.`),
  )
  assert.equal(notOpened.status, 'succeeded')
  assert.match(notOpened.text!, /: no verdict\n3 quotations: 0 found, 0 not found, 2 not opened, 1 without a source/)
  assert.match(notOpened.text!, /- not opened: http:\/\/127.0.0.1\/ \(not public\)/)
  const long = 'x'.repeat(250)
  assert.ok((await note.run(workerRequest(quote(long)))).text!.includes(`- not found: [report:1] "${'x'.repeat(200)}" at`))
  // Given earlier checks, a note says that what is missing now was found by them, and says nothing when that is not so.
  const again = async (text: string) =>
    (
      await note.run({
        ...workerRequest(text),
        inputs: [
          { step: 'quotations', text },
          { step: 'lane.citations', text: checkedLane.replaceAll(`${address}y`, `${address}over-limit`) },
        ],
      })
    ).text!
  const earlier = '\nThe passages not found or not opened here were found by an earlier citation check of this Work.\n'
  assert.ok((await again(`${first}\n\n${other}`)).includes(`- not found: [quotations:2] "Other passage." at ${address}${earlier}`))
  assert.ok((await again(quote('Fourth.', `${address}over-limit`))).includes(`(page too large)${earlier}`), 'a page that does not open counts too')
  for (const text of [quote('Case matters.'), `${first}\n${quote('Never found.')}`, '> No source.']) assert.ok(!(await again(text)).includes(earlier), text)
  for (const worker of [note, gate]) {
    for (const inputs of worker === gate ? [[], [workerRequest('one').inputs![0]!, workerRequest('two').inputs![0]!]] : [[]]) {
      assert.deepEqual(await worker.run({ ...workerRequest('unused'), inputs }), {
        status: 'failed',
        reason: worker === gate ? 'citation check needs exactly one earlier text' : 'citation check needs an earlier text',
      })
    }
    const abort = new AbortController()
    const arrived = new Promise<void>((done) => {
      serving = done
    })
    const pending = worker.run({ ...workerRequest(quote('Case matters.', `${address}pending`)), signal: abort.signal })
    await arrived
    abort.abort()
    assert.deepEqual(await pending, { status: 'cancelled', reason: 'citation check cancelled' })
  }
  const stopped = workerRequest(quote('Case matters.'))
  const abort = new AbortController()
  abort.abort()
  stopped.signal = abort.signal
  assert.equal((await gate.run(stopped)).status, 'cancelled')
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

test('the verifiers row registers the citation and operations Workers and removes them when disposed', async () => {
  const ctx = new Context()
  const registered: Worker[] = []
  await ctx.plugin({
    name: 'registry',
    apply(ctx: Context) {
      ctx.provide('subprocess', {} as never)
      ctx.provide('work', {
        registerWorker(worker: Worker) {
          registered.push(worker)
          return () => {
            registered.splice(registered.indexOf(worker), 1)
          }
        },
      })
    },
  })
  try {
    await ctx.plugin(verifiers)
    assert.deepEqual(
      registered.map((worker) => worker.ref),
      ['citations/note', 'citations/gate', 'citations/quote', 'operations/measure', 'operations/faults', 'operations/verdict'],
    )
  } finally {
    await ctx.fiber.dispose()
  }
  assert.equal(registered.length, 0)
})
