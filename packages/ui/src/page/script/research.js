// What the answers taught, of every Topic, the newest first.
const insights = () =>
  (D.learning?.topics || [])
    .filter(mine)
    .flatMap((t) => t.insights.map((x, i) => ({ ...x, topic: t, key: `${t.project}/${t.topic}/${i}` })))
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
// up to there place none. The titles are those of `R`, since a hidden email moves the place of the cut.
const placer = (schedules) => {
  const titled = (project, title) => JSON.stringify([project, title.slice(0, 200)]),
    named = new Map(
      (D.learning?.topics || []).flatMap((t) =>
        (t.answers || []).flatMap((id) => [id, `${t.project}/${id}`].map((k) => [k, [t.project, t.topic]])),
      ),
    ),
    titles = new Map(D.results.map((r, i) => [r, R.results[i].title])),
    split = schedules.filter((s) => topicsOf(s).some((t) => t !== s.name)),
    asked = new Map()
  for (const s of schedules) {
    const whole = R.settings?.turns?.[D.settings.turns.indexOf(s.turn)]?.questions
    for (const [i, q] of (s.turn?.questions || []).entries()) {
      if (!q.title) continue
      const k = titled(s.project, whole[i].title),
        topic = q.topic ?? s.name
      asked.set(k, (asked.get(k) ?? topic) === topic ? topic : '')
    }
  }
  return (r) => {
    const project = r.project || ''
    return (
      named.get(project ? `${project}/${r.id}` : r.id) || [
        project,
        (r.project && r.title && asked.get(titled(project, titles.get(r)))) ||
          (split.some((s) => s.name === r.topic && (!project || s.project === project)) ? '' : r.topic || ''),
      ]
    )
  }
}

const comes = (s, q) => !s.unread && q.at && new Date(q.at) >= clock()

// The times at which a Schedule asks a Question of a Topic, as far as they are to come. Without the time of any Question that of
// the Schedule stands for its one Topic, unless the Host refuses what comes first or the Questions could not be read.
const nextOf = (s, id) => {
  const L = s.turn?.questions || [],
    known = L.filter((q) => comes(s, q))
  return known.length || L[0]?.why || s.turn?.failed || topicsOf(s).length > 1
    ? known.filter((q) => (q.topic ?? s.name) === id).map((q) => q.at)
    : ahead(s) && !s.unread
      ? [s.nextAt]
      : []
}

