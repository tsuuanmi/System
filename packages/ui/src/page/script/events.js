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
  const to = a?.getAttribute('href') || ''
  followed = /\?task=/.test(to) ? key(a) : undefined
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
  if (k) tell('draft', { key: k, value: v.target.value })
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
    if (g) tell('fold', { key: g, flag: v.target.open })
    // The rows of a fold have their height once it is open.
    bars()
  },
  true,
)

let last = location.hash,
  // The link that was pressed last, such as the heading of a Topic under "What is new" or its name in "For you".
  came
// The address that each page was left at.
const left = {}

// The task in the address goes out of it, with the entry of the history that its link made.
const leave = () => {
  if (history.state?.task) return history.back()
  history.replaceState(null, '', `#${view0()}`)
  last = location.hash
}

// The page is drawn again while a dialog is open, so the browser may not find what opened it, or it is gone: then the heading has the focus.
// Closing the dialog of a task takes it out of the address.
addEventListener(
  'close',
  (v) => {
    if (opener && !$('dlg').open) {
      const s = document.querySelector(opener) || $('view').querySelector('h1')
      if (s?.tagName === 'H1') s.tabIndex = -1
      s?.focus?.()
      opener = undefined
    }
    if (v.target.id !== 'dlg' || $('dlg').open) return
    T = undefined
    if (named0() && !beside()) leave()
  },
  true,
)

addEventListener('hashchange', () => {
  const from = last,
    page = view0()
  // Only the task in the address changed: the page under the dialog stays as it is, and beside the list stands another.
  const over = (h) => /\?task=/.test(h)
  if (view0(from) !== page) {
    left[view0(from)] = from
    // A page of the wide layout that is come to by its own address shows again what was chosen there, as far as that is still in its list.
    if (left[page] && location.hash === '#' + page && wide() && F.at && tell('left', { key: page, value: left[page] }))
      history.replaceState(history.state, '', left[page])
  }
  last = location.hash
  if (view0(from) === page && (over(from) || over(last))) {
    if (over(last) && !over(from)) history.replaceState({ task: true }, '')
    return beside() ? draw() : sync()
  }
  opener = undefined
  if ($('dlg').open) $('dlg').close()
  // Another Topic, direction or product changes the pane alone: the focus stays in the list, or goes to what the pane shows. On a phone the way back
  // is to the row that was pressed.
  const pane = F.at && view0(from) === page && ['research', 'operations'].includes(page)
  if (pane && wide()) {
    if (!/^(topic-|direction-|other-|product-|new$|questions$)/.test(document.activeElement?.id)) want ??= 'mid'
    return draw()
  }
  if (pane) {
    const to = tell('leave', { key: from, value: came })
    if (to !== '=') want = to || undefined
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

const old = () => !F.at || clock() - new Date(F.at) >= 3e5

load(false, false, true)
setInterval(() => {
  if (document.visibilityState === 'visible') load()
}, 3e5)

addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') {
    away = +clock()
    return
  }
  const long = clock() - away > 15000
  away = undefined
  if (long || old()) load(false, false, true)
  else if (awaited && !timer && !inflight) load(false, true)
})
