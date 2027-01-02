// The Topics of research, and what stands behind the report of each.

// What the answers taught, of every Topic, the newest first.
const taught = () =>
  (D.learning?.topics || [])
    .flatMap((t) => {
      const of = { key: `${t.project}/${t.topic}`, project: t.project, id: t.topic, title: t.title }
      return t.insights.map((x, i) => ({ ...x, t: of, key: `${of.key}/${i}` }))
    })
    .sort((a, b) => b.since.localeCompare(a.since))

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
    ...refusals(),
  ])
    if (x.project) of(x.project)
  for (const t of all.values()) {
    const answered = t.answers.filter((r) => r.status !== 'running').map((r) => +new Date(r.at))
    t.at = t.note.trim() ? +new Date(t.updated) || 0 : Math.max(0, ...answered)
  }
  return [...projects].sort(([a], [b]) => !a - !b || a.localeCompare(b)).map(([p, L]) => [p, L.sort(newest)])
}
// The Topic of the address among these, "?topic=<project>/<topic>", with "&part=<part>" where a part behind its report is shown; nothing for
// one that is not there.
const topicTo = (t, part) => `#goals?topic=${encodeURIComponent(t.project)}/${encodeURIComponent(t.id)}${part ? '&part=' + part : ''}`,
  TOPIC = /^#goals\?topic=([^/&]*)\/([^&]*)(?:&part=(\w*))?$/
