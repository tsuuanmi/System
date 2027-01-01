// Whether a repository is one that the Host lists.
const ours = (r) => D.repositories.some((x) => x.toLowerCase() === r.toLowerCase())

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

// The text, cut at the end of a word: at most `most` letters.
const short = (t, most) =>
  t.length <= most
    ? t
    : t
        .slice(0, most + 1)
        .replace(/[\s,;:]+\S*$/, '')
        .slice(0, most)
        .replace(/[\uD800-\uDBFF]$/, '') + '…'

const askId = (a) => `ask ${a.project} ${a.item} ${a.at}`

// A row of Home that opens something: the dot of its Project, its name and one fact. `whole` is what the name was made from, and `under` a line below it.
const item = (id, data, project, name, fact, whole = name, now = false, under = '') =>
  `<button class="it" id="${e(id)}" data-${data}${tip(whole)}${now ? ' aria-current="true"' : ''}>${rowDot(project)}<span${under && ' class="two"'}><span data-fit="" class="t">${e(name)}</span>${under && `<span class="rec">${e(under)}</span>`}</span>${fact ? `<span class="st">${e(fact)}</span>` : ''}</button>`

// Its fact is how long ago it was asked, and below it stands what is recommended, as much as one line holds.
const askRow = (a, at) => {
  const k = askId(a)
  return item(
    k,
    `wait="${e(k)}"`,
    a.project,
    brief(a.question),
    ago(a.at) + ' ago',
    flat(a.question),
    at?.kind === 'wait' && at.key === k,
    'Recommended: ' + brief(a.recommend),
  )
}

// A pull request whose merge is asked: its title while it is open, and its state where that is another.
const askedPull = (p) => {
  const open = D.pulls.find((x) => x.repository === p.repository && x.number === p.number),
    state = p.unknown ? 'state not known' : p.state === 'open' ? '' : p.state
  return `<div>${open ? `<p>${e(bare(open.title))}</p>` : ''}<p class="d say">${e(p.repository || '')} ${pr(p)} ${e(state || '')}</p></div>`
}

// A question that is opened, in a dialog or beside the list: whose it is, the whole of it and when it was asked, then what is recommended,
// the detail and the pull requests. A line of a list in the detail begins with a dot, and the backticks and `**` of Markdown
// are left out, but not those of a path such as `src/**`.
const askPane = (a) => {
  const say = (t) =>
    prose(
      t.replace(/`|(?<![/*])\*\*(?![/*])/g, ''),
      a.pulls.filter((p) => link(p.url) && p.repository),
    )
  return `${paneHead(whose(a.project), `<span class="say">${say(headOf(a.question))}</span>`, `Asked ${ago(a.at)} ago`)}<div class="note say"><b>Recommended:</b> ${say(a.recommend)}</div>${a.detail ? `<div class="note say">${say(a.detail.replace(/^(\s*)- /gm, '$1• '))}</div>` : ''}${a.pulls.map(askedPull).join('')}<p class="d">You answer in your chat with the Coordinator.</p>`
}
