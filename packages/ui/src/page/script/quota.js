const WINDOWS = [
    ['five_hour', '5 h'],
    ['seven_day', 'Week'],
  ],
  OLD = 36e5,
  DEFAULT = 80

// At the ceiling of System by its own reading, also where the Host does not say so yet; and whether it can take work.
const full = (a) => a.ceiling !== undefined && a.windows.some((w) => live(w) && w.used >= a.ceiling),
  able = (a) => ready(a) && !full(a)

// When the shown numbers were read, where they are old or of an Account whose quota is not known.
const dated = (a) => {
  const t = a.windows.find(live)?.readAt
  return t && (a.state === 'blind' || new Date(D.at) - new Date(t) > OLD) ? t : undefined
}

// A window that the row has no column for, and that is fuller than the two it has.
const fuller = (a) => {
  const L = a.windows.filter(live),
    two = L.filter((w) => WINDOWS.some(([k]) => k === w.name))
  return L.filter((w) => !two.includes(w) && two.every((x) => x.used < w.used)).sort((x, y) => y.used - x.used)[0]
}

// A time today, a day at most six days away, else a date.
const again = (t) =>
  dm(t) === dm(clock())
    ? hm(t)
    : Math.abs(new Date(t) - clock()) < 5184e5
      ? z({ weekday: 'short' }).format(new Date(t)) + ' ' + hm(t)
      : dm(t)

// The same, always with the time of day.
const soon = (t) => {
  const day = again(t),
    time = hm(t)
  return day.endsWith(time) ? day : day + ' ' + time
}

// One line: the name with its signs, then its windows, or in their place why there are none. A ceiling that is the Host's own
// default has no mark, and "~" stands before a number that is old.
const quotaRow = (a) => {
  const b = busy(a.ref).length,
    W = a.windows.filter(live),
    old = dated(a),
    ends = expiring(a),
    top = fuller(a),
    pct = (w) => Math.round(w.used) + '%',
    end =
      a.state === 'signed-out'
        ? 'signed out'
        : !ready(a) && a.until && new Date(a.until) > clock()
          ? 'back ' + again(a.until)
          : full(a) || reserve(a)
            ? 'at its ceiling'
            : !ready(a)
              ? (ST[a.state] || cap(a.state)).toLowerCase()
              : W.length || a.windows.length
                ? ''
                : a.state === 'blind'
                  ? 'quota not known'
                  : 'no number'
  return `<button class="q${able(a) ? '' : ' off'}" id="${e('quota-' + a.ref)}" data-acc="${e(a.ref)}"><span class="nm"><span>${e(title(a.ref))}</span>${b ? `<i class="dot"></i><span class="rw">, ${running0(b)}</span>` : ''}${ends ? `<span class="d">reset expires<span class="rw"> ${again(ends)}</span></span>` : ''}${top ? `<span class="d">other ${pct(top)}</span>` : ''}${old && !end ? `<span class="rw">, read ${again(old)}</span>` : ''}</span>${
    end
      ? `<span class="end"><span class="rw">, </span>${end}</span>`
      : WINDOWS.map(([k, h]) => {
          const w = W.find((x) => x.name === k)
          return `<span class="w"><span class="rw">, ${h} </span>${w ? `<span class="meter"><i data-w="${Math.round(w.used)}"></i>${a.ceiling === undefined || a.ceiling === DEFAULT ? '' : `<b data-c="${e(a.ceiling)}"></b>`}</span><span${old ? ' class="d"' : ''}>${old ? '~' : ''}${pct(w)}</span>` : '<span aria-hidden="true">–</span><span class="rw">not known</span>'}</span>`
        }).join('')
  }</button>`
}

const quota = () => {
  const L = D.accounts.filter((a) => COMMAND.test(a.ref)),
    unknown = lacks('worker.list')
      ? newer(['worker.list'])
      : D.accountsUnknown
        ? none(`The quota is not known. ${WHY}`)
        : D.accounts.length
          ? ''
          : none('No account is ready.')
  return `<div class="qh"><h2>Quota</h2>${L.length ? WINDOWS.map(([, h]) => `<span aria-hidden="true">${h}</span>`).join('') : ''}</div>${unknown || [...L.filter(able), ...L.filter((a) => !able(a))].map(quotaRow).join('') + (others().length ? `<button class="q off" id="others" data-others="1"><span>${othersName()}</span><span class="end">${svg('go')}</span></button>` : '')}`
}