// The Projects by name, each with its Topics and what belongs to them: those with a question to come first, the soonest first,
// then by their newest answer or insight. What has no Topic is the last of its Project, and what has no Project the last of all.
const tree = () => {
  const all = new Map(),
    projects = new Map(),
    of = (p) => projects.get(p) || projects.set(p, []).get(p),
    at = (project, id) => {
      const key = `${project}/${id}`
      if (!all.has(key)) {
        all.set(key, { key, project, id, title: titleOf(project, id), note: '', insights: [], schedules: [], answers: [] })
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
  for (const x of insights()) at(x.topic.project, x.topic.topic).insights.push(x)
  for (const s of schedules) for (const id of topicsOf(s)) at(s.project, id).schedules.push(s)
  for (const r of D.results) at(...placed(r)).answers.push(r)
  for (const x of [...(D.learning?.refused || []), ...(D.learning?.more || [])]) if (x.project) of(x.project)
  for (const t of all.values()) {
    t.next = t.schedules.flatMap((s) => nextOf(s, t.id)).sort((a, b) => new Date(a) - new Date(b))[0]
    t.answered = Math.max(0, ...t.answers.filter((r) => r.status !== 'running').map((r) => +new Date(r.at)))
    t.last = Math.max(t.answered, ...t.insights.map((x) => +new Date(noon(x.since))))
  }
  const when = (t) => (t.next ? +new Date(t.next) : 8e15)
  return [...projects]
    .filter(([project]) => mine({ project }))
    .sort(([a], [b]) => !a - !b || a.localeCompare(b))
    .map(([p, L]) => [p, L.sort((a, b) => !a.id - !b.id || when(a) - when(b) || b.last - a.last || a.title.localeCompare(b.title))])
}

// The Topic of the address, "?topic=<project>/<topic>", with "&part=<part>" where a part behind its report is shown; nothing for
// one that is not there. "?new" is what is new, on a phone, where it is a page of its own, and "?questions" the questions of all Topics.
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

// A heading of level `h` with what it heads.
const headedBy = (h, name, html) => {
  return `<section><${h} class="hh">${name}</${h}>${html && `<div>${html}</div>`}</section>`
}

// These insights, the newest first, under a heading for each day.
const byDay = (L, h, row) =>
  [...new Set(L.map((x) => x.since))]
    .map((day) =>
      headedBy(
        h,
        dayOf(day),
        L.filter((x) => x.since === day)
          .map(row)
          .join(''),
      ),
    )
    .join('')

// An insight of a Topic, whole. A press says why, what to do and its source.
const insightRow = (x) =>
  `<button class="it an full" id="insight-${e(x.key)}" data-insight="${e(x.key)}"><span><span class="t">${e(bare(x.learned))}</span></span></button>`

// Why some of what was learned is not known.
const unlearned = () => leftOut((x) => !x.project || mine(x))

// All insights as sentences, under days of level `h`; a press opens the Topic. Then what is not known, and why.
const news = (h) => {
  if (!D.learning) return none('What was learned is not known: this page does not read it.')
  const rows = byDay(
      insights(),
      h,
      (x) =>
        `<a class="it an full nw" id="insight-${e(x.key)}" href="${e(topicTo({ project: x.topic.project, id: x.topic.topic }))}"><span><span class="t">${e(bare(x.learned))}</span><span class="d">${e(x.topic.title)}</span></span></a>`,
    ),
    unread = unlearned()
  return (
    rows + (unread ? none(`What ${rows ? 'else ' : ''}was learned is not known.`) + unread : rows ? '' : none('Nothing was learned yet.'))
  )
}

const insightHtml = (x) =>
  `<h2>${e(bare(x.learned))}</h2><p class="d">${e([x.topic.title, x.topic.project, dayOf(x.since)].join(' · '))}</p>${[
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

// The parts behind the report of a Topic, each with its number as far as it is known, and what stands there, under a heading of
// level `h`. A part with nothing in it has only its heading and says so, unless that is not known.
const BEHIND = [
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
    (t, h) => (t.insights.length ? headedBy(h, 'Learned', '') + byDay(t.insights, 'h' + (+h[1] + 1), insightRow) : ''),
    'Nothing was learned yet.',
  ],
]

// Whether anything asks the topic: else its report is written elsewhere. An answer that its file names may be one that was not read.
const isAsked = (t) => unasked(t) || [t.schedules, t.answers, t.insights, t.named || []].some((x) => x.length)
const behind = (t, now) =>
  `<div class="beh" role="group" aria-label="Behind the report">${BEHIND.map(([k, name, count, open]) => {
    const c = count(t)
    return `<a href="${e(topicTo(t, k))}"${k === now ? ' aria-current="true"' : ''}>${name}<span class="d">${open(t) ? (c ? c + '+' : '') : c}</span></a>`
  }).join('')}</div>`

// What the middle shows of a Topic, `title` its heading there: its report, a part behind it, or without a report all the parts.
const topicHtml = (t, title, h, part, broad) => {
  const unread = unreadOf(t),
    empty = (name, says) => headedBy(h, name, none(says))
  if (!t.note.trim())
    return `<div class="behind">${title}<p class="empty">${unread || !D.learning ? 'The report is not known.' : 'No report yet.'}</p>${unread}${BEHIND.map(([k, name, , open, html]) => html(t, h) || (k !== 'questions' && open(t) ? empty(name, 'Not known.') : '')).join('')}</div>`
  if (!part) return reportHtml(t, title, broad)
  const [, name, , open, html, nothing] = part
  return `<div class="behind">${title}<p><a class="rep" href="${e(topicTo(t))}">${svg('back')}Report</a></p>${html(t, h) || empty(name, open(t) ? 'Not known.' : nothing)}</div>`
}

// Whether a file of learning that was left out is that of the Topic, and whether the Topic has such a file.
const isOf = (t, x) => !!t.id && x.project === t.project && x.file === t.id + '.yml',
  unusable = (t) => !!D.learning?.refused.some((x) => isOf(t, x)),
  // What the sign of a fault in its row says.
  faultOf = (t) => cap1([unusable(t) && 'report not read', t.schedules.some(trouble) && 'in trouble'].filter(Boolean).join(', '))

// Its row, with the time of its report, or without one that of its newest answer. It says so where the Questions of a Schedule of it
// could not be read.
const topicRow = (t, now) => {
  const at = t.note.trim() ? t.updated : t.answered
  return `<a class="it an one" id="topic-${e(t.key)}" href="${e(topicTo(t))}"${tip(t.title)}${t === now ? ' aria-current="true"' : ''}><span><span data-fit="" class="t">${e(brief(t.title))}</span><span class="d">${t.schedules.some((s) => s.turn?.failed) ? 'questions not read' : at ? dayOr(at) : ''}</span></span>${mark(faultOf(t) && ['failed', faultOf(t)])}</a>`
}

// A Topic beyond the first six of its Project has its row drawn with all the others.
const reach = (T, t) => {
  if (T.some(([, L]) => L.indexOf(t) > 5)) S.more['topics ' + t.project] = true
}

// Six Topics of each Project and those with a fault, or all once more were asked for or the chosen one is among them; then the
// files of its learning that are not used and that no row stands for.
const projects = (T, now) => {
  reach(T, now)
  return T.map(([p, L]) => {
    const k = 'topics ' + p,
      shown = L.filter((t, i) => S.more[k] || i < 6 || faultOf(t))
    return `<section class="proj"><h2>${whose(p, 'No project')}</h2><section id="col-${e(k)}">${shown
      .map((t) => topicRow(t, now))
      .join('')}</section>${moreOf(k, L.length - shown.length)}${leftOut((x) => x.project === p && !L.some((t) => isOf(t, x)))}</section>`
  }).join('')
}

// The files of learning that are left out, with why, and how many more of a Project were not read, as far as `is` holds for them.
const leftOut = (is) =>
  (D.learning?.refused || [])
    .filter(is)
    .map((x) => bad(`${[x.project, x.file].filter(Boolean).join('/')} is left out: ${x.why}`))
    .join('') +
  (D.learning?.more || [])
    .filter(is)
    .map((x) => bad(`${n(x.count, 'file')} of ${x.project}/learning ${x.count === 1 ? 'is' : 'are'} not read.`))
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
      .flatMap((t) =>
        t.answers.filter((r) => r.status === 'running').map((r) => ({ id: 'asked-' + r.id, at: r.at, name: r.title || r.id, t })),
      )
      .sort((a, b) => new Date(b.at) - new Date(a.at)),
  asksNext = (T) =>
    T.flatMap(([, L]) => L)
      .flatMap((t) =>
        t.schedules.flatMap((s) =>
          heldBy(t, s, 'questions')
            .filter((q) => comes(s, q))
            .map((q) => ({
              id: `comes-${t.project}/${s.name}/${q.title || q.file}`,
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

// A question of any Topic: its hour, its title and its Topic, which a press opens.
const askLine = (hour, { id, name, t }) =>
  `<a class="it an full nw ask" id="${e(id)}" href="${e(topicTo(t))}"><span><span class="d hr">${hour}</span><span class="t">${e(bare(name))}</span><span class="d">${e(t.title)}</span></span></a>`

// Every question that is asked now, and those to come under their days, of level `h`; then what is not known of them.
const questions = (T, h) => {
  const now = asksNow(T),
    next = asksNext(T),
    day = (q) => dm(q.at),
    today = dm(clock())
  return `${headedBy(h, 'Being asked now', now.map((q) => askLine(day(q) === today ? hm(q.at) : again(q.at), q)).join('') || none(unheard() ? 'Not known.' : 'None at this moment.'))}${[
    ...new Set(next.map(day)),
  ]
    .map((d) =>
      headedBy(
        h,
        d === today ? 'Today' : d,
        next
          .filter((q) => day(q) === d)
          .map((q) => askLine(hm(q.at), q))
          .join(''),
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

// How many there are of each, "+" where there may be more.
const asksSay = (T) =>
  [
    [asksNow(T).length, unheard(), 'now'],
    [asksNext(T).length, unsure(), 'to come'],
  ]
    .filter(([c, open, when]) => c || (!open && when === 'to come'))
    .map(([c, open, when]) => `${c}${open ? '+' : ''} ${when}`)
    .join(', ')

const research = () => {
  const T = tree(),
    t = topicOf(T),
    part = t?.note.trim() && BEHIND.find(([k]) => k === TOPIC.exec(location.hash)[3]),
    asks = !t && location.hash === ASKS,
    back = `<p class="back"><a href="#research">${svg('back')}Research</a></p>`
  paper = t?.note.trim() ? paperOf(t) : undefined
  if (t && !wide())
    return `${back}<h1>${e(t.title)}</h1><div class="cols">${lane((part ? `lane-${part[0]}-` : 'lane-topic-') + t.key, t.title, `<p class="d">${whose(t.project, 'No project')}</p>${said()}${topicHtml(t, '', 'h2', part)}${untold()}`)}</div>`
  if (asks && !wide())
    return `${back}<h1>Questions</h1><div class="cols">${lane('lane-questions', 'Questions', said() + questions(T, 'h2') + untold())}</div>`
  if (!t && !wide() && location.hash === NEW)
    return `${back}<h1>What is new</h1><div class="cols">${lane('lane-new', 'What is new', news('h2'))}</div>`
  const top = `<div class="top"><h1>Research</h1></div>`,
    fresh = `<a class="it one" id="new" href="${wide() ? '#research' : NEW}"${t || asks || !wide() ? '' : ' aria-current="true"'}><span><span class="t">What is new</span><span class="d">${insights().length || (D.learning && !unlearned() ? 0 : '')}</span></span></a><a class="it one" id="questions" href="${ASKS}"${asks ? ' aria-current="true"' : ''}><span><span class="t">Questions</span><span class="d">${asksSay(T)}</span></span></a>`,
    // Without the Project of a file its line stands by itself.
    list = lane(
      'lane-topics',
      'Topics',
      said() +
        fresh +
        (T.some(([p]) => !p) ? '' : leftOut((x) => !x.project)) +
        projects(T, t) +
        (T.length || untold() ? '' : none('No topic yet.')) +
        untold(),
    )
  if (!wide()) return `${top}<div class="cols">${list}</div>`
  if (!t) {
    const [id, name, html] = asks ? ['lane-questions', 'Questions', questions(T, 'h3')] : ['lane-new', 'What is new', news('h3')]
    return `${top}<div class="cols res">${list}${lane(id, name, `<div class="behind"><h2 id="mid" tabindex="-1">${name}</h2>${html}</div>`, ' pane')}</div>`
  }
  // The contents have a column of their own where the window has the room.
  const broad = BROAD.matches && paper?.heads.length > 0
  return `${top}<div class="cols res${broad ? ' broad' : ''}">${list}${lane((part ? `lane-${part[0]}-` : 'lane-topic-') + t.key, t.title, topicHtml(t, `<h2 id="mid" tabindex="-1">${e(t.title)}</h2>`, 'h3', part, broad), ' pane')}${broad ? lane('lane-contents-' + t.key, 'Contents', `<nav class="toc" aria-label="Contents">${contents()}</nav>${isAsked(t) ? behind(t, part?.[0]) : ''}`) : ''}</div>`
}
