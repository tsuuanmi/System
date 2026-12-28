// The Changelog is asked for only by the page that shows it and by System, while they are seen, and is answered at once with what
// is known. `read` has GitHub read now; else the dashboard reads it when its last read is five minutes old, which it is at the next ask.
const readLog = async (read) => {
  clearTimeout(logTimer)
  const mine = ++logAsk,
    here = view0()
  if (document.visibilityState !== 'visible' || (here !== 'system' && here !== 'changelog')) return
  let next,
    lost = false
  try {
    next = await within(LIMIT, async (signal) => {
      const a = await fetch('changelog.json' + (read && here === 'changelog' ? '?read' : ''), { cache: 'no-store', signal })
      if (!a.ok && a.status !== 404) throw 0
      return a.ok ? a.json() : null
    })
  } catch {
    lost = true
    next = Log === null ? null : { ...Log, reading: undefined, failed: 'the dashboard did not answer' }
  }
  if (mine !== logAsk) return
  const moved = (next || Log || here === 'changelog') && JSON.stringify(next) !== JSON.stringify(Log)
  Log = next
  if (next) logTimer = setTimeout(() => readLog(), next.reading ? 3000 : lost ? 15000 : 301000)
  if (moved && D?.at) draw()
}

// A request ends after its time limit, also where its answer stops halfway. What it asked for may still have been done.
// The server takes up to a minute for a view, a text or Works, so these have longer.
const LIMIT = 3e4,
  LONG = 9e4,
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
  }

// Only the answer to the latest request is drawn. A window that is seen asks again: soon while the server reads or a press goes
// on, and within ten seconds where one of another browser may come. Such an answer with nothing new draws nothing, so that an
// open list of a filter stays open.
const load = async (refresh, again, opened) => {
  clearTimeout(timer)
  timer = undefined
  const mine = ++asking
  inflight = true
  if (!again) reading = true
  if (refresh) fresh ??= { at: R?.at, asks: 0 }
  says()
  let next,
    lost = false
  // The answer leaves out the view named here.
  const query = [refresh ? 'refresh' : opened && 'open', R?.tag && 'have=' + R.tag].filter(Boolean).join('&')
  try {
    const got = await within(LONG, async (signal) => {
      const a = await fetch('view.json' + (query && '?' + query), { cache: 'no-store', signal })
      if (!a.ok) throw Error('the dashboard answered ' + a.status)
      return a.json()
    })
    next = { ...(got.tag && got.tag === R?.tag && R), error: undefined, reading: undefined, approve: undefined, ...got }
  } catch (x) {
    lost = true
    next = { ...R, reading: undefined, error: x instanceof TypeError ? 'the dashboard did not answer' : x.message }
  }
  if (mine !== asking) return
  let moved = false
  if (!lost)
    for (const [n, x] of sent)
      if (x.taken || newest(n, next) > x.known) {
        sent.delete(n)
        moved = true
      }
  const same = again && !moved && JSON.stringify(next) === JSON.stringify(R)
  R = next
  D = veil(R)
  inflight = reading = false
  // Within 15 seconds of a read the server begins no other: a refresh is then asked for again.
  if (fresh) {
    if (R.reading) fresh.began = true
    else if (lost || fresh.began || R.at !== fresh.at || ++fresh.asks > 6) fresh = undefined
  }
  if (same) says()
  else {
    prune()
    taken()
    draw()
  }
  const soon = R.reading || fresh || goes()
  awaited = !!soon || watches() || (lost && awaited)
  if (awaited)
    timer = setTimeout(
      () => {
        timer = undefined
        if (document.visibilityState === 'visible') load(!!fresh && !R.reading, true)
      },
      lost && !goes() ? 15000 : soon ? 3000 : 8000,
    )
  if (twice && !R.reading && !fresh) {
    twice = false
    setTimeout(() => load(true), 6000)
  }
}

// A filter whose value no task has any more is dropped, so that it does not hold again when the value comes back.
const prune = () => {
  if (!D.at) return
  if (D.results.length) S.by = by()
  if (D.listsUnknown) return
  const T = D.tasks
  if (!T.some((t) => t.column === S.status)) S.status = ''
  if (!(S.worker === '-' ? T.some(alone) : T.some((t) => t.workers.includes(S.worker)))) S.worker = ''
  if (!T.some((t) => t.when === S.when)) S.when = ''
  if (!D.projects.includes(S.project)) S.project = ''
}
