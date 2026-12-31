// The directions of research of each Project: the list of the page Research, and the page of a direction or of the Topics of none.

const newest = (a, b) => !a.id - !b.id || b.at - a.at || a.title.localeCompare(b.title)

// What the list shows of these Projects with their Topics, by Project: its directions, each with its Topics (`topics`), then the Topics of none.
// A Topic is of the direction that its outline names, else of one that takes it over. Where that is of a Project that is not
// shown, it stands among those of none.
const RANK = ['approved', 'unknown', 'proposed', 'paused']
const places = () => {
  const every = studied().directions.map((d) => {
      const key = `${d.project}/${d.direction}`
      return {
        ...d,
        key,
        names: d.topics,
        topics: [],
        row: 'direction-' + key,
        to: `#research?direction=${encodeURIComponent(d.project)}/${encodeURIComponent(d.direction)}`,
      }
    }),
    by = new Map(every.map((d) => [d.key, d])),
    lists = new Map()
  for (const d of every) for (const k of d.names) if (!lists.has(k)) lists.set(k, d)
  const P = forest().flatMap(([project, L]) => {
    const own = every
        .filter((d) => d.project === project)
        .sort((a, b) => RANK.indexOf(a.state) - RANK.indexOf(b.state) || order(a.title, b.title)),
      rest = []
    for (const t of L) {
      const d = by.get(`${project}/${t.outline?.direction}`) || lists.get(t.key)
      if (d && mine(d)) d.topics.push(t)
      else rest.push(t)
    }
    if (!mine({ project })) return []
    const some = own.length || (project && unstudied(project, 'research/directions')),
      other = {
        project,
        key: project,
        title: some ? 'Other topics' : 'Topics',
        topics: rest,
        row: 'other-' + project,
        to: `#research?other=${encodeURIComponent(project)}`,
      }
    return [[project, [...own, ...(rest.length ? [other] : [])]]]
  })
  // A direction may have Topics of several Projects, so they are put in order once all are placed.
  for (const d of every) d.topics.sort(newest)
  return P
}

// What the address names of these places: a Topic with the place that has it, or a place alone.
const PLACE = /^#research\?(direction|other)=([^/&]*)(?:\/([^&]*))?$/
const openIn = (P, hash = location.hash) => {
  const L = P.flatMap(([, L]) => L),
    t = topicOf(
      L.map((x) => ['', x.topics]),
      hash,
    ),
    [, kind, project, id] = PLACE.exec(hash) || []
  if (t) return { t, x: L.find((x) => x.topics.includes(t)) }
  try {
    const row = kind && `${kind}-${decodeURIComponent(project)}${kind === 'direction' ? '/' + decodeURIComponent(id ?? '') : ''}`
    return { x: L.find((x) => x.row === row) }
  } catch {
    return {}
  }
}

// Whether a Topic may be missing among these: one whose outline was not read may be of a direction, and one of which nothing was read
// is in no place.
const lacks = (x) => {
  let all
  const known = (project, id) =>
      (all ??= x.direction ? x.topics : forest().flatMap(([, L]) => L)).some((t) => t.key === `${project}/${id}`),
    { refused, more } = studied(),
    may = (f) =>
      !f.project ||
      (f.project === x.project &&
        (['learning', 'research', OUTLINES].includes(f.file) ||
          (f.file.startsWith(OUTLINES + '/') && !known(f.project, f.file.slice(OUTLINES.length + 1, -4))) ||
          (!x.direction && !f.file.includes('/') && !known(f.project, f.file.slice(0, -4)))))
  return (
    refused.some(may) ||
    more.some((f) => f.project === x.project && f.part === OUTLINES) ||
    (!x.direction && ((D.learning?.refused || []).some(may) || (D.learning?.more || []).some((f) => f.project === x.project)))
  )
}
const countOf = (x) => {
  const c = x.topics.length
  if (!lacks(x)) return x.direction ? n(c, 'topic') : c
  return x.direction ? (c ? `${c}+ topics` : 'Topics not known') : c + '+'
}

// The row of a direction, or of the Topics of none, with the sign of what is wrong with one of its Topics.
const placeRow = (x, now) => {
  const wrong = cap1(FAULTS.filter((f) => x.topics.some((t) => faultsOf(t).includes(f))).join(', ')),
    [right, under] = x.direction ? ['', { proposed: 'Proposed', paused: 'Paused' }[x.state] || countOf(x)] : [countOf(x), '']
  return linkRow(x.row, x.to, x.title, now, right, under, wrong)
}

// Each Project with its places; the one that is open beside the list, or whose Topic is, has its Topics below it. Then the files of
// the Project that are not used and that no row stands for.
const projects = (P, { x: at, t } = {}) =>
  P.map(([p, L]) => {
    const topics = P.flatMap(([, L]) => L).flatMap((x) => x.topics),
      lines =
        leftOut((x) => x.project === p && !topics.some((t) => isOf(t, x))) +
        leftOut((x) => x.project === p && !topics.some((t) => x.file === `${OUTLINES}/${t.id}.yml` && t.project === p), studied()),
      rows = L.map(
        (x) =>
          placeRow(x, x === at && !t) +
          (x === at ? `<div class="under">${x.topics.map((one) => topicRow(one, one === t)).join('')}</div>` : ''),
      ).join('')
    return rows || lines ? `<section class="proj"><h2>${whose(p, 'No project')}</h2><section>${rows}</section>${lines}</section>` : ''
  }).join('')

// What stands under the title of a direction, `h` the level of a heading there; of the Topics of none only their rows. Beside the
// list, where these rows stand too, theirs have an ID of their own.
const placeHtml = (x, h) => {
  const rows = x.topics.map((t) => topicRow(t, false, wide() ? 'in-' : '')).join(''),
    unread = x.direction ? unstudied(x.project, OUTLINES) : '',
    said = {
      approved: x.approved ? 'approved ' + dayOf(x.approved) : 'approved',
      proposed: 'proposed',
      paused: 'paused',
      unknown: 'state not known',
    }[x.state]
  return `<p class="d">${dots([whose(x.project, 'No project'), said])}</p>${
    x.direction
      ? `${x.goal ? `<p class="note gap">${asText(x.goal)}</p>` : ''}${headedBy(h, 'Topics', (rows || none(lacks(x) ? 'Not known.' : 'No topic yet.')) + unread)}${
          x.feedback.length
            ? headedBy(
                h,
                'Feedback',
                [...x.feedback]
                  .sort((a, b) => new Date(b.at) - new Date(a.at))
                  .map((f) => factRow(asText(f.text), dayOf(f.at)))
                  .join(''),
              )
            : ''
        }`
      : `<div class="gap">${rows}</div>`
  }`
}
