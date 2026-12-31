// The program: it is loaded once, and it holds one page. A request is a line of JSON, with the text of an answer of the server beside it.
const WRITE = new TextEncoder(),
  READ = new TextDecoder()

// The hours between UTC and this browser, two years back and on: each as the time from which it holds and its minutes.
const zones = () => {
  const YEAR = 366 * 864e5,
    now = Math.floor(+clock() / 6e4) * 6e4,
    ahead = (t) => -new Date(t).getTimezoneOffset(),
    all = [{ from: 0, ahead: ahead(now - 2 * YEAR) }]
  for (let t = now - 2 * YEAR; t < now + 2 * YEAR; t += 7 * 864e5) {
    if (ahead(t + 7 * 864e5) === ahead(t)) continue
    let from = t,
      to = t + 7 * 864e5
    while (to - from > 6e4) {
      const half = Math.floor((from + to) / 12e4) * 6e4
      if (ahead(half) === ahead(t)) from = half
      else to = half
    }
    all.push({ from: to, ahead: ahead(to) })
  }
  return all
}

let program, held, page0, zoned
const start = () => {
  held = new WebAssembly.Instance(program).exports
  zoned = undefined
  held.__wasm_call_ctors?.()
  page0 = held.ui_new()
  F = {}
  T = P = paper = undefined
}
// Gives it bytes, and takes the answer as text. A program that stopped is started anew, and it knows nothing until the next view.
const tell = (wish, more, body = '') => {
  const put = (t) => {
    const bytes = typeof t === 'string' ? WRITE.encode(t) : new Uint8Array(t),
      at = held.blood_alloc(bytes.length || 1, 16)
    new Uint8Array(held.memory.buffer, at, bytes.length).set(bytes)
    return [at, bytes.length]
  }
  // A computer can come to another zone while the page is open: winter and summer there tell it.
  const zone = `${+new Date(2000, 0)} ${+new Date(2000, 6)}`,
    fresh0 = zone !== zoned && { zones: zones() }
  zoned = zone
  try {
    const asks = put(JSON.stringify({ wish, now: +clock(), hash: location.hash, wide: wide(), broad: BROAD.matches, ...fresh0, ...more })),
      with0 = put(body),
      n = held.ui_ask(page0, ...asks, ...with0)
    held.blood_free(...asks)
    held.blood_free(...with0)
    if (!n) return ''
    const at = held.blood_alloc(n, 16)
    held.ui_read(page0, at, n)
    const text = READ.decode(new Uint8Array(held.memory.buffer, at, n))
    held.blood_free(at, n)
    return text
  } catch (x) {
    start()
    throw x
  }
}
const ask = (...a) => JSON.parse(tell(...a))

// One load for every request that waits for it; after one that failed the next tries again.
let loading
const ready = () =>
  (loading ??= within(6e4, async (signal) => {
    const a = await fetch(PROGRAM, { integrity: PROGRAM_HASH, signal })
    if (!a.ok) throw Error('the dashboard answered ' + a.status)
    program = await WebAssembly.compile(await a.arrayBuffer())
    start()
    draw()
  }).catch((x) => {
    loading = undefined
    throw x
  }))
