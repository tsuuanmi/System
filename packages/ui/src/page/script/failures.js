// The Works of the period that the counts hold and the list does not, failed and unpublished.
const unlisted = () =>
  [
    [D.failures.left.failed, 'failed'],
    [D.failures.left.notPublished, 'unpublished'],
  ]
    .map(([c, word]) => c > 0 && n(c, word + ' Work'))
    .filter(Boolean)
    .join(' and ')

const became = { succeeded: 'succeeded later', repaired: 'repaired later', done: 'its task is done', running: 'running again' }
const failedRow = (name) => (b) =>
  `<button class="acc" data-work="${e(b.id)}"${tip(b.title || b.id)}><span>${dot(b.project)}${e(name(b.title || b.id))}<br><span class="d">${b.status === 'failed' ? 'Failed' : 'Not published'}${b.works.length > 1 ? ` ${b.works.length} times` : ''} · ${e([!b.project && 'No project', b.at ? 'began ' + till(b.at) : b.endedAt && `ended ${ago(b.endedAt)} ago`, own(became, b.later)].filter(Boolean).join(', '))}</span>${b.reason ? `<br><span class="d">${e(because(b.reason))}</span>` : ''}</span></button>`

// Where what came later is not known, the rows stand under no heading that says it.
const failures = () => {
  const all = D.failures.rows,
    L = all.slice(0, S.more.failed ? all.length : 20),
    c = unlisted(),
    row = failedRow(naming(L.map((b) => b.title || b.id))),
    part = (h, rows) => (rows.length ? `<h3 class="gap">${h}</h3>${box(rows.map(row).join(''))}` : '')
  return (
    (!L.length
      ? c
        ? ''
        : none('None.')
      : D.failures.open === undefined
        ? box(L.map(row).join(''))
        : [
            ['Not succeeded since', (b) => b.status === 'failed' && !b.unsure],
            ['Not known whether succeeded since', (b) => b.status === 'failed' && b.unsure],
            ['Succeeded, not published', (b) => b.status !== 'failed'],
          ]
            .map(([h, is]) =>
              part(
                h,
                L.filter((b) => !SETTLED.includes(b.later) && is(b)),
              ),
            )
            .join('') +
          part(
            'Settled since',
            L.filter((b) => SETTLED.includes(b.later)),
          )) +
    (all.length > L.length ? `<p class="gap"><button data-more="failed">Show ${all.length - L.length} more</button></p>` : '') +
    (c ? `<p class="d gap">${c} not listed.</p>` : '')
  )
}

// A line of the part of what was not read begins with the operation that failed: it is named as the page names it.
const line0 = (x) =>
  x.replace(
    /^(host\.status|worker\.list|research\.list|work\.list|work\.show|todo\.list)(?: ([^:,]+))?/,
    (_, op, of) => cap1(OPS[op]) + (of ? ` (${D.running.find((r) => r.id === of)?.title || of})` : ''),
  )
