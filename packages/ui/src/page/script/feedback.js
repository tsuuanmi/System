// What the operator answers on research: the buttons and fields, each only where the view has `feedback`, and the press that sends one.
// A press is named by what it does and to what: `approve`, `pause` or `direction` (feedback) with the key of a direction, `topic`
// (feedback) with that of a Topic, an answer with the Topic and the ID of a result, or `start`.
const takes = (project) => !!D.feedback?.projects.includes(project),
  // An ID of a Topic that the server takes.
  isPlain = (id) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)

const DEVELOPMENT = { approved: 'Approve', later: 'Later', dropped: 'Drop' },
  ANSWERS = { insight: { used: 'Use', dropped: 'Drop' }, development: DEVELOPMENT, operations: DEVELOPMENT },
  // The kinds that wait for the operator; an insight does not. Once such a result is done it asks whether it was used.
  WAITS = ['development', 'operations'],
  USE = { used: 'Used', unused: 'Not used' },
  asksUse = (r) => WAITS.includes(r.kind) && (r.state === 'done' || !!own(USE, r.state)),
  answersOf = (r) => (asksUse(r) ? USE : own(ANSWERS, r.kind)),
  // Whether it counts as not used by now, also where that came after the view was read.
  isUnused = (r) => r.state === 'unused' || !!r.unused || (r.state === 'done' && !!r.unusedFrom && clock() > new Date(r.unusedFrom)),
  // What became of it, in a word.
  stateSays = (r) => (r.state === 'unknown' ? 'State not known' : isUnused(r) ? USE.unused : cap1(r.state)),
  // Whether a result waits for the operator: it is proposed, or was built and asks whether it was used. Home, a goal and its Topic ask
  // here alone.
  asksNowUse = (r) => WAITS.includes(r.kind) && r.state === 'done' && !isUnused(r),
  waitsNow = (r) => asksNowUse(r) || (WAITS.includes(r.kind) && r.state === 'proposed'),
  // The number of the results of these Topics that wait, as a row says it.
  waitingOf = (L) => L.flatMap((t) => t.results).filter(waitsNow).length,
  waitSays = (c) => (c ? c + ' for you' : '')

const sendButton = (press, words, look) =>
    `<button${look ? ` class="${look}"` : ''} id="send-${e(press)}" data-send="${e(press)}">${words}</button>`,
  buttonRow = (html) => `<p class="row gap">${html}</p>`,
  // A field of what is typed: that stays until it was sent, over a read and from page to page. A browser leaves out the first line end.
  draftField = (id, k, more) => `<textarea id="${e(id)}" data-draft="${e(k)}"${more}>\n${e(S.draft[k])}</textarea>`

// What became of the last press on a thing, at that thing.
const toldAt = (thing) => {
  const x = own(S.told, thing)
  return x ? `<p class="${x.bad ? 'bad' : 'd'}" role="status">${e(x.text)}</p>` : ''
}

// Another button may come in the place of the one that was pressed, and the second half of a double press would fall on it. So for this long
// after it came the thing of that press, by its key, takes no other. The next thing does.
const SETTLES = 600,
  settle = (key) => {
    const one = {}
    settling.set(key, one)
    setTimeout(() => {
      if (settling.get(key) === one) settling.delete(key)
    }, SETTLES)
  },
  settling = new Map()

// That the program refused a press, by the words that stood on its button, with the text that was sent.
const REFUSED = 'or ask the Coordinator in your chat.',
  wordsOf = (x) => (x.words ? `“${x.words}”` : 'A press'),
  textOf = (x) => (x.text ? `<p class="note">${e(x.text)}</p>` : ''),
  refusals = () => D.feedback?.refused || [],
  refusedAt = (is) =>
    refusals()
      .filter(is)
      .map((x) => bad(`${wordsOf(x)} was not carried out. Press it again, ${REFUSED}`) + textOf(x))
      .join('')

// A press that was refused and has no other place, under its Project with what was written.
const keptOf = (x, says, text) => `<div class="kept"><p class="d">${whose(x.project)}</p>${bad(says)}${text}</div>`

// Those whose thing is not on the page, so that nothing else tells them.
const lostRefusals = () => {
  const { directions, results } = studied(),
    there = (x) =>
      x.direction
        ? directions.some((d) => d.project === x.project && d.direction === x.direction)
        : x.outcome
          ? results.some((r) => r.project === x.project && r.topic === x.topic && r.id === x.outcome)
          : forest().some(([p, L]) => p === x.project && L.some((t) => t.id === x.topic)),
    name = (x) =>
      `${x.direction ? 'the direction' : x.outcome ? 'a result of' : 'the topic'} “${titleOf(x.project, x.direction ?? x.topic)}”`
  return refusals()
    .filter((x) => mine(x) && x.kind !== 'direction' && !there(x))
    .map((x) =>
      keptOf(
        x,
        `${wordsOf(x)} for ${name(x)} was not carried out, and it is not on the page now. Ask the Coordinator in your chat.`,
        textOf(x),
      ),
    )
    .join('')
}

