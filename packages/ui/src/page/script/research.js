// What the answers taught, of every Topic, the newest first; and that of the Projects that are shown.
const taught = () =>
  (D.learning?.topics || [])
    .flatMap((t) => {
      const of = { key: `${t.project}/${t.topic}`, project: t.project, id: t.topic, title: t.title }
      return t.insights.map((x, i) => ({ ...x, t: of, key: `${of.key}/${i}` }))
    })
    .sort((a, b) => b.since.localeCompare(a.since))
const insights = () => taught().filter((x) => mine(x.t))

// What a Topic without a title is called: its ID in words, without the name of the Project in front. Answers of no Topic stand together.
const titleOf = (project, id) => {
  const front = project.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-'
  return id ? cap1((id.startsWith(front) ? id.slice(front.length) : id).replaceAll('-', ' ')) : 'Other answers'
}

// The Questions of a Schedule by their Topics, also those that are not asked. One whose Questions are not known, or that has
// none, is of the Topic of its own name.
const topicsOf = (s) => {
  const all = [...(s.turn?.questions || []), ...(s.turn?.refused || [])].map((q) => q.topic ?? s.name)
  return [...new Set(all.length ? all : [s.name])]
}

// The Topic of an answer: the one whose file names its Work, of its own Project where it has one, else that of the Question that
// is still asked, else what the Host says, unless that is a Schedule of its Project, or of any where it has none, whose Questions
// have Topics of their own. The Host cuts the title of an answer at 200 characters: Questions of several Topics that are the same
// up to there place none.
const placer = (schedules) => {
  const titled = (project, title) => JSON.stringify([project, title.slice(0, 200)]),
    named = new Map(
      (D.learning?.topics || []).flatMap((t) =>
        (t.answers || []).flatMap((id) => [id, `${t.project}/${id}`].map((k) => [k, [t.project, t.topic]])),
      ),
    ),
    split = schedules.filter((s) => topicsOf(s).some((t) => t !== s.name)),
    asked = new Map()
  for (const s of schedules)
    for (const q of s.turn?.questions || []) {
      if (!q.title) continue
      const k = titled(s.project, q.title),
        topic = q.topic ?? s.name
      asked.set(k, (asked.get(k) ?? topic) === topic ? topic : '')
    }
  return (r) => {
    const project = r.project || ''
    return (
      named.get(project ? `${project}/${r.id}` : r.id) || [
        project,
        (r.project && r.title && asked.get(titled(project, r.title))) ||
          (split.some((s) => s.name === r.topic && (!project || s.project === project)) ? '' : r.topic || ''),
      ]
    )
  }
}

const comes = (s, q) => !s.unread && q.at && new Date(q.at) >= clock()

// The Projects by name, each with its Topics and what belongs to them, by the time in their rows (`at`), the newest first: that of
// the report, or without one of the newest answer. What has no Topic is the last of its Project, and what has no Project the last of all. A Topic is there too where only a direction, an outline
// or a result names it.
const forest = () => {
  const all = new Map(),
    projects = new Map(),
    of = (p) => projects.get(p) || projects.set(p, []).get(p),
    at = (project, id) => {
      const key = `${project}/${id}`
      if (!all.has(key)) {
        all.set(key, { key, project, id, title: titleOf(project, id), note: '', insights: [], schedules: [], answers: [], results: [] })
        of(project).push(all.get(key))
      }
      return all.get(key)
    },
    schedules = plans().map((s) => ({ ...s, project: s.project || '' })),
    placed = placer(schedules)
  for (const t of D.learning?.topics || []) {
    const { title, note, answers: named, updated, looked, next: nextLook } = t
    Object.assign(at(t.project, t.topic), { title, note, named, updated, looked, nextLook })
  }
  for (const x of taught()) at(x.t.project, x.t.id).insights.push(x)
  for (const s of schedules) for (const id of topicsOf(s)) at(s.project, id).schedules.push(s)
  for (const r of D.results) at(...placed(r)).answers.push(r)
  const { directions, outlines, results, refused, more, left } = studied()
  for (const o of outlines) {
    const t = at(o.project, o.topic)
    t.outline = o
    if (!t.named) t.title = o.title
  }
  for (const r of results) at(r.project, r.topic).results.push(r)
  for (const d of directions) {
    of(d.project)
    for (const k of d.topics) at(k.slice(0, k.indexOf('/')), k.slice(k.indexOf('/') + 1))
  }
  for (const x of [
    ...(D.learning?.refused || []),
    ...(D.learning?.more || []),
    ...refused,
    ...more,
    ...left,
    ...(D.feedback?.starting || []),
    ...refusedGoals(),
  ])
    if (x.project) of(x.project)
  for (const t of all.values()) {
    const answered = t.answers.filter((r) => r.status !== 'running').map((r) => +new Date(r.at))
    t.at = t.note.trim() ? +new Date(t.updated) || 0 : Math.max(0, ...answered)
  }
  return [...projects].sort(([a], [b]) => !a - !b || a.localeCompare(b)).map(([p, L]) => [p, L.sort(newest)])
}
// Those that are shown.
const tree = () => forest().filter(([project]) => mine({ project }))

