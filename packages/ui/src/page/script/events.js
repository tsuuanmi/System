// Opened from the home screen there are no bars of Safari, so a link out of the page opens outside it.
const outside = (a) => {
  if (a && /^https?:\/\//i.test(a.getAttribute('href')) && matchMedia('(display-mode: standalone)').matches) {
    a.target = '_blank'
    a.rel = 'noopener'
  }
}

addEventListener('click', (v) => {
  const a = v.target.closest('a')
  outside(a)
  if (a?.id) came = a.id
  // Safari does not focus a link that is pressed: a row of a list has the focus after its press in every browser.
  if (a && wide() && onList(a)) a.focus?.({ preventScroll: true })
  // What the link leads to on the other page; with a key held that opens elsewhere.
  if (a?.dataset?.want && !(v.ctrlKey || v.metaKey || v.shiftKey)) want = a.dataset.want
  const t = v.target.closest('button')
  if (!t) return
  for (const k in t.dataset)
    if (act[k]) {
      pressed = t
      act[k](t.dataset[k])
      pressed = undefined
      dims()
      return
    }
})

addEventListener('input', (v) => {
  const k = v.target.dataset?.draft
  if (k) S.draft[k] = v.target.value
})

// The ring of focus is for the keyboard: a press of a mouse or finger takes it away, and the next key that moves the
// focus or presses brings it back. A column, which has the focus after a press in it too, shows it only after Tab.
addEventListener('pointerdown', () => {
  document.documentElement.classList.add('ptr')
  document.documentElement.classList.remove('tab')
})

// What scrolls moves the mark in the contents, and the end of the line of Projects.
for (const k of ['scroll', 'resize'])
  addEventListener(
    k,
    () => {
      spot()
      fade()
    },
    true,
  )

addEventListener('keydown', (v) => {
  // With another key held it is the browser's or the system's, and in a field Enter and space write.
  if (!v.altKey && !v.ctrlKey && !v.metaKey) {
    const tab = v.key === 'Tab'
    if (tab || (['Enter', ' '].includes(v.key) && v.target.tagName !== 'TEXTAREA')) document.documentElement.classList.remove('ptr')
    if (tab) document.documentElement.classList.add('tab')
  }
})

addEventListener(
  'toggle',
  (v) => {
    const g = v.target.dataset?.note
    if (g) S.open[g] = v.target.open
    // The rows of a fold have their height once it is open.
    bars()
  },
  true,
)

renewed()
let last = location.hash,
  // The link that was pressed last, such as the heading of a Topic in the calendar or the row of a question that is asked now.
  came

// The page is drawn again while a dialog is open, so the browser may not find what opened it, or it is gone: then the heading has the focus.
addEventListener(
  'close',
  () => {
    if (!opener || $('dlg').open) return
    const s = document.querySelector(opener) || $('view').querySelector('h1')
    if (s?.tagName === 'H1') s.tabIndex = -1
    s?.focus?.()
    opener = undefined
  },
  true,
)

// A page of the wide layout that is come to by its own address shows again what was chosen there, as far as that is still in its list.
const again0 = (page) => {
  const to = S.left[page]
  if (!to || location.hash !== '#' + page || !wide() || !D?.at) return
  if (operationAt(to) || rowIn(openIn(places(), to))) history.replaceState(history.state, '', to)
}

// Whether this, or else what has the focus, is a row of the list that stands beside what was chosen.
const onList = (x = document.activeElement) =>
  /^(direction-|task-|tasks-|topics-|now-|off-|well-|schedule$)/.test(x?.id) && !x.closest?.('.pane')

addEventListener('hashchange', () => {
  renewed()
  const from = last,
    at = (h) => h.slice(1).split('?')[0] || 'home'
  S.kept = undefined
  if (at(from) !== at(location.hash)) {
    S.left[at(from)] = from
    again0(at(location.hash))
  }
  last = location.hash
  opener = undefined
  if ($('dlg').open) $('dlg').close()
  // What is opened takes the focus to its title, but not from the list beside it; the way back is to the row that was pressed.
  const same = D?.at && at(from) === at(last)
  // On a phone the way back to the list of Home is to the place where it was left, with the focus on the row that was pressed.
  if (same && at(last) === 'home') {
    const left = openedHome(from)
    if (wide()) return draw()
    if (!left) S.top = document.scrollingElement?.scrollTop ?? 0
    draw()
    const list = !openHome()
    scrollTo(0, list ? S.top : 0)
    return focusOn((list && left && $(left)) || $('view').querySelector('h1'))
  }
  if (D?.at && last === ASKS && at(from) === 'goals') want = came
  else if (same && at(last) === 'operations') {
    const product = productAt(from)
    if (!operationAt()) want = operationAt(from)?.id
    else if (last === LIMITS && product && !onList()) want = 'product-' + product.key
  } else if (same && at(last) === 'goals') {
    const all = places(),
      now = openIn(all),
      left0 = openIn(all, from),
      row = rowIn(left0, all),
      was = inTask(from),
      is = inTask()
    // The way back within a task is to the row that led to what was left.
    if (now.task && String(now.task) === String(left0.task) && is.part !== 'report')
      want =
        was.part && !is.part && (!is.at || was.at === is.at)
          ? was.part === 'report' && came === 'to-earlier'
            ? came
            : 'to-' + was.part
          : was.at && is.part
            ? 'work-' + was.at
            : want
    // The way back to the page, or to the goal or the list that holds it, is to the row of what was left.
    if (!now.t && !now.task && (!wide() || !onList())) {
      if (!now.x && !now.list && !now.rest) want = row ?? want
      else if (row === rowIn(now, all)) want = rowWithin(left0) ?? want
    }
  }
  if (same && wide()) {
    if (!onList()) want ??= 'mid'
    return draw()
  }
  const part = want
  draw()
  if (part || $('dlg').open) return
  scrollTo(0, 0)
  const h = $('view').querySelector('h1')
  if (h) {
    h.tabIndex = -1
    h.focus({ preventScroll: true })
  }
})

const old = () => !D?.at || clock() - new Date(D.at) >= 3e5

draw()
load(false, false, 'open')
setInterval(() => {
  if (document.visibilityState === 'visible') anew()
}, 3e5)
// What runs is asked for each minute between these, where no other answer is on its way. A turn that nobody sees can come a little early after a late one.
setInterval(() => {
  if (document.visibilityState !== 'visible') missed = clock() - askedAt >= 45e3
  else if (!inflight && !timer) load(false, true, 'runs')
}, 6e4)

addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') {
    away = +clock()
    return
  }
  const long = clock() - away > 15000
  away = undefined
  if (long || old()) anew(false, false, 'open')
  else if (awaited && !timer && !inflight) load(false, true)
  else if (missed && !inflight) load(false, true, 'runs')
})
