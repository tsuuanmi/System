// The Changelog as the dashboard last told it: `null` where it has none, nothing before the first answer.
let Log,
  logAsk = 0,
  logTimer

// The release that the Host runs, by its commit, which the Host tells in short.
const runsAt = (L) => L.releases.findIndex((x) => x.commit.slice(0, 7) === D.host.release)
const change = (x, by, name) =>
  `<a class="it new"${x.sentence ? '' : tip(x.title)} href="${e(link(x.url))}"><span${x.sentence ? '' : ' class="t"'}>${e(x.sentence ? bare(x.sentence) : name(x.title))}</span> <span class="st"><span>PR ${e(x.number)}</span>${x.time ? ` <span>${hm(x.time)}${dm(x.time) === dm(by) ? '' : ', ' + dm(x.time)}</span>` : ''}</span></a>`

// The lines of a part, whose times have a day where that is not the day of `by`, and in a fold the changes without one.
const brought = (k, p, by, none0) => {
  const name = naming(p.inside.map((x) => x.title))
  return (
    (p.lines.map((x) => change(x, by, name)).join('') || `<p class="d gap">${p.inside.length ? 'Nothing new for you.' : none0}</p>`) +
    (p.inside.length
      ? fold('inside ' + k, n(p.inside.length, 'change') + ' inside System', p.inside.map((x) => change(x, '', name)).join(''))
      : '')
  )
}

// It stands in the part of the Host, and not at all where the dashboard has none.
const changelog = () => {
  if (Log === null) return ''
  const L = veil({ ...Log, accounts: R.accounts }),
    top = '<h2 id="changelog" tabindex="-1">Changelog</h2>',
    why = L.failed && e(L.failed)
  if (!L.next) return top + (why ? `<p class="bad">GitHub could not be read: ${why}.</p>` : dim('Reading GitHub.'))
  const at = runsAt(L),
    shown = Math.max(at, 0) + 1,
    all = (b, t) => `<p class="d gap"><a href="https://github.com/${e(L.repository)}/commits/${b}">${t}</a></p>`,
    its = (x) => brought(x.number, x, x.time, 'No change is known.')
  return `${top}${why ? `<p class="bad">Not read again: ${why}. This is from ${till(L.at)}.</p>` : ''}<p>${at < 0 ? 'Another version' : 'Release ' + e(L.releases[at].number)} is running.</p><h3>Coming next</h3>${brought('next', L.next, clock(), L.unread ? 'Nothing is known to wait.' : 'Nothing waits.')}${L.releases
    .slice(0, shown)
    .map((x, i) => `<h3>Release ${e(x.number)} <span class="d">${till(x.time)}${i < at ? ', not running yet' : ''}</span></h3>${its(x)}`)
    .join('')}${L.releases.length > shown ? '<h3>Earlier</h3>' : ''}${L.releases
    .slice(shown)
    .map((x) => fold('release ' + x.number, `Release ${e(x.number)} <span class="d">${till(x.time)}</span>`, its(x)))
    .join('')}${
    L.older ? all('main', n(L.older, 'older release')) : ''
  }${L.unread ? all('dev', n(L.unread, 'change') + ' not listed here') : ''}`
}

// The number of the release that runs, or its commit while the Changelog does not tell the number.
const releaseNow = () => (Log?.next && Log.releases[runsAt(Log)]?.number) || D.host.release
