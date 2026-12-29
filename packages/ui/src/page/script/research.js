// What the answers taught, of every Topic, the newest first. A press opens one with the note of its Topic.
const insights = () =>
    (D.learning?.topics || [])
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

// The Schedules kept aside whose Questions count for the place of an answer: those whose name no other has.
const setAside = (used) => (D.settings?.aside || []).filter((x) => !used.some((s) => s.name === x.name))

// The Topic of an answer: the one whose file names its Work, else that of the Question that a Schedule holds, else what the Host
// says, unless that is a Schedule whose Questions have Topics of their own. One that is kept aside counts too.
const placer = (used) => {
  const schedules = [...setAside(used).map((x) => ({ name: x.name, project: x.project || '', turn: x })), ...used],
    named = new Map((D.learning?.topics || []).flatMap((t) => (t.answers || []).map((id) => [id, [t.project, t.topic]]))),
    asked = new Map(
      schedules.flatMap((s) => (s.turn?.questions || []).map((q) => [JSON.stringify([s.project, q.title]), q.topic ?? s.name])),
    ),
    split = new Set(schedules.filter((s) => s.turn?.split || topicsOf(s).some((t) => t !== s.name)).map((s) => s.name))
  return (r) => {
    const project = r.project || ''
    return (
      named.get(r.id) || [
        project,
        (r.project && r.title && asked.get(JSON.stringify([project, r.title]))) || (split.has(r.topic) ? '' : r.topic || ''),
      ]
    )
  }
}

const comes = (s, q) => !s.unread && q.at && new Date(q.at) >= clock()

