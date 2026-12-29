const V = {
  home: () => {
    const L = D.asked.filter((a) => mine(a) && !leaves(a) && !twins(a).length),
      name = naming(L.map(asks)),
      rows = L.map((a) => askRow(a, name)).join('') + out().map(signRow).join('')
    return `<h1>${waits()}</h1><div class="cols home">${lane('lane-waits', 'For you', sign() + sec(rows + faults()))}${lane('lane-quota', 'Quota', `<section id="quota" tabindex="-1">${quota()}</section>`)}</div>`
  },
  tasks: () => {
    const t = stand()
    return `<h1>Tasks</h1><div class="cols${t ? ' two' : ''}">${lane('lane-tasks', 'Tasks', tasks(chosen()).whole)}${t ? lane(`lane-task-${t.project}/${t.id}`, 'The chosen task', taskHtml(t), ' pane') : ''}</div>`
  },
  research,
  changelog,
  system: () => {
    const [says, trouble] = well(),
      L = looks(),
      some = unreadParts().length,
      { count: cut, atLeast, repositories } = D.pullsLeft,
      all = D.pulls.length + cut,
      open = atLeast || repositories || D.pullsUnknown,
      name = naming(D.pulls.map((p) => p.title)),
      fails = D.pulls.filter((p) => p.checks === 'failing').length,
      ran = D.ended.succeeded + D.ended.failed + D.ended.notPublished,
      parts = [
        ...(some
          ? [
              part(
                'unread',
                '<span class="rw">To check: </span>Not read',
                n(some, 'part'),
                `<p class="d">${L.length || !D.host.ready ? 'More may need a look' : 'It is not known whether System is well'}.</p>${newer(Object.keys(OPS))}${D.unknown.map((x) => `<p class="bad">${e(line0(x))}</p>`).join('')}${gaps()
                  .map((x) => `<p class="bad">Not read: ${e(x)}.</p>`)
                  .join(
                    '',
                  )}${D.namesFailed ? `<p class="bad">The names could not be read: ${e(D.namesFailed)}.</p>` : ''}${D.approve?.trouble ? `<p class="bad">${e(D.approve.trouble)}</p>` : ''}`,
              ),
            ]
          : []),
        [logRow(), ''],
        part(
          'pulls',
          'Open pull requests',
          (fails ? `${fails}${cut || open ? '+' : ''} failing · ` : '') + (open ? (all ? all + '+' : 'not known') : all),
          (D.pulls.length
            ? box(
                D.pulls
                  .map((p) => {
                    const f = fateAt(p),
                      why = f && fateWhy(f)
                    return `<div class="li"><div>${pr(p)} <span${tip(p.title)}>${e(name(p.title))}</span>${why ? `<br><span class="${wrong(f) ? 'bad' : 'd'}">${e(why)}</span>` : ''}</div><span class="${p.checks === 'failing' ? 'bad' : 'd'}">${p.draft ? 'Draft, ' : ''}${e(CI[p.checks] || p.checks)}${p.checks === 'passed' && !p.busy && !f ? ', waits for its merge' : ''}</span>${review(p, 'h')}</div>`
                  })
                  .join(''),
              )
            : cut || open
              ? ''
              : none('None.')) +
            pullsLeft() +
            byNumber(),
          fails,
        ),
        part(
          'host',
          'Host',
          `${D.host.ready ? 'Ready' : 'Not ready'} · ${D.host.release}`,
          `<div class="wrap">${D.host.ready ? 'Ready' : '<span class="bad">Not ready</span>'}, release ${e(D.host.release)}${D.host.problems.map((x) => `<br><span class="bad">${e(x)}</span>`).join('')}</div>`,
          !D.host.ready,
        ),
        part(
          'failed',
          ...(wide()
            ? [`Works, ${lasts(new Date(D.at) - new Date(D.ended.since))}`, `${D.ended.failed} of ${ran} failed`]
            : ['Failed Works', D.failures.all]),
          `<p class="d">Since ${till(D.ended.since)}: ${D.ended.succeeded} succeeded, ${D.ended.failed} failed, ${D.ended.notPublished} not published.</p>${counts()}<div id="col-failed">${failures()}</div><h3 class="gap">Most common reasons</h3>${D.ended.reasons.length ? box(D.ended.reasons.map((f) => `<div class="li"><div class="d">${e(f.reason)}${f.full ? fold(`reason ${f.full}`, 'The whole reason', `<div class="note">${e(f.full)}</div>`) : ''}</div><span class="tag">${n(f.count, 'time')}</span></div>`).join('')) : none(D.ended.failed || D.ended.notPublished ? 'No reason came twice.' : 'None.')}`,
        ),
      ],
      rows = L.map(lookRow).join(''),
      end =
        D.accounts.length || hide
          ? `<p class="end2"><button data-hide="1" role="switch" aria-checked="${hide}">Hide emails</button></p>`
          : ''
    return `<h1${trouble ? ' class="ill"' : ''}>${says || 'System is well'}</h1><div class="cols${wide() ? ' parts' : ''}">${wide() ? lane('lane-system', 'How System is', rows + parts.map((x) => x[0]).join('') + end) + lane('lane-' + shownPart(), 'What is open', parts.map((x) => x[1]).join(''), ' pane') : lane('lane-system', 'How System is', rows + parts.flat().join('') + end)}</div>`
  },
}

const pullsLeft = () => {
  const { count: c, atLeast, repositories: r } = D.pullsLeft,
    say = (t) => `<p class="d gap">${t}</p>`
  return (
    (c
      ? say(`${atLeast ? 'At least ' : ''}${c} more open pull requests not shown.`)
      : atLeast && !r
        ? say('More open pull requests are not shown.')
        : '') +
    (r ? say(`The open pull requests of ${r} more ${r === 1 ? 'repository' : 'repositories'} are not shown.`) : '') +
    (D.pullsUnknown
      ? say(`The open pull requests of ${D.pullsUnknown} ${D.pullsUnknown === 1 ? 'repository' : 'repositories'} are not known.`)
      : '')
  )
}

// A number reaches an open pull request that the list left out, where the page may approve in its repository.
const byNumber = () => {
  const at = D.approve?.repository.toLowerCase(),
    is = (x) => x.toLowerCase() === at,
    { cut, listed, repositories } = D.pullsLeft
  return at && (cut.some(is) || (repositories && !listed.some(is)))
    ? `<p class="field"><label for="num">Review a pull request of ${e(D.approve.repository)} by its number</label></p><p class="row"><input id="num" inputmode="numeric" autocomplete="off" value="${e(S.num)}"><button id="bynum" data-bynum="1">Review</button></p><p id="numwhy" class="bad" role="alert">${e(S.numWhy)}</p>`
    : ''
}

// Three addresses name a part of a page, and become the address of that page: the Accounts are the quota of Home, and a
// Project is chosen for every page, on Tasks.
const settle = () => {
  const [v, rest = ''] = location.hash.slice(1).split(/(?=\?)/),
    p = /^project-(.*)$/.exec(v)?.[1]
  let to = own({ health: 'system', accounts: 'home' }, v)
  if (v === 'accounts') want = 'quota'
  if (p)
    try {
      S.project = decodeURIComponent(p)
      to = 'tasks'
    } catch {}
  if (to) history.replaceState(history.state, '', `#${to}${rest}`)
}