// The Topic of the address, "?topic=<project>/<topic>", with "&part=<part>" where a part behind its report is shown; nothing for
// one that is not there. "?new" is what is new, on a phone, where it is a page of its own, and "?questions"
// the Schedule: the questions of all Topics that are asked now and those to come.
const topicTo = (t, part) => `#research?topic=${encodeURIComponent(t.project)}/${encodeURIComponent(t.id)}${part ? '&part=' + part : ''}`,
  TOPIC = /^#research\?topic=([^/&]*)\/([^&]*)(?:&part=(\w*))?$/,
  NEW = '#research?new',
  ASKS = '#research?questions'
const topicOf = (T, hash = location.hash) => {
  const m = TOPIC.exec(hash)
  if (m)
    try {
      const key = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`
      return T.flatMap(([, L]) => L).find((t) => t.key === key)
    } catch {}
}

const moreOf = (k, c) => (c > 0 ? `<p class="gap"><button data-more="${e(k)}">Show ${c} more</button></p>` : '')

const below = (h) => 'h' + (+h[1] + 1)

// A heading of level `h` with what it heads.
const headedBy = (h, name, html) => {
  return `<section><${h} class="hh">${name}</${h}>${html && `<div>${html}</div>`}</section>`
}

// These insights, the newest first, under a heading for each day, with what `rows` makes of those of a day.
const byDay = (L, h, rows) =>
  [...new Set(L.map((x) => x.since))]
    .map((day) =>
      headedBy(
        h,
        dayOf(day),
        rows(
          L.filter((x) => x.since === day),
          day,
        ),
      ),
    )
    .join('')

// These insights or questions under their Topics `t`, in the order in which the Topics first come: each once, as a heading below one of
// level `h` that leads to it. `part` is the day or what else they stand under.
const byTopic = (L, h, part, row) =>
  [...new Set(L.map((x) => x.t.key))]
    .map((k) => {
      const of = L.filter((x) => x.t.key === k),
        { t } = of[0]
      return `<${below(h)} class="tp"><a class="near it" id="${e(`of-${part}-${k}`)}" href="${e(topicTo(t))}">${rowDot(t.project)}<span class="t">${e(t.title)}</span></a></${below(h)}><div class="under">${of.map(row).join('')}</div>`
    })
    .join('')

// An insight, whole. A press says why, what to do and its source.
const insightRow = (x) =>
  `<button class="it an full" id="insight-${e(x.key)}" data-insight="${e(x.key)}"><span><span class="t">${e(bare(x.learned))}</span></span></button>`

// Why some of what was learned is not known.
const unlearned = () => leftOut((x) => !x.project || mine(x))

// All insights as sentences, under days of level `h` and there under their Topics. Then what is not known, and why.
const news = (h) => {
  if (!D.learning) return none('What was learned is not known: this page does not read it.')
  const rows = byDay(insights(), h, (L, day) => byTopic(L, h, day, insightRow)),
    unread = unlearned()
  return (
    rows + (unread ? none(`What ${rows ? 'else ' : ''}was learned is not known.`) + unread : rows ? '' : none('Nothing was learned yet.'))
  )
}

const insightHtml = (x) =>
  `<h2>${e(bare(x.learned))}</h2><p class="d">${e([x.t.title, x.t.project, dayOf(x.since)].join(' · '))}</p>${[
    ['Why', e(anon(x.why))],
    ['What to do', x.do && e(anon(x.do))],
    ['Source', link(x.source) && `<a href="${e(x.source)}">${e(x.source)}</a>`],
  ]
    .map(([k, h]) => (h ? `<p class="note say gap"><b>${k}:</b> ${h}</p>` : ''))
    .join('')}`

// Why the settings are not known, and what the Host says of an edit it refused.
const said = () =>
  !D.settings
    ? ''
    : [D.settings.failed, ...D.host.problems.filter((x) => x.startsWith('an edit of the settings'))]
        .filter(Boolean)
        .map((x) => `<p class="bad">${e(x)}</p>`)
        .join('')

const answered = (r) =>
  [
    r.project,
    ...(r.status === 'succeeded'
      ? [r.outcome, r.points && `${r.points.found} of ${r.points.asked} points found`, r.evidence && 'evidence ' + r.evidence]
      : [r.status]),
    'asked at ' + till(r.at),
  ]
    .filter(Boolean)
    .join(', ')

// The whole title of a question or an answer in its open Topic; what two lines do not hold ends in "…".
const wholeOf = (t, more = '') => `<span data-fit="" class="t"${more}>${e(bare(t))}</span>`

// An answer: its title, then when it was asked, with a sign where it failed, was cancelled or found nothing.
const answerRow = (r) =>
  `<button class="it an" id="answer-${e(r.id)}" data-answer="${e(r.id)}"${tip(r.title || r.id)}><span>${wholeOf(r.title || r.id)}<span class="d">${ago(r.at)} ago</span></span>${mark(r.status === 'failed' ? ['failed', 'Failed'] : r.status === 'cancelled' ? ['stalled', 'Cancelled'] : r.points?.found === 0 || r.evidence === 'not found' ? ['nothing', 'Found nothing'] : undefined)}</button>`

// Why the Questions of a Schedule are not known, and how many more it has.
const unreadOfTurn = (s, say) => {
  const t = s.turn
  return (
    (t?.failed ? bad(say(`The questions are not shown: ${t.failed}.`)) : t ? '' : dim(say('Its questions are not known.'))) +
    dim(t?.more && say(n(t.more, 'more question') + ' not read.'))
  )
}

// What there is to say of a Schedule beside its Questions, with its name where more than one is meant. `open` is whether another
// may have a question of the Topic.
const scheduleSays = (s, name, open) => {
  const t = s.turn,
    say = (x) => x && (name ? `${s.name}: ${x}` : x),
    due =
      s.last === 'running'
        ? 'Asking now'
        : t?.questions && ahead(s) && !s.unread && t.questions.some((q) => comes(s, q))
          ? ''
          : t?.questions && !t.questions.length && !t.refused.length
            ? `${open ? 'Questions not known' : 'No question yet'}. ${nextSays(s)}`
            : nextSays(s)
  return bad(say(trouble(s))) + dim(say(due)) + unreadOfTurn(s, say)
}

// The Questions of a Topic in the files of a Schedule: `k` says which, those that are asked or those that are refused.
const heldBy = (t, s, k) => (s.turn?.[k] || []).map((q, i) => ({ ...q, i, s })).filter((q) => (q.topic ?? s.name) === t.id)

// Whether the answers could not be read, and whether one may be one that was not.
const noAnswers = () => D.unknown.some((x) => x.startsWith('research.list: ')),
  unanswered = () => D.resultsMore || noAnswers()

// Whether a question of the Topic may be one that was not read: of settings that failed, or of a Schedule of its Project, since only
// the name of its file tells the Topic. A Schedule without a Project may be of any.
const unasked = (t) =>
  !D.settings ||
  !!D.settings.failed ||
  t.schedules.some((s) => !s.turn) ||
  plans().some((s) => (!s.project || s.project === t.project) && (s.turn ? s.turn.failed || s.turn.more : !s.entry))

const asked = (t, h) => {
  const L = t.schedules,
    many = L.length > 1,
    of = (s, k) => heldBy(t, s, k),
    // One that is asked again after a failure moves the others, so their times are "about".
    when = (q) => (comes(q.s, q) ? (q.i ? 'about ' : '') + soon(q.at) : ''),
    asked = L.flatMap((s) => of(s, 'questions'))
  return headedBy(
    h,
    'Questions',
    `${L.map((s) => scheduleSays(s, many || topicsOf(s).length > 1, unasked(t))).join('')}${asked
      .sort((a, b) => new Date(comes(a.s, a) ? a.at : 8e15) - new Date(comes(b.s, b) ? b.at : 8e15))
      .map(
        (q) =>
          `<div class="li qq"><div>${wholeOf(q.title || q.file, tip(q.title || q.file))}${bad(q.why)}</div><span class="d">${when(q)}</span></div>`,
      )
      .join('')}${L.flatMap((s) => of(s, 'refused'))
      .map((q) => bad(`${q.file} is not asked: ${q.why}`))
      .join('')}`,
  )
}

const answers = (t, h) => {
  const runs = t.answers.filter((r) => r.status === 'running'),
    L = t.answers.filter((r) => r.status !== 'running').sort((a, b) => new Date(b.at) - new Date(a.at)),
    k = 'answers ' + t.key,
    most = S.more[k] ? L.length : 5
  return headedBy(
    h,
    'Answers',
    `${
      runs.length
        ? fold(
            'asking ' + t.key,
            `${runs.length} still running`,
            `<ul class="sum">${runs.map((r) => `<li${tip(r.title || r.id)}>${wholeOf(r.title || r.id)}</li>`).join('')}</ul>`,
          )
        : ''
    }<section id="col-${e(k)}">${L.slice(0, most).map(answerRow).join('')}</section>${moreOf(k, L.length - most)}`,
  )
}

// The parts behind the report of a Topic, the outline where it has one or may have one, each with its number as far as it is known, and what stands there, under a heading of
// level `h`. A part with nothing in it has only its heading and says so, unless that is not known.
const BEHIND = [
  ['outline', 'Outline', (t) => t.outline?.points.length || 0, (t) => !t.outline, outlineHtml],
  [
    'questions',
    'Questions',
    (t) => t.schedules.flatMap((s) => [...heldBy(t, s, 'questions'), ...heldBy(t, s, 'refused')]).length,
    unasked,
    (t, h) => (t.schedules.length ? asked(t, h) : ''),
    'No question yet.',
  ],
  [
    'answers',
    'Answers',
    (t) => t.answers.filter((r) => r.status !== 'running').length,
    () => unanswered(),
    (t, h) => (t.answers.length ? answers(t, h) : ''),
    'No answer yet.',
  ],
  [
    'learned',
    'Learned',
    (t) => t.insights.length,
    (t) => unreadOf(t),
    (t, h) => (t.insights.length ? headedBy(h, 'Learned', '') + byDay(t.insights, below(h), (L) => L.map(insightRow).join('')) : ''),
    'Nothing was learned yet.',
  ],
]

// Whether anything asks the topic: else its report is written elsewhere. An answer that its file names may be one that was not read.
const isAsked = (t) =>
  unasked(t) || !!t.outline || !!unlined(t) || [t.schedules, t.answers, t.insights, t.named || []].some((x) => x.length)
const partsOf = (t) => BEHIND.filter(([k]) => k !== 'outline' || t.outline || unlined(t))
const behind = (t, now) =>
  `<div class="beh" role="group" aria-label="Behind the report">${partsOf(t)
    .map(([k, name, count, open]) => {
      const c = count(t)
      return `<a href="${e(topicTo(t, k))}"${k === now ? ' aria-current="true"' : ''}>${name}<span class="d">${open(t) ? (c ? c + '+' : '') : c}</span></a>`
    })
    .join('')}</div>`

// What the middle shows of a Topic, `title` its heading there: its report, a part behind it, or without a report all the parts.
const topicHtml = (t, title, h, part, broad) => {
  const unread = unreadOf(t),
    came = resultsHtml(t),
    said = topicFeedback(t),
    empty = (name, says) => headedBy(h, name, none(says))
  if (!t.note.trim())
    return `<div class="behind">${title}<p class="empty">${unread || !D.learning ? 'The report is not known.' : 'No report yet.'}</p>${unread}${came && headedBy(h, 'Results', came)}${said && headedBy(h, 'Feedback', said)}${partsOf(
      t,
    )
      .map(([k, name, , open, html]) => html(t, h) || (k !== 'questions' && open(t) ? empty(name, 'Not known.') : ''))
      .join('')}</div>`
  if (!part) return reportHtml(t, title, broad)
  const [, name, , open, html, nothing] = part
  return `<div class="behind">${title}<p><a class="rep" href="${e(topicTo(t))}">${svg('back')}Report</a></p>${html(t, h) || empty(name, open(t) ? 'Not known.' : nothing)}</div>`
}

// Whether a file of learning that was left out is that of the Topic, and whether the Topic has such a file.
const isOf = (t, x) => !!t.id && x.project === t.project && x.file === t.id + '.yml',
  unusable = (t) => !!D.learning?.refused.some((x) => isOf(t, x)),
  // What the sign of a fault in its row says, as many of these as hold.
  FAULTS = ['report not read', 'outline not read', 'in trouble'],
  faultsOf = (t) => FAULTS.filter((_, i) => [unusable(t), badOutline(t), t.schedules.some(trouble)][i])

// How often a Topic is asked, by its share of the Questions of its Schedules, whose turns come on so many days of a week. Nothing
// where that is not known, for what has no Topic, and for a report that is written elsewhere, whose file says of no look at new results.
const rhythm = (t) => {
  if (!t.id || unasked(t) || (t.note.trim() && !t.looked)) return ''
  const all = t.schedules.map((s) => ({ s, c: heldBy(t, s, 'questions').length })).filter((x) => x.c),
    L = all.filter((x) => !x.s.paused)
  if (!L.length) return all.length ? 'Paused' : 'No schedule'
  if (L.some((x) => !x.s.turn.weekly)) return ''
  const sum = (of) => L.reduce((c, x) => c + of(x.c * x.s.turn.weekly.each, x.s.turn.weekly.days), 0),
    times = sum((c) => c),
    // Several questions of one day are one time of asking.
    days = sum(Math.min),
    hours = 168 / times
  if (days > 6) return hours < 2 ? 'Hourly' : hours < 21 ? `Every ${Math.round(hours)} h` : 'Daily'
  if (days * 1.5 <= 1) return `Every ${Math.round(1 / days)} weeks`
  return ['', 'Weekly', 'Twice a week'][Math.round(days)] || `${Math.round(days)} times a week`
}

// A row of the list that leads to a page: its short name, at the right a day or a number, below it a small line, and the sign of a fault.
const linkRow = (id, to, title, now, right, under, wrong) =>
  `<a class="it an one" id="${e(id)}" href="${e(to)}"${tip(title)}${now ? ' aria-current="true"' : ''}><span><span data-fit="" class="t">${e(brief(title))}</span><span class="d">${right}</span>${under && `<span class="d">${under}</span>`}</span>${mark(wrong && ['failed', wrong])}</a>`

// The row of a Topic, with how many of its results wait, else its time, and below its name how far its outline is, or without one how often it is asked. It says so where
// the Questions of a Schedule of it could not be read.
const topicRow = (t, now, front = '') =>
  linkRow(
    `${front}topic-${t.key}`,
    topicTo(t),
    t.title,
    now,
    [waitSays(waitingOf([t])), t.schedules.some((s) => s.turn?.failed) && 'questions not read'].filter(Boolean).join(', ') ||
      (t.at ? dayOr(t.at) : ''),
    t.outline ? farOf(t.outline) : rhythm(t),
    cap1(faultsOf(t).join(', ')),
  )

// The files that are left out of these, those of learning or of research, with why, and how many more of a Project were not read, as
// far as `is` holds for them.
const leftOut = (is, { refused = [], more = [], left = [] } = D.learning || {}) =>
  refused
    .filter(is)
    .map((x) => bad(`${[x.project, x.file].filter(Boolean).join('/')} is left out: ${x.why}`))
    .join('') +
  more
    .filter(is)
    .map((x) => bad(`${n(x.count, 'file')} of ${x.project}/${x.part || 'learning'} ${x.count === 1 ? 'is' : 'are'} not read.`))
    .join('') +
  left
    .map((x) => ({ ...x, file: 'research/outcomes.yml' }))
    .filter(is)
    .map((x) => bad(`${n(x.count, 'result')} of ${x.project}/${x.file} ${x.count === 1 ? 'is' : 'are'} left out.`))
    .join('')

// Why the file of a Topic was not read, or may be one that was not: nothing where it was, or where there is none.
const unreadOf = (t) =>
  !t.project || !t.id || D.learning?.topics.some((x) => x.project === t.project && x.topic === t.id)
    ? ''
    : leftOut((x) => (x.project === t.project ? !x.file || [t.id + '.yml', 'learning'].includes(x.file) : !x.project))

// What is not known of the questions and of the answers, which may be of any Topic.
const untold = () =>
  (D.schedulesUnknown ? '<p class="d gap">The schedules are not known.</p>' : '') +
  (noAnswers() ? '<p class="d gap">The answers are not known.</p>' : '') +
  (D.resultsMore ? '<p class="d gap">Older answers of research are not read.</p>' : '')

// Of these Topics the answers that run, the newest first, and the Questions to come, the soonest first.
const asksNow = (T) =>
    T.flatMap(([, L]) => L)
      .flatMap((t) => t.answers.filter((r) => r.status === 'running').map((r) => ({ work: r.id, at: r.at, name: r.title || r.id, t })))
      .sort((a, b) => new Date(b.at) - new Date(a.at)),
  asksNext = (T) =>
    T.flatMap(([, L]) => L)
      .flatMap((t) =>
        t.schedules.flatMap((s) =>
          heldBy(t, s, 'questions')
            .filter((q) => comes(s, q))
            .map((q) => ({
              at: q.at,
              name: q.title || `${q.file}: ${q.why}`,
              later: q.i > 0,
              t,
            })),
        ),
      )
      .sort((a, b) => new Date(a.at) - new Date(b.at))

// Whether a question that is asked now may be missing. `status` names the running Works or says how many it
// left out, so older answers that were not read are no reason.
const unheard = () =>
  noAnswers() || D.runningLeft > 0 || D.running.some((w) => w.workflow === 'research' && !D.results.some((r) => r.id === w.id))

// What is not known of the Questions that a Schedule asks next, of those shown and those that may be of any Project: which they are, or when
// they come. None comes of one that is paused, nor of one whose first Question the Host refuses.
const unplanned = () =>
    plans()
      .filter((s) => !s.paused && (!s.project || mine(s)))
      .map((s) => {
        const L = s.turn?.questions,
          say = (x) => `${s.name}: ${x}`,
          stop = L?.findIndex((q) => q.why && !q.file),
          turns = L && (stop < 0 ? L : L.slice(0, stop)),
          timeless = turns?.filter((q) => !comes(s, q)).length
        return (
          unreadOfTurn(s, say) +
          dim(
            !L || (timeless && timeless === turns.length)
              ? say(nextSays(s))
              : timeless && say(`when ${n(timeless, 'more question')} ${timeless === 1 ? 'comes' : 'come'} is not known.`),
          )
        )
      })
      .join(''),
  // Whether a question to come may be missing.
  unsure = () => !D.settings || !!D.settings.failed || !!D.schedulesUnknown || !!unplanned()

// Every question that is asked now, and those to come under their days, of level `h`, each with its hour under its Topic; then what is not
// known of them.
const questions = (T, h) => {
  const now = asksNow(T),
    next = asksNext(T),
    day = (q) => dm(q.at),
    today = dm(clock()),
    under = (L, part, hour) =>
      byTopic(L, h, part, (q) => `<p class="hq"><span class="d">${hour(q)}</span><span>${e(bare(q.name))}</span></p>`)
  return `${headedBy(h, 'Being asked now', under(now, 'now', (q) => again(q.at)) || none(unheard() ? 'Not known.' : 'None at this moment.'))}${[
    ...new Set(next.map(day)),
  ]
    .map((d) =>
      headedBy(
        h,
        d === today ? 'Today' : d,
        under(
          next.filter((q) => day(q) === d),
          d,
          (q) => hm(q.at),
        ),
      ),
    )
    .join('')}${dim(next.some((q) => q.later) && 'A question that fails is asked again, and those after it come later.')}${
    unsure()
      ? none(`Which ${next.length ? 'others' : 'questions'} come is not known.`) + unplanned()
      : next.length
        ? ''
        : none('No question is to come.')
  }`
}

// How many are asked now, else how many are to come, "+" where there may be more.
const asksSay = (T) => {
  const now = asksNow(T).length,
    next = asksNext(T).length
  return now ? `${now}${unheard() ? '+' : ''} now` : next || !unsure() ? `${next}${unsure() ? '+' : ''} to come` : ''
}

const research = () => {
  const T = tree(),
    P = places(),
    at = openIn(P),
    { t, x } = at,
    part = t?.note.trim() && partsOf(t).find(([k]) => k === TOPIC.exec(location.hash)[3]),
    asks = !x && location.hash === ASKS,
    backTo = (to, name) => `<p class="back"><a href="${e(to)}">${svg('back')}${e(name)}</a></p>`,
    back = backTo('#research', 'Research'),
    topicLane = (part ? `lane-${part[0]}-` : 'lane-topic-') + t?.key
  paper = t?.note.trim() ? paperOf(t) : undefined
  if (t && !wide())
    return `${backTo(x.to, brief(x.title))}<h1>${e(t.title)}</h1><div class="cols">${lane(topicLane, t.title, `<p class="d">${whose(t.project, 'No project')}</p>${said()}${topicHtml(t, '', 'h2', part)}${untold()}`)}</div>`
  if (x && !wide())
    return `${back}<h1>${e(x.title)}</h1><div class="cols">${lane('lane-' + x.row, x.title, `<div class="behind">${placeHtml(P, x, 'h2')}</div>${untold()}`)}</div>`
  if (asks && !wide())
    return `${back}<h1>Schedule</h1><div class="cols">${lane('lane-questions', 'Schedule', said() + questions(T, 'h2') + untold())}</div>`
  if (!x && !wide() && location.hash === NEW)
    return `${back}<h1>What is new</h1><div class="cols">${lane('lane-new', 'What is new', news('h2'))}</div>`
  const top = `<div class="top"><h1>Research</h1></div>`,
    fresh = `<a class="it one" id="new" href="${wide() ? '#research' : NEW}"${x || asks || !wide() ? '' : ' aria-current="true"'}><span><span class="t">What is new</span><span class="d">${insights().length || (D.learning && !unlearned() ? 0 : '')}</span></span></a><a class="it one" id="questions" href="${ASKS}"${asks ? ' aria-current="true"' : ''}><span><span class="t">Schedule</span><span class="d">${asksSay(T)}</span></span></a>`,
    // Without the Project of a file its line stands by itself.
    list = lane(
      'lane-topics',
      'Topics',
      said() +
        newButton() +
        fresh +
        (T.some(([p]) => !p) ? '' : leftOut((x) => !x.project)) +
        projects(P, at) +
        (T.length || untold() ? '' : none('No topic yet.')) +
        untold(),
    )
  if (!wide()) return `${top}<div class="cols">${list}</div>`
  if (!t) {
    const [id, name, html] = x
      ? ['lane-' + x.row, x.title, placeHtml(P, x, 'h3')]
      : asks
        ? ['lane-questions', 'Schedule', questions(T, 'h3')]
        : ['lane-new', 'What is new', news('h3')]
    return `${top}<div class="cols res">${list}${lane(id, name, `<div class="behind"><h2 id="mid" tabindex="-1">${e(name)}</h2>${html}</div>`, ' pane')}</div>`
  }
  // The contents have a column of their own where the window has the room.
  const broad = BROAD.matches && paper?.heads.length > 0
  return `${top}<div class="cols res${broad ? ' broad' : ''}">${list}${lane(topicLane, t.title, topicHtml(t, `<h2 id="mid" tabindex="-1">${e(t.title)}</h2>`, 'h3', part, broad), ' pane')}${broad ? lane('lane-contents-' + t.key, 'Contents', `<nav class="toc" aria-label="Contents">${contents()}</nav>${isAsked(t) ? behind(t, part?.[0]) : ''}`) : ''}</div>`
}
