// The outline of a Topic, a few points to answer, and what came of its report: the files of `research/` as the page is given them.
const NO_RESEARCH = { directions: [], outlines: [], results: [], left: [], refused: [], more: [] },
  studied = () => D.learning?.research || NO_RESEARCH

// Why a part of `research/` of a Project was not read, `of` one Topic where it is named, or may not have been: nothing where it was.
const unstudied = (project, part, of) =>
  leftOut(
    (x) =>
      !x.project ||
      (x.project === project &&
        (x.part
          ? x.part === part
          : ['research', part].includes(x.file) || (of === undefined ? x.file.startsWith(part + '/') : x.file === `${part}/${of}.yml`))),
    studied(),
  )

const OUTLINES = 'research/topics',
  // Why the outline of a Topic is not known, and whether it was left out itself, which its row says.
  unlined = (t) => (t.outline || !t.project || !t.id ? '' : unstudied(t.project, OUTLINES, t.id)),
  badOutline = (t) => studied().refused.some((x) => x.project === t.project && x.file === `${OUTLINES}/${t.id}.yml`)

// How far an outline is: how many of its points have each state.
const POINTS = { answered: 'answered', partly: 'partly', open: 'open', 'not-found': 'not found', unknown: 'not known' }
const farOf = (o) =>
  Object.entries(POINTS)
    .map(([k, word]) => [o.points.filter((p) => p.state === k).length, word])
    .filter(([c]) => c)
    .map(([c, word]) => `${c} ${word}`)
    .join(', ') || 'No points yet'

// A line of words with a small fact at its right.
const factRow = (html, fact) => `<div class="li qq fact"><div>${html}</div><span class="d">${fact}</span></div>`
const asText = (t) => e(anon(t))

const provenSays = (level) => (level ? `evidence ${level === 'unknown' ? 'not known' : level}` : '')

// The point `i` of the outline of a Topic with its state. One with an answer opens to it.
const pointRow = (t, p, i) => {
  const word = cap1(POINTS[p.state]),
    k = e(`${t.key}/${i}`)
  return p.answer
    ? `<button class="it full" id="point-${k}" data-point="${k}"><span><span class="t">${asText(p.ask)}</span></span><span class="st">${word}</span></button>`
    : factRow(asText(p.ask), word)
}

// The points, then the changes to the outline.
const outlineHtml = (t, h) => {
  const o = t.outline,
    unread = unlined(t)
  if (!o) return unread && headedBy(h, 'Outline', none('Not known.') + unread)
  return (
    headedBy(h, 'Outline', o.points.map((p, i) => pointRow(t, p, i)).join('') || none('No points yet.')) +
    (o.amendments.length
      ? headedBy(
          below(h),
          'Changes',
          o.amendments.map((a) => factRow(`${asText(a.what)}<p class="d">${asText(a.why)}</p>`, dayOf(a.at))).join(''),
        )
      : '')
  )
}

// A point that was pressed: what is known of it.
const pointHtml = (k) => {
  const at = k.lastIndexOf('/'),
    t = forest()
      .flatMap(([, L]) => L)
      .find((x) => x.key === k.slice(0, at)),
    p = t.outline.points[k.slice(at + 1)],
    listed = (L) => `<ul class="sum">${L.map((x) => `<li>${x}</li>`).join('')}</ul>`
  return `<h2>${asText(p.ask)}</h2><p class="d">${e([t.title, t.project, cap1(POINTS[p.state])].join(' · '))}</p>${[
    ['Answer', asText(p.answer)],
    [
      'Evidence',
      (p.level || p.whyLevel.length) && cap1(p.level && p.level !== 'unknown' ? p.level : 'not known') + listed(p.whyLevel.map(asText)),
    ],
    ['Missing', asText(p.missing)],
    ['Sources', p.sources.length && listed(p.sources.filter(link).map((x) => `<a href="${e(x)}"${tip(x)}>${e(siteOf(x))}</a>`))],
  ]
    .map(([name, html]) => (html ? `<div class="note say gap"><b>${name}:</b> ${html}</div>` : ''))
    .join('')}`
}

// These results in the order in which the page that is open first showed them, what came since below them, so that nothing moves under
// a finger. `S.kept` holds that order until the page is left.
const keptAs = (r) => `${r.project}/${r.topic}/${r.id ?? '#' + r.what}`,
  isKept = (r) => !!S.kept?.includes(keptAs(r)),
  inPlace = (L) => {
    const at = (r) => S.kept.indexOf(keptAs(r)),
      now = [...L.filter(isKept).sort((a, b) => at(a) - at(b)), ...L.filter((r) => !isKept(r))]
    S.kept = [...new Set([...(S.kept || []), ...now.map(keptAs)])]
    return now
  }

// What a result says of itself, with its state at the right; without `what` where that is the title above this.
const resultSays = (r, what = true) =>
  factRow(
    `<p class="d">${[r.kind === 'unknown' ? 'Kind not known' : cap1(r.kind), provenSays(r.level)].filter(Boolean).join(', ')}</p>${what ? `<p><b>${asText(r.what)}</b></p>` : ''}${r.why ? `<p>${asText(r.why)}</p>` : ''}${r.measure ? `<p class="d">${asText(r.measure)}</p>` : ''}`,
    isSent(resultKey(r)) ? `<span role="status">${SENDING}</span>` : r.state === 'proposed' ? '' : stateSays(r),
  )

// A result with its answers, and `t` its Topic where the page is not that of the Topic.
const resultHtml = (r, t) =>
  `<div class="came"${r.id ? ` tabindex="-1" id="result-${e(resultKey(r))}"` : ''}>${
    t
      ? `<p class="tp"><a class="near it"${r.id ? ` id="from-${e(resultKey(r))}"` : ''} href="${e(topicTo(t))}"><span class="t">${e(bare(t.title))}</span></a></p>`
      : ''
  }${resultSays(r)}${resultButtons(r)}</div>`

// The results of these Topics that wait, then their proposed insights, which wait for nobody, and those answered since the page was opened.
const LEVELS = ['high', 'moderate', 'low', 'very low'],
  // The best evidence first, an insight last.
  rankOf = (r) => (r.kind === 'insight' ? 10 : 0) + (LEVELS.indexOf(r.level) + 1 || 9),
  standsForYou = (r) => waitsNow(r) || (r.kind === 'insight' && r.state === 'proposed'),
  forYou = (L) => {
    const all = L.flatMap((t) => t.results.map((r) => ({ ...r, t }))).filter((r) => standsForYou(r) || isKept(r))
    return inPlace(all.sort((a, b) => rankOf(a) - rankOf(b)))
      .map((r) => resultHtml(r, r.t))
      .join('')
  }

// What came of the report of a Topic, first what waits or is still proposed, also an insight; then why some of it, or of what was
// answered, is not known. Nothing where there is none.
const resultsHtml = (t) => {
  if (!t.id) return ''
  const first = (r) => waitsNow(r) || r.state === 'proposed',
    L = inPlace([...t.results.filter(first), ...t.results.filter((r) => !first(r))])
      .map((r) => resultHtml(r))
      .join(''),
    left = unstudied(t.project, 'research/outcomes.yml'),
    presses = leftOut((x) => x.project === t.project && /^research\/inbox(\/|$)/.test(x.file), { refused: studied().refused })
  return (L || (left && none('Not known.'))) + left + presses
}