// The buttons of a direction, by its state.
const directionButtons = (d) =>
  refusedAt((x) => x.project === d.project && x.direction === d.direction && x.kind !== 'feedback') +
  toldAt(d.key) +
  (!takes(d.project) || d.state === 'unknown'
    ? ''
    : buttonRow(
        d.state === 'approved'
          ? sendButton('pause ' + d.key, 'Pause', 'quiet')
          : sendButton('approve ' + d.key, 'Approve', 'fill') + (d.state === 'proposed' ? sendButton('pause ' + d.key, 'Not now') : ''),
      ))

// The field of a direction or a Topic (`kind`), above what was said before.
const feedbackHtml = (kind, x, said) => {
  const k = `${kind} ${x.key}`,
    id = x.direction ?? x.id
  return (
    refusedAt((y) => y.project === x.project && y.kind === 'feedback' && y[kind] === id) +
    (takes(x.project) && (kind === 'direction' || isPlain(id))
      ? `<div class="field">${draftField('say-' + k, k, ' aria-label="Feedback" rows="2"')}</div>${buttonRow(sendButton(k, 'Send'))}${toldAt(k)}`
      : '') +
    [...said]
      .sort((a, b) => new Date(b.at) - new Date(a.at))
      .map((f) => factRow(asText(f.text), dayOf(f.at)))
      .join('')
  )
}
const topicFeedback = (t) =>
  feedbackHtml('topic', t, [
    ...(t.outline?.feedback || []),
    ...(D.feedback?.said || []).filter((x) => x.project === t.project && x.topic === t.id),
  ])

// Below a result: its answers while it is proposed, while it is done without a word on its use, or after a press on Change, else that one.
// Why a press did not go through, also one that the program refused, stands under them, so that no button moves.
const resultKey = (r) => `${r.project}/${r.topic}/${r.id}`,
  // That a press on a result is on its way stands where its state then comes, so that the results below do not move when the answer comes.
  isSent = (k) => own(S.told, k)?.text === SENDING
const resultButtons = (r) => {
  const k = resultKey(r),
    answers = answersOf(r),
    asks = r.state === 'proposed' || r.state === 'done'
  if (!r.id) return ''
  const no = refusedAt((x) => x.project === r.project && x.topic === r.topic && x.outcome === r.id)
  if (!takes(r.project) || !answers || r.state === 'unknown' || (r.state === 'done' && !asksUse(r))) return no
  return `${buttonRow(
    asks || S.change === k
      ? Object.entries(answers)
          .map(([said, word]) => sendButton(`${said} ${k}`, word, said === 'approved' ? 'fill' : ''))
          .join('')
      : `<button class="quiet" id="change-${e(k)}" data-change="${e(k)}">Change</button>`,
  )}${no}${isSent(k) ? '' : toldAt(k)}`
}

// A new direction: its button at the top of the list, and below that the row until the program made it, or the text of one that was refused.
const newButton = () =>
  D.feedback?.projects.length ? `<p class="new"><button id="begin" data-begin="1">New direction</button></p>${toldAt('start')}` : ''
const startingRows = () =>
  (D.feedback?.starting || [])
    .filter(mine)
    .map((x) => linkRow('starting-' + x.id, '', x.project, x.goal, ['', 'Starting']))
    .join('') +
  refusals()
    .filter((x) => x.kind === 'direction' && mine(x))
    .map((x) =>
      keptOf(x, `This direction was not started. Copy your text to start it again, ${REFUSED}`, `<p class="note">${e(x.goal)}</p>`),
    )
    .join('') +
  lostRefusals()

const intoNow = () => [S.into, D.feedback.projects.length === 1 && D.feedback.projects[0]].find((p) => p && takes(p))
const beginHtml = () =>
  `<h2>New direction</h2><div class="row choice" role="group" aria-label="Project">${D.feedback.projects
    .map((p) => `<button data-into="${e(p)}" aria-pressed="${p === intoNow()}">${whose(p)}</button>`)
    .join(
      '',
    )}</div><p class="field"><label for="goal">What do you want to find out?</label>${draftField('goal', 'start', ' rows="4"')}</p><p class="row gap"><button data-send="start">Start</button></p><p id="lsaid" class="d" role="status"></p>`
const into = (p) => {
  S.into = p
  for (const b of document.querySelectorAll('button[data-into]')) b.setAttribute('aria-pressed', b.dataset.into === p)
}

// It begins with the Project that is chosen on the page.
const begin = () => {
  S.into = chosen() || S.into
  show(beginHtml())
}

