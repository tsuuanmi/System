// The Changelog as the dashboard last told it: `null` where it has none, nothing before the first answer.
let Log,
  logAsk = 0,
  logTimer

// The release that the Host runs, by its commit, which System shows in short.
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

const changelog = () => {
  const L = veil({ ...Log, accounts: R.accounts }),
    top = '<p class="back"><a href="#system">' + svg('back') + 'System</a></p><h1>Changelog</h1>',
    why = L.failed && e(L.failed),
    filled = (h) => `${top}<div class="cols">${lane('lane-changelog', 'Changelog', h)}</div>`
  if (!L.next) return filled(why ? `<p class="bad">GitHub could not be read: ${why}.</p>` : dim('Reading GitHub.'))
  const at = runsAt(L),
    shown = Math.max(at, 0) + 1,
    all = (b, t) => `<p class="d gap"><a href="https://github.com/${e(L.repository)}/commits/${b}">${t}</a></p>`,
    its = (x) => brought(x.number, x, x.time, 'No change is known.')
  return filled(
    `${why ? `<p class="bad">Not read again: ${why}. This is from ${till(L.at)}.</p>` : ''}<p>${at < 0 ? 'Another version' : 'Release ' + e(L.releases[at].number)} is running.</p><h2>Coming next</h2>${brought('next', L.next, clock(), L.unread ? 'Nothing is known to wait.' : 'Nothing waits.')}${L.releases
      .slice(0, shown)
      .map((x, i) => `<h2>Release ${e(x.number)} <span class="d">${till(x.time)}${i < at ? ', not running yet' : ''}</span></h2>${its(x)}`)
      .join('')}${L.releases.length > shown ? '<h2>Earlier</h2>' : ''}${L.releases
      .slice(shown)
      .map((x) => fold('release ' + x.number, `Release ${e(x.number)} <span class="d">${till(x.time)}</span>`, its(x)))
      .join('')}${
      L.older ? all('main', n(L.older, 'older release')) : ''
    }${L.unread ? all('dev', n(L.unread, 'change') + ' not listed here') : ''}`,
  )
}

// Its row on System, which says nothing of a failure, nor that nothing comes next where a change was not read.
const logRow = () => {
  if (!Log?.repository) return ''
  const x = Log.next && Log.releases[runsAt(Log)],
    c = Log.next && Log.next.lines.length + Log.next.inside.length
  return `<h2 class="part"><a class="it" id="changes" href="#changelog"><span class="t">${x ? 'Release ' + e(x.number) : 'Changelog'}</span> <span class="st">${c || (c === 0 && !Log.unread) ? c + ' next' : ''}</span></a></h2>`
}
