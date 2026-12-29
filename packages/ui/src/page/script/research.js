// What the answers taught, of every Topic, the newest first. A press opens one with the note of its Topic.
const insights = () =>
    (D.learning?.topics || [])
      .filter(mine)
      .flatMap((t) => t.insights.map((x, i) => ({ ...x, topic: t, key: `${t.project}/${t.topic}/${i}` })))
      .sort((a, b) => b.since.localeCompare(a.since)),
  noon = (d) => d + 'T12:00',
  dayOf = (d) => dm(noon(d))

// What a Topic without a title is called: its ID in words, without the name of the Project in front.
const titleOf = (project, id) => {
  const front = project.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-'
  return id ? cap1((id.startsWith(front) ? id.slice(front.length) : id).replaceAll('-', ' ')) : 'Without a topic'
}

// The Questions of a Schedule by their Topics, also those that are not asked. One whose Questions are not known, or that has
// none, is of the Topic of its own name.
const topicsOf = (s) => {
  const all = [...(s.turn?.questions || []), ...(s.turn?.refused || [])].map((q) => q.topic ?? s.name)
  return [...new Set(all.length ? all : [s.name])]
}

// The Topic of an answer: the one whose file names its Work, else that of the Question that is still asked, else what the Host
// says, unless that is a Schedule of its Project, or of any where it has none, whose Questions have Topics of their own. The
// Host cuts the title of an answer at 200 characters: Questions of several Topics that are the same up to there place none. The
// titles are those of `R`, since a hidden email moves the place of the cut.
const placer = (schedules) => {
  const titled = (project, title) => JSON.stringify([project, title.slice(0, 200)]),
    named = new Map((D.learning?.topics || []).flatMap((t) => (t.answers || []).map((id) => [id, [t.project, t.topic]]))),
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
      named.get(r.id) || [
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
  for (const t of D.learning?.topics || []) Object.assign(at(t.project, t.topic), { title: t.title, note: t.note })
  for (const x of insights()) at(x.topic.project, x.topic.topic).insights.push(x)
  for (const s of schedules) for (const id of topicsOf(s)) at(s.project, id).schedules.push(s)
  for (const r of D.results) at(...placed(r)).answers.push(r)
  for (const x of [...(D.learning?.refused || []), ...(D.learning?.more || [])]) if (x.project) of(x.project)
  for (const t of all.values()) {
    t.next = t.schedules.flatMap((s) => nextOf(s, t.id)).sort((a, b) => new Date(a) - new Date(b))[0]
    t.last = Math.max(
      0,
      ...t.insights.map((x) => +new Date(noon(x.since))),
      ...t.answers.filter((r) => r.status !== 'running').map((r) => +new Date(r.at)),
    )
  }
  const when = (t) => (t.next ? +new Date(t.next) : 8e15)
  return [...projects]
    .filter(([project]) => mine({ project }))
    .sort(([a], [b]) => !a - !b || a.localeCompare(b))
    .map(([p, L]) => [p, L.sort((a, b) => !a.id - !b.id || when(a) - when(b) || b.last - a.last || a.title.localeCompare(b.title))])
}

// The Topic of the address, "?topic=<project>/<topic>"; nothing for one that is not there.
const topicTo = (t) => `#research?topic=${encodeURIComponent(t.project)}/${encodeURIComponent(t.id)}`
const topicOf = (T, hash = location.hash) => {
  const m = /^#research\?topic=([^/]*)\/(.*)$/.exec(hash)
  if (m)
    try {
      const key = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`
      return T.flatMap(([, L]) => L).find((t) => t.key === key)
    } catch {}
}

const moreOf = (k, c) => (c > 0 ? `<p class="gap"><button data-more="${e(k)}">Show ${c} more</button></p>` : '')

// An insight, with the name of its Topic where that is not above it. `full` reads it whole.
const insightRow = (x, full, named, name = brief) =>
  `<button class="it an${full ? ' full' : ''}" id="insight-${e(x.key)}" data-insight="${e(x.key)}"${full ? '' : tip(x.learned)}>${named ? dot(x.topic.project) : ''}<span><span ${full ? '' : 'data-fit="" '}class="t">${e(full ? bare(x.learned) : name(x.learned))}</span>${named ? `<span class="d two"><span>${e(x.topic.title)}</span><span> · ${dayOf(x.since)}</span></span>` : `<span class="d">${dayOf(x.since)}</span>`}</span></button>`

const learned = (count) => {
  const L = insights(),
    most = S.more.insights ? L.length : count,
    name = naming(L.map((x) => x.learned))
  return `<h2>Insight and Learning</h2>${
    !D.learning
      ? none('What was learned is not known: this page does not read it.')
      : `<section id="col-insights">${
          L.slice(0, most)
            .map((x) => insightRow(x, wide(), true, name))
            .join('') || none('Nothing was learned yet.')
        }</section>${moreOf('insights', L.length - most)}`
  }`
}

const insightHtml = (x) =>
  `<h2>${e(bare(x.learned))}</h2><p class="d">${e([x.topic.title, x.topic.project, dayOf(x.since)].join(' · '))}</p>${[
    ['Why', e(anon(x.why))],
    ['What to do', x.do && e(anon(x.do))],
    ['Source', link(x.source) && `<a href="${e(x.source)}">${e(x.source)}</a>`],
  ]
    .map(([k, h]) => (h ? `<p class="note say gap"><b>${k}:</b> ${h}</p>` : ''))
    .join('')}${x.topic.note.trim() ? `<h2>Note</h2><div id="note" class="say whole">${marked(x.topic.note, true)}</div>` : ''}`

// That a press is sent or was saved, why the settings are not known, and what the Host says of an edit it refused.
const said = () =>
  !D.settings
    ? ''
    : (S.said ? `<p class="d" role="status">${e(S.said)}</p>` : '') +
      [D.settings.failed, ...D.host.problems.filter((x) => x.startsWith('an edit of the settings'))]
        .filter(Boolean)
        .map((x) => `<p class="bad">${e(x)}</p>`)
        .join('')

const scheduleProjects = () => [...plans(), ...(D.settings?.aside || [])].map((s) => s.project || '')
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

// An answer: its title, then when it was asked, with a sign where it failed, was cancelled or found nothing.
const answerRow = (r, name) =>
  `<button class="it an" id="answer-${e(r.id)}" data-answer="${e(r.id)}"${tip(r.title || r.id)}><span><span data-fit="" class="t">${e(name(r.title || r.id))}</span><span class="d">${ago(r.at)} ago</span></span>${mark(r.status === 'failed' ? ['failed', 'Failed'] : r.status === 'cancelled' ? ['stalled', 'Cancelled'] : r.points?.found === 0 || r.evidence === 'not found' ? ['nothing', 'Found nothing'] : undefined)}</button>`

// What there is to say of a Schedule beside its Questions, with its name where more than one is meant.
const scheduleSays = (s, name) => {
  const t = s.turn,
    say = (x) => x && (name ? `${s.name}: ${x}` : x),
    due =
      s.last === 'running'
        ? 'Asking now'
        : t?.questions && ahead(s) && !s.unread && t.questions.some((q) => comes(s, q))
          ? ''
          : t?.questions && !t.questions.length && !t.refused.length
            ? `No question yet. ${nextSays(s)}`
            : nextSays(s)
  return (
    bad(say(trouble(s))) +
    dim(say(due)) +
    (t?.failed ? bad(say(`The questions are not shown: ${t.failed}.`)) : t ? '' : dim(say('Its questions are not known.'))) +
    dim(t?.more && say(n(t.more, 'more question') + ' not read.'))
  )
}

const asked = (t, h) => {
  const L = t.schedules,
    many = L.length > 1,
    of = (s, k) => (s.turn?.[k] || []).map((q, i) => ({ ...q, i, s })).filter((q) => (q.topic ?? s.name) === t.id),
    // One that is asked again after a failure moves the others, so their times are "about".
    when = (q) => (comes(q.s, q) ? (q.i ? 'about ' : '') + soon(q.at) : ''),
    asked = L.flatMap((s) => of(s, 'questions')),
    name = naming(asked.flatMap((q) => q.title || []))
  return `<div class="hq"><${h} class="hh">Questions</${h}>${L.map((s) => `<button data-sch="${e(s.name)}" aria-label="Edit ${e(s.name)}">Edit${many ? ' ' + e(s.name) : ''}</button>`).join('')}</div>${L.map(
    (s) => scheduleSays(s, many || topicsOf(s).length > 1),
  ).join('')}${asked
    .sort((a, b) => new Date(comes(a.s, a) ? a.at : 8e15) - new Date(comes(b.s, b) ? b.at : 8e15))
    .map(
      (q) =>
        `<div class="li qq"><div><span${tip(q.title || q.file)}>${e(q.title ? name(q.title) : q.file)}</span>${q.why ? `<br><span class="bad">${e(q.why)}</span>` : ''}</div><span class="d">${when(q)}</span></div>`,
    )
    .join('')}${L.flatMap((s) => of(s, 'refused'))
    .map((q) => bad(`${q.file} is not asked: ${q.why}`))
    .join('')}`
}

const answers = (t, h) => {
  const runs = t.answers.filter((r) => r.status === 'running'),
    L = t.answers.filter((r) => r.status !== 'running').sort((a, b) => new Date(b.at) - new Date(a.at)),
    k = 'answers ' + t.key,
    name = naming(L.map((r) => r.title || r.id)),
    runsName = naming(runs.map((r) => r.title || r.id)),
    most = S.more[k] ? L.length : 5
  return `<${h} class="hh">Answers</${h}>${
    runs.length
      ? fold(
          'asking ' + t.key,
          `${runs.length} still running`,
          `<ul class="sum">${runs.map((r) => `<li${tip(r.title || r.id)}>${e(runsName(r.title || r.id))}</li>`).join('')}</ul>`,
        )
      : ''
  }<section id="col-${e(k)}">${L.slice(0, most)
    .map((r) => answerRow(r, name))
    .join('')}</section>${moreOf(k, L.length - most)}`
}

// All that belongs to a Topic, each part only where there is something, under headings of level `h`.
const topicHtml = (t, h) =>
  (t.insights.length ? `<${h} class="hh">Learned</${h}><section>${t.insights.map((x) => insightRow(x, true)).join('')}</section>` : '') +
    (t.note.trim() ? fold('note ' + t.key, 'Note', `<div class="say whole gap">${marked(t.note, true)}</div>`) : '') +
    (t.schedules.length ? asked(t, h) : '') +
    (t.answers.length ? answers(t, h) : '') || none('Nothing is here yet.')

// Its row, whose next time is not known where the Questions of a Schedule of it could not be read.
const topicRow = (t, now) =>
  `<a class="it an" id="topic-${e(t.key)}" href="${e(topicTo(t))}"${t === now ? ' aria-current="true"' : ''}><span><span data-fit="" class="t">${e(t.title)}</span><span class="d">${t.schedules.some((s) => s.turn?.failed) ? 'questions not read' : t.next ? 'next ' + soon(t.next) : t.last ? 'answered ' + dm(t.last) : ''}</span></span>${mark(t.schedules.some(trouble) ? ['failed', 'In trouble'] : undefined)}</a>`

// A Topic beyond the first six of its Project has its row drawn with all the others.
const reach = (T, t) => {
  if (T.some(([, L]) => L.indexOf(t) > 5)) S.more['topics ' + t.project] = true
}

// Six Topics of each Project and those in trouble, or all once more were asked for or the chosen one is among them; then the
// files of its learning that are not used.
const projects = (T, now) => {
  reach(T, now)
  return T.map(([p, L]) => {
    const k = 'topics ' + p,
      shown = L.filter((t, i) => S.more[k] || i < 6 || t.schedules.some(trouble))
    return `<section class="proj"><h2>${whose(p, 'No project')}</h2><section id="col-${e(k)}">${shown
      .map((t) => topicRow(t, now))
      .join('')}</section>${moreOf(k, L.length - shown.length)}${leftOut(p)}</section>`
  }).join('')
}

const leftOut = (p) =>
  (D.learning?.refused || [])
    .filter((x) => x.project === p)
    .map((x) => bad(`${[p, x.file].filter(Boolean).join('/')} is left out: ${x.why}`))
    .join('') +
  (D.learning?.more || [])
    .filter((x) => x.project === p)
    .map((x) => bad(`${n(x.count, 'file')} of ${p}/learning ${x.count === 1 ? 'is' : 'are'} not read.`))
    .join('')

// What is not known of the questions and of the answers, which may be of any Topic.
const untold = () =>
  newer(['host.status', 'research.list']) +
  (D.schedulesUnknown && !lacks('host.status') ? `<p class="d gap">The schedules are not known. ${WHY}</p>` : '') +
  (D.unknown.some((x) => x.startsWith('research.list: ')) ? `<p class="d gap">The answers are not known. ${WHY}</p>` : '') +
  (D.resultsMore ? '<p class="d gap">Older answers of research are not read.</p>' : '')

const research = () => {
  const T = tree(),
    t = topicOf(T)
  if (t && !wide())
    return `<p class="back"><a href="#research">${svg('back')}Research</a></p><h1>${e(t.title)}</h1><div class="cols">${lane('lane-topic-' + t.key, t.title, `<p class="d">${whose(t.project, 'No project')}</p>${said()}${topicHtml(t, 'h2')}${untold()}`)}</div>`
  const top = `<div class="top"><h1>Research</h1>${askable().length ? `<button id="plus" class="round" data-ask="" aria-label="Ask a question" title="Ask a question">${svg('plus')}</button>` : ''}</div>`,
    // Without the Project of a file its line stands by itself.
    rest =
      (T.some(([p]) => !p) ? '' : leftOut('')) +
      projects(T, t) +
      (T.length || untold() ? '' : none('No topic yet.')) +
      untold() +
      keptAside()
  return wide()
    ? `${top}<div class="cols parts">${lane('lane-topics', 'Topics', `${said()}<a class="it an" href="#research"${t ? '' : ' aria-current="true"'}><span><span class="t">Insight and Learning</span></span></a>${rest}`)}${lane(t ? 'lane-topic-' + t.key : 'lane-learned', t ? t.title : 'Insight and Learning', t ? `<h2>${e(t.title)}</h2>${topicHtml(t, 'h3')}` : learned(8), ' pane')}</div>`
    : `${top}<div class="cols">${lane('lane-topics', 'Topics', said() + learned(3) + rest)}</div>`
}
