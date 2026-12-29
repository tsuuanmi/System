// Whether a repository is one that the Host lists or the page may approve in.
const ours = (r) => [D.approve?.repository, ...D.pullsLeft.listed].some((x) => x?.toLowerCase() === r.toLowerCase())

// The address of a pull request, and `owner/name#41` or "PR 41". That of a repository of the Host reads "PR 404": a link in a
// dialog, and text in a row, which is a button. Of the words, those are links that name one of `L`.
const PULL =
  /((?:\b(?:pull request|PR) )?)(https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+))(?![\d…/#]|\?\w)|(?<![\w./#-])([\w.-]+\/[\w.-]+)#(\d+)(?![\d…])|\b(?:pull request|PR) #?(\d+)(?![\d…]|\.\d)/gi

// Any other address that begins with `https://`, in a text that `e` gave, where quotes and the marks of HTML end it.
const LINKS = RegExp(PULL.source + /|(?<![\w+.:/=?%@~-])(https:\/\/(?:&#38;|[^\s&])+)/.source, 'gi'),
  PAIR = { ')': '(', ']': '[', '}': '{' },
  // Without the marks after it: those of a sentence, and a bracket that it did not open. The end of a cut one is not known.
  address = (t) => {
    let u = t
    for (;;) {
      const x = u.at(-1)
      if (x === '…') return ''
      if (u.endsWith('&#38;') || !(PAIR[x] ? u.split(x).length > u.split(PAIR[x]).length : /[.,;:!?*`’”»]/.test(x))) break
      u = u.slice(0, -1)
    }
    return /^https:\/\/[\p{L}\p{N}[]/iu.test(u) ? u : ''
  }

const to = (u, t) => `<a href="${u}">${t}</a>`,
  prose = (t, L = []) =>
    e(anon(t)).replace(LINKS, (all, pre, u, r, c, r1, c1, c2, web) => {
      if (web) {
        const w = address(web)
        return w ? to(w, w) + web.slice(w.length) : web
      }
      if (u) return ours(r) ? to(u, 'PR ' + c) : pre + to(u, u)
      const y = L.find((x) => x.number === +(c1 || c2) && (!r1 || x.repository.toLowerCase() === r1.toLowerCase()))
      return y ? to(`https://github.com/${y.repository}/pull/${y.number}`, all) : all
    }),
  flat = (t) => t.replace(PULL, (all, _, u, r, c) => (u && ours(r) ? 'PR ' + c : all))

// The text, cut at the end of a word: about what two lines of a phone hold, where `fit` cuts it further when they do not.
const short = (t, most = 85) =>
  t.length <= most
    ? t
    : t
        .slice(0, most + 1)
        .replace(/[\s,;:]+\S*$/, '')
        .slice(0, most)
        .replace(/[\uD800-\uDBFF]$/, '') + '…'

// Two that begin alike differ in the rest, and two that are the same in their place.
const askId = (a) => {
  const k = (x) => `ask ${x.project} ${[x.at || x.said, x.recommend, x.rest, x.question || x.note].join(' ')}`,
    nth = D.asked.filter((x) => k(x) === k(a)).indexOf(a)
  return k(a) + (nth > 0 ? ` ${nth + 1}` : '')
}

// A row of Home that opens something: the dot of its Project, its name and one fact. `whole` is what the name was made from.
const item = (id, data, project, name, fact, whole = name, now = false, bad = false) =>
  `<button class="it" id="${e(id)}" data-${data}${tip(whole)}${now ? ' aria-current="true"' : ''}>${dot(project)}<span><span data-fit="" class="t">${e(name)}</span></span>${fact ? `<span class="st${bad ? ' bad' : ''}">${e(fact)}</span>` : ''}</button>`

// The one linked pull request of a question that is nothing else than whether to merge it.
const only = (a) => {
  const says = [a.question || a.note, a.recommend && 'Recommend: ' + a.recommend, a.options, a.rest]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' '),
    y = a.linked?.length === 1 && a.linked[0],
    m =
      !a.cut &&
      y &&
      ours(y.repository) &&
      /^(?:Merge (?!.* be merged)|May (?=.* be merged))(?:PR |pull request |([\w.-]+\/[\w.-]+)#|https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/)(\d+)(?: be merged)?\?(?: Recommend: \p{L}+\.?)?$/u.exec(
        says,
      ),
    r = m && (m[1] || m[2])
  return m && +m[3] === y.number && (!r || r.toLowerCase() === y.repository.toLowerCase()) ? y : undefined
}

// What a row is named after: the question, or else the note from its first word. The server has ended most cut texts with "…" already.
const says0 = (a) => a.question || [a.note, a.rest].filter(Boolean).join(' ') + (a.cut && !(a.rest || a.note).endsWith('…') ? ' …' : ''),
  asks = (a) => {
    const y = only(a)
    return !y ? says0(a) : /^May /.test(says0(a)) ? `May PR ${y.number} be merged?` : `Merge PR ${y.number}?`
  }

// Its fact is what became of its pull requests, where that is known, and else how long ago it was asked.
const askRow = (a, name, at) => {
  const k = askId(a),
    f = rowFate(a)
  return item(
    k,
    `wait="${e(k)}"`,
    a.project,
    name(asks(a)),
    f?.says || ageOf(a),
    flat(says0(a)),
    at?.kind === 'wait' && at.key === k,
    f?.bad,
  )
}

// How long ago it was asked, or else its notes changed; nothing for a date that is no day or is still to come.
const ageOf = (a) => {
  const t = a.at || (!a.said && a.changedAt)
  if (t) return ago(t) + ' ago'
  if (!a.said) return ''
  const day = a.said.slice(0, 10),
    d = new Date(day),
    c = isNaN(d) || d.toISOString().slice(0, 10) !== day ? -1 : Math.floor((clock() - d) / 864e5)
  return c < 0 ? '' : c ? n(c, 'day') + ' ago' : 'today'
}

// The same in a dialog, which says what the age is of, and a date without a time that can be read as it is written.
const askedAt = (a) => {
  const age = ageOf(a)
  return a.at ? 'asked ' + age : a.said ? `asked ${age && age + ', '}on ${a.said}` : age && 'notes changed ' + age
}

// What became of each pull request of a question, and Review of one that may be open.
const reviews = (a) =>
  fates(a)
    .map(([n, f, y]) => {
      const b = !done(f) && a.linked?.includes(y) && review(y, 'q', 'Review PR ' + n, ' class="main"'),
        why = f && fateWhy(f)
      return (
        (f ? `<p class="gap ${wrong(f) ? 'bad' : 'd'}">PR ${n}: ${fateSays(f)}${why ? '. ' + e(why) : ''}</p>` : '') +
        (b ? `<p class="gap">${b}</p>` : '')
      )
    })
    .join('')

const askHtml = (a) => {
  const L = a.linked || [],
    advice = short(a.recommend || '', 200),
    say = (t) => prose(t, L),
    note = (t) => (t ? `<div class="note gap say">${say(t)}</div>` : ''),
    listed = L.map((y) => D.pulls.find((x) => x.repository === y.repository && x.number === y.number)).filter(Boolean),
    [, yes, why = ''] = /^(.*?[^\s.,;:])(?=[.,;:]?$|[.,;:]\s|\s+because\s)([\s\S]*)$/.exec(advice) || [, advice],
    rest =
      (advice === a.recommend ? '' : note(a.recommend)) +
      note(a.rest) +
      (a.cut ? '<p class="d gap">There is more in this Project’s notes than is shown here.</p>' : '')
  return `<h2 class="ask0 say">${say(a.question || a.note)}</h2><p class="d">${[whose(a.project), e(askedAt(a))].filter(Boolean).join(', ')}</p>${listed.map((p) => `<p class="gap">${e(bare(p.title))}</p><p class="d say">${e(p.repository)} ${pr(p)}</p>`).join('')}${yes ? `<p class="gap say"><b>I recommend: ${say(yes)}</b>${say(why)}</p>` : ''}${a.recommendCut ? '<p class="gap">The recommendation was cut; see “Why”.</p>' : ''}${note(a.options)}<div id="fates">${reviews(a)}</div>${rest ? fold('why ' + askId(a), 'Why', rest) : ''}<p class="d gap">You answer in your chat with the Coordinator.</p>`
}

// The same in the pane: its short name and when it was asked, then the question, what is recommended, the rest, and what can be
// pressed. A question that its name says whole is not said again, unless it has an address to press.
const askPane = (a) => {
  const L = a.linked || [],
    say = (t) => prose(t, L),
    note = (t) => (t ? `<div class="note say">${say(t)}</div>` : ''),
    q = a.question || a.note,
    name = naming(D.asked.map(asks))(asks(a)),
    listed = L.map((y) => D.pulls.find((x) => x.repository === y.repository && x.number === y.number)).filter(Boolean)
  return `${paneHead(whose(a.project), name, cap1(askedAt(a)))}${cap1(unmarked(q).trim()) === name && !q.includes('https://') ? '' : note(q)}${a.recommend ? `<div class="note say"><b>Recommended:</b> ${say(a.recommend)}</div>` : ''}${a.recommendCut ? '<p class="d">The recommendation was cut.</p>' : ''}${note(a.options)}${note(a.rest)}${a.cut ? '<p class="d">There is more in this Project’s notes than is shown here.</p>' : ''}${listed.map((p) => `<div><p>${e(bare(p.title))}</p><p class="d say">${e(p.repository)} ${pr(p)}</p></div>`).join('')}<div>${reviews(a)}</div><p class="d">You answer in your chat with the Coordinator.</p>`
}
