// Opened from the home screen there are no bars of Safari, so a link out of the page opens outside it.
const outside = (a) => {
  if (a && /^https?:\/\//i.test(a.getAttribute('href')) && matchMedia('(display-mode: standalone)').matches) {
    a.target = '_blank'
    a.rel = 'noopener'
  }
}

// A link to a part of the page System, from that page or another one, opens it.
const jump = (v, to) => {
  v.preventDefault()
  want = to.dataset.to
  openPart(want)
  if (view0() === 'system') draw()
  else location.hash = 'system'
}

addEventListener('click', (v) => {
  // A press elsewhere closes the source of a mark. The focus goes back to the mark, unless the press gave it to something.
  if (popped && !v.target.closest('#pop') && !v.target.closest('[data-foot]'))
    popOff(!v.target.closest('a,button,summary,input,select,textarea'))
  const to = v.target.closest('[data-to]')
  if (to) return jump(v, to)
  const a = v.target.closest('a')
  outside(a)
  if (a?.id?.startsWith('insight-')) came = a.id
  followed = a?.getAttribute('href')?.includes('?task=') ? key(a) : undefined
  const t = v.target.closest('button')
  if (!t) return
  if (!waits0(t) && $('swhy')) $('swhy').textContent = ''
  for (const k in t.dataset)
    if (act[k]) {
      pressed = t
      act[k](t.dataset[k])
      pressed = undefined
      dims()
      return
    }
})

// The ring of focus is for the keyboard: a press of a mouse or finger takes it away, the next key brings it back.
addEventListener('pointerdown', () => document.documentElement.classList.add('ptr'))

// The source of a mark comes to a resting pointer, and what scrolls moves it and the mark in the contents.
addEventListener('pointerover', rests)
for (const k of ['scroll', 'resize'])
  addEventListener(
    k,
    () => {
      spot()
      popAt()
    },
    true,
  )

addEventListener('keydown', (v) => {
  document.documentElement.classList.remove('ptr')
  if (v.key === 'Escape' && popped) {
    v.preventDefault?.()
    return popOff(true)
  }
  if (v.key === 'Enter' && v.target.id === 'label' && !v.isComposing) return save(v.target.dataset.ref)
  if (v.key === 'Enter' && v.target.id === 'num' && !v.isComposing) {
    v.preventDefault?.()
    return act.bynum()
  }
})

addEventListener(
  'toggle',
  (v) => {
    const g = v.target.dataset?.note
    if (g) S.open[g] = v.target.open
  },
  true,
)

settle()
let last = location.hash,
  // The insight that was pressed under "What is new".
  came

// The page is drawn again while a dialog is open, so the browser may not find what opened it, or it is gone: then the heading has the focus.
// Closing the dialog of a task goes back where its link was followed, and else takes the task out of the address.
addEventListener(
  'close',
  (v) => {
    if (opener && !$('dlg').open) {
      const s = document.querySelector(opener) || $('view').querySelector('h1')
      if (s?.tagName === 'H1') s.tabIndex = -1
      s?.focus?.()
      opener = undefined
    }
    if (v.target.id === 'dlg' && !$('dlg').open && T?.work) T = undefined
    if (v.target.id !== 'dlg' || $('dlg').open || !named0()) return
    T = undefined
    if (history.state?.task) history.back()
    else {
      history.replaceState(null, '', `#${view0()}`)
      last = location.hash
    }
  },
  true,
)

addEventListener('hashchange', () => {
  settle()
  const from = last
  last = location.hash
  // Only the task in the address changed: the page under the dialog stays as it is.
  const at = (h) => h.slice(1).split('?')[0] || 'home'
  if (at(from) === at(last) && (from + last).includes('?task=')) {
    if (named0() && !from.includes('?task=')) history.replaceState({ task: true }, '')
    return sync()
  }
  opener = undefined
  if ($('dlg').open) $('dlg').close()
  popOff()
  // Another Topic changes the pane alone: the focus stays in the list, or goes to what the pane shows. On a phone the way back
  // is to the row that was pressed.
  const topics = D?.at && at(from) === 'research' && at(last) === 'research'
  if (topics && wide()) {
    if (!/^(topic-|new$)/.test(document.activeElement?.id)) want ??= 'mid'
    return draw()
  }
  if (topics) {
    const T = tree(),
      left = topicOf(T, from)
    if (!topicOf(T)) {
      if (last === NEW) want = left && came
      else if (from === NEW) want = 'new'
      else if (left) {
        reach(T, left)
        want = 'topic-' + left.key
      }
    }
  }
  const part = want
  draw()
  readLog(true)
  if (part) return
  scrollTo(0, 0)
  const h = $('view').querySelector('h1')
  if (h) {
    h.tabIndex = -1
    h.focus({ preventScroll: true })
  }
})

addEventListener('compositionstart', (v) => {
  composing = v.target
})

addEventListener('compositionend', () => {
  composing = undefined
  if (held) draw()
})

// What is typed to find a task writes only what is found, never the field.
const seek = (v) => {
  S.find = v
  const { count, unset, found } = tasks(chosen())
  $('count').textContent = count
  $('unset').innerHTML = unset
  $('found').innerHTML = found
}

addEventListener('input', (v) => {
  if (v.target.id === 'find') seek(v.target.value)
  if (v.target.id === 'label') v.target.dataset.typed = ++edits
  if (v.target.id === 'num') {
    S.num = v.target.value
    S.numWhy = $('numwhy').textContent = ''
  }
  form(v)
})

// What was checked is what Save writes: any edit of the form takes the button away.
const form = (v) => {
  const i = v.target.id
  if (shownForm && /^(q(title|goal|decides|evidence|context|constraints|in|name)|cad|time|expr)$/.test(i))
    draft = { ...draft, [i]: v.target.value }
  if (i === 'qin') return void ($('qnew').hidden = !!v.target.value)
  if (!['cad', 'time', 'expr', 'reports'].includes(i)) return
  edits++
  const next = $('next')
  if (next) next.innerHTML = ''
  if (i === 'cad') {
    $('ftime').hidden = v.target.value !== 'daily'
    $('fexpr').hidden = v.target.value !== 'custom'
  }
}

addEventListener('change', (v) => {
  const i = v.target.id
  if (i === 'qproject') {
    choose(v.target.value)
    openForm(v.target.value, shownForm)
    return $('qproject').focus()
  }
  form(v)
  if (['when', 'status', 'worker', 'sort'].includes(i)) {
    S[i] = v.target.value
    draw()
  }
})

draw()
load(false, false, true)
readLog(true)
setInterval(() => {
  if (document.visibilityState === 'visible') load()
}, 3e5)

addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') {
    away = +clock()
    return
  }
  readLog()
  const long = clock() - away > 15000
  away = undefined
  if (long || old()) load(false, false, true)
  else if (awaited && !timer && !inflight) load(false, true)
})