// What a press asks for and what stood there, as the page shows it; `thing` is where its outcome is told, and `draft` its field.
const pressOf = (press) => {
  if (press === 'start')
    return {
      thing: press,
      draft: press,
      body: {
        project: intoNow(),
        kind: 'direction',
        goal: S.draft.start ?? '',
        shown: { title: 'New direction', words: 'Start', state: '' },
      },
    }
  const [, verb, project, id] = /^(\w+) ([^/]*)\/(.*)$/.exec(press),
    key = `${project}/${id}`,
    // As much of a title as the server keeps.
    shown = (title, words, state) => ({ title: title.slice(0, 300), words, state }),
    feedback = { kind: 'feedback', text: S.draft[press] ?? '' }
  if (verb === 'topic') {
    const t = forest()
      .flatMap(([, L]) => L)
      .find((x) => x.key === key)
    return {
      thing: press,
      draft: press,
      body: { project, ...feedback, topic: id, shown: shown(t.title, 'Send', t.outline ? farOf(t.outline).slice(0, 300) : '') },
    }
  }
  const d = studied().directions.find((x) => x.project === project && x.direction === id)
  if (verb === 'direction')
    return { thing: press, draft: press, body: { project, ...feedback, direction: id, shown: shown(d.title, 'Send', d.state) } }
  if (verb === 'approve' || verb === 'pause') {
    const words = verb === 'approve' ? 'Approve' : d.state === 'proposed' ? 'Not now' : 'Pause'
    return { thing: key, body: { project, kind: verb, direction: id, shown: shown(d.title, words, d.state) } }
  }
  const r = studied().results.find((x) => x.id && resultKey(x) === key)
  return {
    thing: key,
    body: { project, kind: 'answer', outcome: r.id, topic: r.topic, said: verb, shown: shown(r.what, answersOf(r)[verb], r.state) },
  }
}

// The answers to presses that were on their way together can come in another order than the server gave them. Each holds what those before it
// did, so an older one than the last that was taken says nothing new. A server that was started again counts anew, with another token.
let taken = {}
const take = ({ learning, feedback, order }) => {
  if (taken.token === feedback.token && order < taken.order) return
  taken = { token: feedback.token, order }
  D = { ...D, tag: undefined, learning, feedback }
}

const send = async (press) => {
  if (held(press)) return $('dlg').open && tell(STILL)
  if (settling.has(keyOf(press))) return
  const { thing, draft, body } = pressOf(press),
    own0 = $('dlg').open,
    mine = turn,
    // In the dialog of the press while that is open, else at its thing.
    say = (text, bad) => {
      if (own0 && here(mine)) return tell(text, bad)
      S.told[thing] = { text, bad }
      draw()
    }
  if (!body.project) return say('Choose a Project, then press Start again.', true)
  const onHome = () => view0() === 'home' && openIs(rowOfPress(body, thing)),
    first = onHome()
  // From here on: a read can have the press before its answer comes.
  if (first) staysHome(first)
  const post = () => written('feedback', { token: D.feedback.token, ...body }),
    sent = ofDialog(press) ? once(post) : alone(keyOf(press), post)
  if (!own0) say(SENDING)
  const a = await sent
  if (a.why) {
    say(
      a.unknown ? `It is not known whether this was kept: ${a.why}. See whether it stands here before you press again.` : cap1(a.why),
      true,
    )
    // It may have been kept, or the thing be another now: then this brings the other button. Else the same one can be pressed at once.
    // On Home its row stays then too, with what was told here.
    const was = onHome()
    if (was) staysHome(was)
    await load()
    if (!draft && !$('send-' + press)) settle(keyOf(press))
    return
  }
  // What was typed since is not of this press.
  if (draft && S.draft[draft] === body[press === 'start' ? 'goal' : 'text']) delete S.draft[draft]
  delete S.told[thing]
  if (S.change === thing) S.change = undefined
  const was = onHome()
  take(a)
  const opened = was && answeredHome(was)
  // A view that was asked for before the press does not have it. While others are on their way none is read: the last of them does that.
  if (going.size) {
    asking++
    inflight = reading = false
  }
  if (own0 && here(mine)) $('dlg').close()
  const from = document.activeElement?.id
  draw()
  settle(keyOf(press))
  // The next thing of Home opened in the place of this one, its buttons where these were: nor does it take the second half of the press.
  if (opened) {
    if (opened.thing) settle(opened.thing)
    if (!wide()) scrollTo(0, openHome() ? 0 : S.top)
    focusOn($('view').querySelector(wide() ? '.pane h2' : 'h1'))
  }
  // The button that was pressed is gone: the focus goes to the one in its place, or to the heading.
  else if (!own0 && from && !$(from))
    ($('change-' + keyOf(from)) || $('mid') || $('view').querySelector('h1'))?.focus?.({ preventScroll: true })
  if (!going.size) load()
}

const change = (k) => {
  if (settling.has(k)) return
  S.change = k
  draw()
  settle(k)
  const r = studied().results.find((x) => x.id && resultKey(x) === k)
  $(`send-${Object.keys(answersOf(r))[0]} ${k}`)?.focus?.({ preventScroll: true })
}
