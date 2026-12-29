// Whether a repository is one that the Host lists or the page may approve in.
const ours = (r) => [D.approve?.repository, ...D.pullsLeft.listed].some((x) => x?.toLowerCase() === r.toLowerCase())

// The address of a pull request, and `owner/name#41` or "PR 41". That of a repository of the Host reads "PR 404": a link in a
// dialog, and text in a row, which is a button. Of the words, those are links that name one of `L`.
const PULL =
  /((?:\b(?:pull request|PR) )?)(https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+))(?![\d…/#]|\?\w)|(?<![\w./#-])([\w.-]+\/[\w.-]+)#(\d+)(?![\d…])|\b(?:pull request|PR) #?(\d+)(?![\d…]|\.\d)/gi

const to = (u, t) => `<a href="${u}">${t}</a>`,
  prose = (t, L = []) =>
    e(anon(t)).replace(PULL, (all, pre, u, r, c, r1, c1, c2) => {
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

// A row that opens something: the dot of its Project, a name of at most two lines, or one line and a second below it, and what goes on. In
// the wide layout all of it is one line, with each of `at` at its right. `whole` is what the name was made from.
const item = (id, data, project, first, second, now, at = [], whole = first) =>
  `<button class="it${now ? ' now' : ''}" id="${e(id)}" data-${data}${tip(whole)}>${dot(project)}<span><span data-fit="" class="t">${e(first)}</span>${second ? `<span class="d">${e(second)}</span>` : ''}</span>${now ? `<span class="st${now.bad ? ' bad' : ''}">${e(now.says)}</span>` : ''}${at
    .filter(Boolean)
    .map((x) => `<span class="st">${e(x)}</span>`)
    .join('')}</button>`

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

// Such a question has the title of its pull request below it. In the wide layout that is in the dialog alone, and the age at the right.
const askRow = (a, name) => {
  const y = !wide() && only(a),
    k = askId(a),
    now = rowFate(a)
  return item(
    k,
    `wait="${e(k)}"`,
    a.project,
    name(asks(a)),
    now?.why || (y && bare(D.pulls.find((x) => x.repository === y.repository && x.number === y.number)?.title)),
    now,
    [wide() && ageOf(a)],
    flat(says0(a)),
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