// The times at which a Schedule asks a Question of a Topic, as far as they are to come. Without the time of any Question that of
// the Schedule stands for its one Topic, unless the Host refuses what comes first.
const nextOf = (s, id) => {
  const L = s.turn?.questions || [],
    known = L.filter((q) => comes(s, q))
  return known.length || L[0]?.why || topicsOf(s).length > 1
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
const insightRow = (x, full, named) =>
  `<button class="it an${full ? ' full' : ''}" id="insight-${e(x.key)}" data-insight="${e(x.key)}"><span><span ${full ? '' : 'data-fit="" '}class="t">${e(bare(x.learned))}</span>${named ? `<span class="d two"><span>${e(x.topic.title)}</span><span> · ${dayOf(x.since)}</span></span>` : `<span class="d">${dayOf(x.since)}</span>`}</span>${svg('go')}</button>`

const learned = (count) => {
  const L = insights(),
    most = S.more.insights ? L.length : count
  return `<h2>Insight and Learning</h2>${
    !D.learning
      ? none('What was learned is not known: this page does not read it.')
      : `<section id="col-insights">${
          L.slice(0, most)
            .map((x) => insightRow(x, wide(), true))
            .join('') || none('Nothing was learned yet.')
        }</section>${moreOf('insights', L.length - most)}`
  }`
}

const insightHtml = (x) =>
  `<h2>${e(bare(x.learned))}</h2><p class="d">${e([x.topic.title, x.topic.project, dayOf(x.since)].join(' · '))}</p>${[
    ['Why', e(x.why)],
    ['What to do', x.do && e(x.do)],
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
const answerRow = (r) =>
  `<button class="it an" id="answer-${e(r.id)}" data-answer="${e(r.id)}"><span><span data-fit="" class="t">${e(bare(r.title || r.id))}</span><span class="d">${ago(r.at)} ago</span></span>${mark(r.status === 'failed' ? ['failed', 'Failed'] : r.status === 'cancelled' ? ['stalled', 'Cancelled'] : r.points?.found === 0 || r.evidence === 'not found' ? ['nothing', 'Found nothing'] : undefined)}${svg('go')}</button>`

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
    when = (q) => (comes(q.s, q) ? (q.i ? 'about ' : '') + soon(q.at) : '')
  return `<div class="hq"><${h} class="hh">Questions</${h}>${L.map((s) => `<button data-sch="${e(s.name)}" aria-label="Edit ${e(s.name)}">Edit${many ? ' ' + e(s.name) : ''}</button>`).join('')}</div>${L.map(
    (s) => scheduleSays(s, many || topicsOf(s).length > 1),
  ).join('')}${L.flatMap((s) => of(s, 'questions'))
    .sort((a, b) => new Date(comes(a.s, a) ? a.at : 8e15) - new Date(comes(b.s, b) ? b.at : 8e15))
    .map(
      (q) =>
        `<div class="li qq"><div>${e(q.title || q.file)}${q.why ? `<br><span class="bad">${e(q.why)}</span>` : ''}</div><span class="d">${when(q)}</span></div>`,
    )
    .join('')}${L.flatMap((s) => of(s, 'refused'))
    .map((q) => bad(`${q.file} is not asked: ${q.why}`))
    .join('')}`
}

const answers = (t, h) => {
  const runs = t.answers.filter((r) => r.status === 'running'),
    L = t.answers.filter((r) => r.status !== 'running').sort((a, b) => new Date(b.at) - new Date(a.at)),
    k = 'answers ' + t.key,
    most = S.more[k] ? L.length : 5
  return `<${h} class="hh">Answers</${h}>${
    runs.length
      ? fold(
          'asking ' + t.key,
          `${runs.length} still running`,
          `<ul class="sum">${runs.map((r) => `<li>${e(bare(r.title || r.id))}</li>`).join('')}</ul>`,
        )
      : ''
  }<section id="col-${e(k)}">${L.slice(0, most).map(answerRow).join('')}</section>${moreOf(k, L.length - most)}`
}

// All that belongs to a Topic, each part only where there is something, under headings of level `h`.
const topicHtml = (t, h) =>
  (t.insights.length ? `<${h} class="hh">Learned</${h}><section>${t.insights.map((x) => insightRow(x, true)).join('')}</section>` : '') +
    (t.note.trim() ? fold('note ' + t.key, 'Note', `<div class="say whole gap">${marked(t.note, true)}</div>`) : '') +
    (t.schedules.length ? asked(t, h) : '') +
    (t.answers.length ? answers(t, h) : '') || none('Nothing is here yet.')

const topicRow = (t, now) =>
  `<a class="it an" id="topic-${e(t.key)}" href="${e(topicTo(t))}"${t === now ? ' aria-current="true"' : ''}><span><span data-fit="" class="t">${e(t.title)}</span><span class="d">${t.next ? 'next ' + soon(t.next) : t.last ? 'answered ' + dm(t.last) : ''}</span></span>${mark(t.schedules.some(trouble) ? ['failed', 'In trouble'] : undefined)}${svg('go')}</a>`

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
    return `<section class="proj"><h2>${e(p || 'No project')}</h2><section id="col-${e(k)}">${shown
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

// The Questions of a Schedule kept aside that are not known, which leaves the place of their answers open. In use it says so at its Topics.
const unplaced = (project) =>
  setAside(plans())
    .filter((x) => project === undefined || (x.project || '') === project)
    .map((x) => {
      const c = (x.more || 0) + (x.questions || []).filter((q) => !q.title).length,
        of = `of ${x.name} (${x.as})`
      return x.failed
        ? bad(`The questions ${of} are not read: ${x.failed}. An answer to one may stand under another topic.`)
        : c
          ? bad(
              `${n(c, 'question')} ${of} ${c === 1 ? 'is' : 'are'} not read, so an answer to ${c === 1 ? 'it' : 'one'} may stand under another topic.`,
            )
          : ''
    })
    .join('')

// What is not known of the questions and of the answers, which may be of any Topic, or of any of the Project.
const untold = (project) =>
  unplaced(project) +
  newer(['host.status', 'research.list']) +
  (D.schedulesUnknown && !lacks('host.status') ? `<p class="d gap">The schedules are not known. ${WHY}</p>` : '') +
  (D.unknown.some((x) => x.startsWith('research.list: ')) ? `<p class="d gap">The answers are not known. ${WHY}</p>` : '') +
  (D.resultsMore ? '<p class="d gap">Older answers of research are not read.</p>' : '')

const research = () => {
  const T = tree(),
    t = topicOf(T)
  if (t && !wide())
    return `<p class="back"><a href="#research">${svg('back')}Research</a></p><h1>${e(t.title)}</h1><p class="d">${e(t.project || 'No project')}</p>${said()}<div class="one">${topicHtml(t, 'h2')}${untold(t.project)}</div>`
  const top = `<div class="top"><h1>Research</h1>${askable().length ? `<button id="plus" class="round" data-ask="" aria-label="Ask a question" title="Ask a question">${svg('plus')}</button>` : ''}</div>${said()}`,
    // Without the Project of a file its line stands by itself.
    rest =
      (T.some(([p]) => !p) ? '' : leftOut('')) +
      projects(T, t) +
      (T.length || untold() ? '' : none('No topic yet.')) +
      untold() +
      keptAside()
  return wide()
    ? `${top}<div class="one parts"><div><a class="it an" href="#research"${t ? '' : ' aria-current="true"'}><span><span class="t">Insight and Learning</span></span>${svg('go')}</a>${rest}</div><div class="pane">${t ? `<h2>${e(t.title)}</h2>${topicHtml(t, 'h3')}` : learned(8)}</div></div>`
    : `${top}<div class="one">${learned(3)}${rest}</div>`
}
