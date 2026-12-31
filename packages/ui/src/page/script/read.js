// A request ends after its time limit, also where its answer stops halfway. What it asked for may still have been done.
// The server takes up to a minute for a view, a text or Works, so a request has longer.
const LONG = 9e4,
  within = (ms, act) => {
    const c = new AbortController()
    let t
    return Promise.race([
      act(c.signal),
      new Promise((_, no) => {
        t = setTimeout(() => {
          no(new TypeError('no answer'))
          c.abort()
        }, ms)
      }),
    ]).finally(() => clearTimeout(t))
  },
  // The bytes of an answer, as the program takes them; `gone` is what a 404 means.
  got = (url, gone) =>
    within(LONG, async (signal) => {
      const a = await fetch(url, { cache: 'no-store', signal })
      if (!a.ok) throw Error(a.status === 404 && gone ? gone : 'the dashboard answered ' + a.status)
      return a.arrayBuffer()
    }),
  whyOf = (x) => (x instanceof TypeError ? 'the dashboard did not answer' : x.message)

// Only the answer to the latest request is drawn. A window that is seen asks again soon while the server reads. Such an answer
// with nothing new draws nothing.
const load = async (refresh, again, opened) => {
  clearTimeout(timer)
  timer = undefined
  const mine = ++asking
  inflight = true
  if (!again) reading = true
  if (refresh) fresh ??= { at: F.at, asks: 0 }
  says()
  let body, lost
  // The answer leaves out the view named here.
  const query = [refresh ? 'refresh' : opened && 'open', F.tag && 'have=' + F.tag].filter(Boolean).join('&'),
    program0 = ready().catch((x) => ({ why: whyOf(x) }))
  try {
    body = await got('view.json' + (query && '?' + query))
  } catch (x) {
    lost = whyOf(x)
  }
  const failed = await program0
  if (mine !== asking) return
  inflight = reading = false
  if (failed) {
    // The server was updated since this page was read, and has another program now.
    if (refresh && failed.why.endsWith(' 404')) return location.reload()
    fresh = undefined
    $('view').innerHTML = `<h1>System was not read</h1><p>The page could not be loaded: ${failed.why}. The round arrow asks again.</p>`
    says()
  } else {
    try {
      if (lost === undefined) F = ask('view', { flag: !!again }, body)
    } catch {
      lost = 'the page stopped at this view'
    }
    if (lost !== undefined) F = ask('lost', { value: lost, flag: !!again })
    // Within 15 seconds of a read the server begins no other: a refresh is then asked for again.
    if (fresh) {
      if (F.reading) fresh.began = true
      else if (lost !== undefined || fresh.began || (F.at || undefined) !== (fresh.at || undefined) || ++fresh.asks > 6) fresh = undefined
    }
    if (F.same) says()
    else draw()
  }
  awaited = !!(failed || F.reading || fresh) || (lost !== undefined && awaited)
  if (awaited)
    timer = setTimeout(
      () => {
        timer = undefined
        if (document.visibilityState === 'visible') load(!!fresh && !F.reading, true)
      },
      failed || lost !== undefined ? 15000 : 3000,
    )
}