const topicOf = (L, hash) => {
  const m = TOPIC.exec(hash)
  if (m)
    try {
      const key = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`
      return L.find((t) => t.key === key)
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

// An insight, whole. A press says why, what to do and its source.
const insightRow = (x) =>
  `<button class="it an full" id="insight-${e(x.key)}" data-insight="${e(x.key)}"><span><span class="t">${e(bare(x.learned))}</span></span></button>`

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
const scheduleSays = (s, name, open, id) => {
  const t = s.turn,
    say = (x) => x && (name ? `${s.name}: ${x}` : x),
    rest = restOf(s, id),
    due =
      s.last === 'running'
        ? 'Asking now'
        : rest
          ? `Rests: ${rest}`
          : t?.questions && ahead(s) && !s.unread && t.questions.some((q) => comes(s, q))
            ? ''
            : t?.questions && !t.questions.length && !t.refused.length
              ? `${open ? 'Questions not known' : 'No question yet'}. ${nextSays(s)}`
              : nextSays(s)
  return bad(say(trouble(s))) + dim(say(due)) + unreadOfTurn(s, say)
}

// The Questions of a Topic in the files of a Schedule: `k` says which, those that are asked or those that are refused. `i` is how many are asked before.
const heldBy = (t, s, k) => {
  let i = 0
  return (s.turn?.[k] || [])
    .map((q) => ({ ...q, i: restOf(s, q.topic ?? s.name) ? i : i++, s }))
    .filter((q) => (q.topic ?? s.name) === t.id)
}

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
    `${L.map((s) => scheduleSays(s, many || topicsOf(s).length > 1, unasked(t), t.id)).join('')}${asked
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

// What the page of a Topic shows as its text: its report, a part behind it, or without a report all the parts.
const topicHtml = (t, part, broad) => {
  const h = 'h2',
    unread = unreadOf(t),
    came = resultsHtml(t),
    said = topicFeedback(t),
    empty = (name, says) => headedBy(h, name, none(says))
  if (!t.note.trim())
    return `<div class="behind"><p class="empty">${unread || !D.learning ? 'The report is not known.' : 'No report yet.'}</p>${unread}${came && headedBy(h, 'Results', came)}${said && headedBy(h, 'Feedback', said)}${partsOf(
      t,
    )
      .map(([k, name, , open, html]) => html(t, h) || (k !== 'questions' && open(t) ? empty(name, 'Not known.') : ''))
      .join('')}</div>`
  if (!part) return reportHtml(t, broad)
  const [, name, , open, html, nothing] = part
  return `<div class="behind">${backTo({ to: topicTo(t), title: 'Report' }, 'way')}${html(t, h) || empty(name, open(t) ? 'Not known.' : nothing)}</div>`
}

// Whether a file of learning that was left out is that of the Topic, and whether the Topic has such a file.
const isOf = (t, x) => !!t.id && x.project === t.project && x.file === t.id + '.yml',
  unusable = (t) => !!D.learning?.refused.some((x) => isOf(t, x)),
  // What the sign of a fault in its row says, as many of these as hold.
  FAULTS = ['report not read', 'outline not read', 'in trouble'],
  faultsOf = (t) => FAULTS.filter((_, i) => [unusable(t), badOutline(t), t.schedules.some(trouble)][i])

// That nothing asks a Topic, where that is so. Nothing where that is not known, for what has no Topic, and for a report that is
// written elsewhere, whose file says of no look at new results.
const idle = (t) => {
  if (!t.id || unasked(t) || (t.note.trim() && !t.looked)) return ''
  const all = t.schedules.filter((s) => heldBy(t, s, 'questions').length)
  const on = all.filter((s) => !s.paused)
  return on.length ? (on.every((s) => restOf(s, t.id)) ? 'Rests' : '') : all.length ? 'Paused' : 'No schedule'
}

// Whether something was learned of a Topic today; and when its first answers come, where it has none and that is known.
const isNew = (t) => t.insights.some((x) => dayOf(x.since) === dm(clock())),
  coming = (t) => {
    if (t.at || t.outline?.points.some((p) => ['answered', 'partly'].includes(p.state))) return ''
    const [next] = asksNext([t])
    return asksNow([t]).length ? 'Asked now' : next ? 'Answers from ' + soon(next.at) : ''
  },
  // How many parts of its outline are missing.
  partsSay = ({ points }) => {
    const left = points.filter((p) => p.state !== 'answered'),
      open = left.filter((p) => p.state !== 'unknown').length
    return open
      ? n(open, 'part') + ' missing'
      : left.length
        ? n(left.length, 'part') + ' not known'
        : points.length
          ? 'Complete'
          : 'No parts yet'
  }

// The row of a Topic with one fact: what is wrong with it, else what is new, to come, not read or missing, else the time of its report or its newest answer.
const topicRow = (t) => {
  const wrong = cap1(faultsOf(t).join(', '))
  return linkRow(
    'topic-' + t.key,
    topicTo(t),
    t.project,
    t.title,
    wrong
      ? ['failed', wrong]
      : [
          '',
          (isNew(t) && 'New today') ||
            coming(t) ||
            (t.schedules.some((s) => s.turn?.failed) && 'Questions not read') ||
            (t.outline && partsSay(t.outline)) ||
            (t.at ? dayOr(t.at) : idle(t)),
        ],
  )
}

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

// What stands beside a report, and on a phone below it, where there is any: what is asked now, each point that is not answered, what came of it and its sources.
const besideHtml = (t) => {
    const now = asksNow([t]),
      came = resultsHtml(t),
      left = t.outline?.points.map((p, i) => (p.state === 'answered' ? '' : pointRow(t, p, i))).join(''),
      none0 = t.outline?.points.length ? 'Nothing is missing.' : 'No points yet.'
    const html = `${
      isAsked(t) || idle(t)
        ? headedBy(
            'h2',
            'Asked now',
            (now.length && now.map((q) => askLine(again(q.at), q)).join('') + dim(unheard() && 'More may be asked now.')) ||
              none(unheard() ? 'Not known.' : (idle(t) || 'None at this moment') + '.'),
          )
        : ''
    }${t.outline || unlined(t) ? headedBy('h2', 'Still missing', t.outline ? left || none(none0) : none('Not known.') + unlined(t)) : ''}${
      came && headedBy('h2', 'What came of it', came)
    }${paper.sources.length ? sourcesHtml() : ''}`
    return html && `<div id="beside" class="whole behind" tabindex="-1">${html}</div>`
  },
  // The row that leads there on a phone.
  besideRow = (t) => {
    const now = asksNow([t]).length,
      open = t.outline?.points.filter((p) => !['answered', 'unknown'].includes(p.state)).length,
      says = [
        now || (isAsked(t) && unheard()) ? (now ? `${now}${unheard() ? '+' : ''} asked now` : 'asked now not known') : '',
        open ? open + ' missing' : unlined(t) && 'missing not known',
      ].filter(Boolean)
    return `<button class="it" data-seek="beside"><span class="t">${cap1(says.join(', ')) || 'Results and sources'}</span></button>`
  }

// A Topic `t` of the place `x`, a page of its own: the contents of its report where the window has the room, the text, and what stands beside it.
const topicPage = (t, x) => {
  const part = t.note.trim() && partsOf(t).find(([k]) => k === TOPIC.exec(location.hash)[3])
  paper = t.note.trim() ? paperOf(t) : undefined
  const beside = paper ? besideHtml(t) : '',
    broad = wide() && BROAD.matches && !!paper,
    below = !wide() && !part && beside
  return `${backTo(x)}<h1>${e(t.title)}</h1><div class="cols${broad ? ' broad' : wide() && beside ? ' beside' : ''}">${
    broad
      ? lane(
          'lane-contents-' + t.key,
          'Contents',
          (paper.heads.length ? `<nav class="toc" aria-label="Contents">${contents()}</nav>` : '') +
            (isAsked(t) ? behind(t, part?.[0]) : ''),
        )
      : ''
  }${lane(
    (part ? `lane-${part[0]}-` : 'lane-topic-') + t.key,
    t.title,
    `<p class="d">${whose(t.project, 'No project')}</p>${said()}${below ? besideRow(t) : ''}${topicHtml(t, part, broad)}${below || ''}${untold()}`,
  )}${wide() && beside ? lane('lane-beside-' + t.key, 'Beside the report', beside) : ''}</div>`
}
