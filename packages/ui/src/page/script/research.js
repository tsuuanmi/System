// What the answers taught, of every Topic, the newest first. A press opens one with the note of its Topic.
const insights = () =>
    ofBy(D.learning.topics)
      .flatMap((t) => t.insights.map((x, i) => ({ ...x, topic: t, key: `${t.project}/${t.topic}/${i}` })))
      .sort((a, b) => b.since.localeCompare(a.since)),
  dayOf = (d) => dm(d + 'T12:00')

const learned = () => {
  if (!D.learning) return ''
  const L = insights(),
    most = S.more.insights ? L.length : 5,
    out = ofBy(D.learning.refused),
    cut = ofBy(D.learning.more || [])
  return `<h2>Insight and Learning</h2><section id="col-insights">${
    L.slice(0, most)
      .map(
        (x) =>
          `<button class="it an" id="insight-${e(x.key)}" data-insight="${e(x.key)}"><span><span data-fit="" class="t">${e(bare(x.learned))}</span><span class="d two"><span>${e(x.topic.title)}</span><span> · ${dayOf(x.since)}</span></span></span>${svg('go')}</button>`,
      )
      .join('') || (out.length || cut.length ? '' : none('Nothing was learned yet.'))
  }${L.length > most ? `<p class="gap"><button data-more="insights">Show ${L.length - most} more</button></p>` : ''}</section>${out.map((x) => bad(`${[x.project, x.file].filter(Boolean).join('/')} is left out: ${x.why}`)).join('')}${cut.map((x) => bad(`${n(x.count, 'file')} of ${x.project}/learning ${x.count === 1 ? 'is' : 'are'} not read.`)).join('')}`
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

// An answer: its title, then its Project and when it was asked, with a sign where it failed, was cancelled or found nothing.
const answerRow = (r) =>
  `<button class="it an" id="answer-${e(r.id)}" data-answer="${e(r.id)}"><span><span data-fit="" class="t">${e(bare(r.title || r.id))}</span><span class="d">${e([r.project, ago(r.at) + ' ago'].filter(Boolean).join(' · '))}</span></span>${mark(r.status === 'failed' ? ['failed', 'Failed'] : r.status === 'cancelled' ? ['stalled', 'Cancelled'] : r.points?.found === 0 || r.evidence === 'not found' ? ['nothing', 'Found nothing'] : undefined)}${svg('go')}</button>`

const answers = () => {
  if (lacks('research.list')) return newer(['research.list'])
  if (D.unknown.some((x) => x.startsWith('research.list: '))) return none(`The answers are not known. ${WHY}`)
  const all = ofBy(D.results),
    runs = all.filter((r) => r.status === 'running'),
    L = all.filter((r) => r.status !== 'running'),
    most = S.more.answers ? L.length : 10
  return (
    (runs.length
      ? fold(
          'asking',
          `${runs.length} still running`,
          `<ul class="sum">${runs.map((r) => `<li>${e(bare(r.title || r.id))}</li>`).join('')}</ul>`,
        )
      : '') +
    `<section id="col-answers">${L.slice(0, most).map(answerRow).join('') || none('No answer yet.')}${L.length > most ? `<p class="gap"><button data-more="answers">Show ${L.length - most} more</button></p>` : ''}</section>${D.resultsMore ? '<p class="d gap">Older answers of research are not read.</p>' : ''}`
  )
}
