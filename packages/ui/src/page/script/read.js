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
  }

// A read that the operator or the clock asks for, unlike the one that follows a press: what was answered on Home leaves the list with it.
let renews = false
const anew = (...how) => {
  renews = true
  return load(...how)
}

// Only the answer to the latest request is drawn. A window that is seen asks again soon while the server reads. Such an answer
// with nothing new draws nothing, as one that says only that what runs was read again. `how` is `open`, or `runs` for an ask that begins no whole read.
const load = async (refresh, again, how) => {
  clearTimeout(timer)
  timer = undefined
  askedAt = clock()
  missed = false
  const mine = ++asking
  inflight = true
  if (!again) reading = true
  if (refresh) fresh ??= { at: D?.at, asks: 0 }
  says()
  let next,
    lost = false
  // The answer leaves out the view named here.
  const query = [refresh ? 'refresh' : how, D?.tag && 'have=' + D.tag].filter(Boolean).join('&')
  try {
    const got = await within(LONG, async (signal) => {
      const a = await fetch('view.json' + (query && '?' + query), { cache: 'no-store', signal })
      if (!a.ok) throw Error('the dashboard answered ' + a.status)
      return a.json()
    })
    next = { ...(got.tag && got.tag === D?.tag && D), error: undefined, reading: undefined, ...got }
  } catch (x) {
    lost = true
    next = { ...D, reading: undefined, error: x instanceof TypeError ? 'the dashboard did not answer' : x.message }
  }
  if (mine !== asking) return
  const same = again && !renews && JSON.stringify({ ...next, runsAt: D?.runsAt }) === JSON.stringify({ ...D, runsAt: D?.runsAt })
  D = next
  // While a press is on its way its row stays.
  if (renews && !lost && !going.size) {
    renews = false
    S.answered.clear()
  }
  inflight = reading = false
  // Within 15 seconds of a read the server begins no other: a refresh is then asked for again.
  if (fresh) {
    if (D.reading) fresh.began = true
    else if (lost || fresh.began || D.at !== fresh.at || ++fresh.asks > 6) fresh = undefined
  }
  if (same) {
    // What is drawn says this view too, so the next press draws no reading.
    drawn = D
    says()
  } else {
    prune()
    draw()
  }
  awaited = !!(D.reading || fresh) || (lost && awaited)
  if (awaited)
    timer = setTimeout(
      () => {
        timer = undefined
        if (document.visibilityState === 'visible') load(!!fresh && !D.reading, true)
      },
      lost ? 15000 : 3000,
    )
}

// A Project that is gone is not chosen any more.
const prune = () => {
  if (D.at && !D.unknown.length && !projectNames().includes(S.project)) S.project = ''
}
