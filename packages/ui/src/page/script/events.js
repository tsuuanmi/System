// Opened from the home screen there are no bars of Safari, so a link out of the page opens outside it.
const outside = (a) => {
  if (a && /^https?:\/\//i.test(a.getAttribute('href')) && matchMedia('(display-mode: standalone)').matches) {
    a.target = '_blank'
    a.rel = 'noopener'
  }
}

addEventListener('click', (v) => {
  // A press elsewhere closes the source of a mark. The focus goes back to the mark, unless the press gave it to something.
  if (popped && !v.target.closest('#pop') && !v.target.closest('[data-foot]'))
    popOff(!v.target.closest('a,button,summary,input,select,textarea'))
  const a = v.target.closest('a')
  outside(a)
  if (a?.id?.startsWith('insight-')) came = a.id
  const to = a?.getAttribute('href') || ''
  if (to.includes('?part=')) S.row = a.id
  followed = /\?(task|part)=/.test(to) ? key(a) : undefined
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

// The ring of focus is for the keyboard: a press of a mouse or finger takes it away, and the next key that moves the
// focus or presses brings it back. A column, which has the focus after a press in it too, shows it only after Tab.
addEventListener('pointerdown', () => {
  document.documentElement.classList.add('ptr')
  document.documentElement.classList.remove('tab')
})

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
  // With another key held it is the browser's or the system's, and in a field Enter and space write.
  if (!v.altKey && !v.ctrlKey && !v.metaKey) {
    const tab = v.key === 'Tab'
    if (tab || (['Enter', ' '].includes(v.key) && !/^(INPUT|TEXTAREA)$/.test(v.target.tagName)))
      document.documentElement.classList.remove('ptr')
    if (tab) document.documentElement.classList.add('tab')
  }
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

// The task or the part of System in the address goes out of it: with the entry of the history that its link made, or `here` in its place.
const leave = (here) => {
  if (!here && history.state?.task) return history.back()
  history.replaceState(null, '', `#${view0()}`)
  last = location.hash
}

// The page is drawn again while a dialog is open, so the browser may not find what opened it, or it is gone: then the heading has the focus.
// Closing the dialog of a task, or on a phone that of a part of System, takes it out of the address. What was opened over a part leads back to it.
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
    const part = shownPiece
    shownPiece = T = undefined
    if (named0() && !beside()) leave()
    else if (partNamed() && !wide()) part ? leave() : syncPart()
  },
  true,
)

// A page of the wide layout that is come to by its own address shows again what was chosen there, as far as that is still in its list.
const again0 = (page) => {
  const to = S.left[page]
  if (!to || location.hash !== '#' + page || !wide() || !D?.at) return
  const [project, id] = named0(to) || []
  if (
    page === 'tasks'
      ? !tabled() && D.tasks.some((t) => mine(t) && t.project === project && t.id === id)
      : productAt(to) || topicOf(tree(), to)
  )
    history.replaceState(history.state, '', to)
}

addEventListener('hashchange', () => {
  settle()
  const from = last
  // Only the task in the address changed: the page under the dialog stays as it is, and beside the list stands another. A part of
  // System stands on the page of a wide window.
  const at = (h) => h.slice(1).split('?')[0] || 'home'
  const over = (h) => /\?(task|part)=/.test(h)
  if (at(from) !== at(location.hash)) {
    S.left[at(from)] = from
    again0(at(location.hash))
  }
  last = location.hash
  if (at(from) === at(last) && (over(from) || over(last))) {
    // A task that was opened from a part of System goes back to it.
    if (over(last) && (!over(from) || (named0() && !named0(from)))) history.replaceState({ task: true }, '')
    if (!(from + last).includes('?part=') && !beside()) return sync()
    // A dialog of neither address goes, as one whose text led to a part.
    if ($('dlg').open && !named0() && !(shownPiece && partNamed())) $('dlg').close()
    draw()
    return readLog(true)
  }
  opener = undefined
  if ($('dlg').open) $('dlg').close()
  popOff()
  // Another Topic or product changes the pane alone: the focus stays in the list, or goes to what the pane shows. On a phone the way back
  // is to the row that was pressed.
  const pane = D?.at && at(from) === at(last) && ['research', 'operations'].includes(at(last))
  if (pane && wide()) {
    if (!/^(topic-|product-|new$)/.test(document.activeElement?.id)) want ??= 'mid'
    return draw()
  }
  if (pane && at(last) === 'operations') {
    const left = productAt(from)
    if (left && !productAt()) want = 'product-' + left.key
  } else if (pane) {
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
  if (part || $('dlg').open) return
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
  if (['when', 'status', 'worker'].includes(i)) {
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
