// The dialog of one pull request: what the dashboard says of it, asked every few seconds while something goes on.
const ANSWER = { merge: 'Can be merged', ask: 'Can be merged if you agree', 'not-yet': 'Cannot be merged yet' }

// The forms of `missing:` that the gate prints, each with what the dialog says of it: short, for a reader who does not know
// the gate, with no hash, no Work and no path. `true`: it may end only when the operator acts.
const CLOSED = /^missing: the pull request is closed$/,
  AGED = 'Its check ran before the newest changes of dev',
  CAUSE = [
    [/^the check `check` did not run on /, 'Tests have not run yet'],
    [/^the check `.*` (is waiting|ended action_required)$/, 'A check waits for a person', true],
    [/^the (check `.*` is |status `.*` is pending$)/, 'Tests are still running'],
    [/^the (check `.*` ended (failure|startup_failure)$|status `.*` is )/, 'Tests failed'],
    [/^the check `.*` ended cancelled$/, 'Tests were cancelled'],
    [/^the check `.*` ended skipped$/, 'Tests were skipped'],
    [/^the check `.*` ended timed_out$/, 'Tests ran out of time'],
    [/^the check `.*` ended /, 'Tests ended without a result'],
    [/^the head conflicts with the newest /, 'It conflicts with the newest dev'],
    [
      /^the head does not hold the newest .*, and no run of `check` that succeeded on it covers the join$/,
      'No tests have passed with the newest dev',
    ],
    [
      /^the head does not hold the newest .*, and which dev the run of `check` tested cannot be told: /,
      'It is not known which dev the tests ran with',
    ],
    [/^the run of `check` tested the join with .*, which is out of date: /, AGED],
    [/^a conversation is open on /, 'A conversation is open', true],
    [/^the review .+ of (this|an earlier) head is still running$/, 'A review is still running'],
    [/^the review .+ is still running, or a repair after it$/, 'Its own review and repairs still go on'],
    [/^no review Work that succeeded has read this pull request$/, 'No finished review yet'],
    [/^the review .+ read \S+, and the commits after it are not all clean merges of /, 'It changed after its last review'],
    [
      /^the review .+?( \(an earlier head\))? does not end with the fixed line, so what it found is not known$/,
      'What a review found is not known',
    ],
    [/^the review .+?( \(an earlier head\))? names \d+ important finding\(s\)$/, 'A review found an important problem'],
    [
      /^\d+ lines outside tests and documents are more than \d+: reviews by two Accounts are needed, /,
      'It is large and needs reviews by two Accounts',
    ],
    [/^reviews of this head by two Accounts are needed, /, 'It needs reviews by two Accounts'],
    [/^a review of this head that names no weakened test is needed: /, 'It needs a review of its tests'],
    [/^a review of this head is needed, whatever the size: /, 'It needs a review, however small it is'],
    [/^a review of this head by version \d+ or later of its Workflow is needed, /, 'It needs a review by the newer review rules'],
    [/^the repair Work \S+ is still running$/, 'A repair is still running'],
    [/^the repair Work \S+ succeeded and has still to push its commit$/, 'A repair is done but not yet pushed'],
    [/^the repair Work \S+ succeeded and its push failed; /, 'A repair is done, and its push failed', true],
  ]

// What is missing and waited for: an approval passes over a check that ran before the newest dev.
const still = (L = []) => L.filter((x) => x.startsWith('missing:') && causeOf(x)?.[1] !== AGED)

// Each of these lines as its cause. While tests run, that they have not run is said by that.
const causes = (L) =>
  L.map((x) => causeOf(x)?.[1] ?? x).filter((x, _, all) => x !== 'Tests have not run yet' || !all.includes('Tests are still running'))

const causeOf = (x) => (x.startsWith('missing: ') ? CAUSE.find(([form]) => form.test(x.slice(9))) : undefined)

// The forms of `ask:`, each with the words that name what it is about and the paths it is about. The lock file and the
// workspace file are named in the words.
const DEPS = { 'pnpm-lock.yaml': 'The lock file pnpm-lock.yaml', 'pnpm-workspace.yaml': 'The workspace file pnpm-workspace.yaml' },
  about = (path, other, rest) => (own(DEPS, path) ? [DEPS[path] + rest] : [other + rest, [path]]),
  ASK = [
    [/^the change touches ([^:]+): (.+)$/, (m) => ['The change touches ' + m[1], m[2].split('; ')]],
    [
      /^(pnpm-lock\.yaml|pnpm-workspace\.yaml): (.+)$/,
      (m) => [
        DEPS[m[1]] + (/^(adds|changes|moves) /.test(m[2]) ? ' ' : ': ') + m[2].replace(/^(moves \S+ of) \. /, '$1 the root package '),
      ],
    ],
    [/^(.+) is added or removed$/, (m) => about(m[1], 'A package file', ' is added or removed')],
    [
      /^(.+) changes its scripts, and an install script may run$/,
      (m) => ['Scripts of a package change, and an install script may run', [m[1]]],
    ],
    [/^(\S+) cannot be read: (.+)$/, (m) => about(m[1], 'A package file', ' cannot be read: ' + m[2])],
    [
      /^(.+) is (binary, so what changed in it cannot be read)$/,
      (m) => (own(DEPS, m[1]) ? [DEPS[m[1]] + ' is ' + m[2]] : ['A binary file changed' + m[2].slice(6), [m[1]]]),
    ],
    [/^a test file is removed: (.+)$/, (m) => ['A test file is removed', [m[1]]]],
    [/^fewer tests are in (.+)$/, (m) => ['Fewer tests', [m[1]]]],
    [/^fewer assertions are in (.+)$/, (m) => ['Fewer assertions', [m[1]]]],
    [/^a test may be skipped or isolated: (.+)$/, (m) => ['A test may be skipped or isolated', [m[1]]]],
    [/^the pull request goes into (.+), not (\S+)$/, (m) => [`It goes into ${m[1]}, not ${m[2]}`]],
  ]

// What a review of this head or an earlier one names: kinds, in the words of the gate's own lines, or how many tests; or none that is known.
const KINDS = {
    credentials: 'logins or credentials',
    permissions: 'permissions',
    'merge-rule': 'the merge rule',
    check: 'the code that runs or contains the Check',
    ci: 'CI or what `pnpm check` runs',
    dependency: 'a dependency',
  },
  SAYS =
    /^ask: the review .+?( \(an earlier head\))? (?:names what the operator is asked about: (.+)|names (\d+) test\(s\) deleted, skipped, loosened or isolated|does not end with the fixed line, so what it found is not known)$/

// Each kind once, and of an earlier head only what no review of this head names. A number does not say which tests, so each head has its own.
const reviewed = (L) => {
  const all = [...new Set(L)]
      .map((x) => SAYS.exec(x))
      .filter(Boolean)
      .map(([, old, kinds, tests]) => ({
        old: !!old,
        kinds: kinds?.split(', ').map((k) => own(KINDS, k) ?? k) || [],
        tests,
        none: !kinds && !tests,
      })),
    of = (old) => [...new Set(all.filter((x) => x.old === old).flatMap((x) => x.kinds))],
    here = of(false)
  return [
    ...[
      ['A', here],
      ['An earlier', of(true).filter((x) => !here.includes(x))],
    ]
      .filter(([, L]) => L.length)
      .map(([who, L]) => `${who} review names what you are asked about: ${L.join(', ')}`),
    ...[false, true].flatMap((old) => {
      const T = all.filter((x) => x.tests && x.old === old),
        k = T.length
      return k
        ? [
            (k > 1
              ? `${k} ${old ? 'earlier ' : ''}reviews name tests`
              : `${old ? 'An earlier' : 'A'} review names ${n(+T[0].tests, 'test')}`) + ' deleted, skipped, loosened or isolated',
          ]
        : []
    }),
    ...(all.some((x) => x.none) ? ['What a review found is not known'] : []),
  ]
}

// What is yours to decide: lines that differ only in their path are one item, and so is what the reviews name. Any other stands whole.
const decisions = (L, num, url) => {
  const items = [],
    same = new Map(),
    read = reviewed(L)
  for (const x of new Set(L)) {
    if (SAYS.test(x)) {
      for (const words of read.splice(0)) items.push([words, undefined, `. Read more in the comment on ${toPull(url, num)}`])
      continue
    }
    const line = x.slice(5)
    let found
    for (const [form, say] of ASK) {
      const m = form.exec(line)
      if (m) {
        found = say(m)
        break
      }
    }
    if (!found) {
      items.push([x])
      continue
    }
    const [words, paths] = found
    if (!paths) {
      items.push([words])
      continue
    }
    let item = same.get(words)
    if (!item) {
      item = [words, []]
      same.set(words, item)
      items.push(item)
    }
    item[1].push(...paths)
  }
  return items
    .map(
      ([words, paths, more = '']) =>
        `<li>${e(words)}${more}${paths ? ` (${n(new Set(paths.map((x) => x.replace(/ \(.*\)$/, ''))).size, 'file')})${fold(`files ${num} ${words}`, 'The files', `<ul>${paths.map((x) => `<li>${e(x)}</li>`).join('')}</ul>`)}` : ''}</li>`,
    )
    .join('')
}

// The lines of the gate by whose turn they are. Nothing is dropped: all of them stand whole in the last fold, and of a pull
// request that is closed they stand only there.
const sides = (L, answer, num, url) => {
  if (L.some((x) => CLOSED.test(x))) return ''
  const waited = still(L),
    asked = L.filter((x) => x.startsWith('ask:')),
    other = L.filter((x) => !/^(missing|ask|met):/.test(x)),
    list = (items) => `<ul>${items}</ul>`,
    whole = (items) => [...new Set(items)].map((x) => `<li>${e(x)}</li>`).join('')
  return (
    (L.some((x) => causeOf(x)?.[1] === AGED) ? `<p>${AGED}.</p>` : '') +
    (waited.length ? `<h3>Still waited for</h3>${list(whole(causes(waited)))}` : '') +
    (asked.length
      ? `<h3>Yours to decide</h3>${answer === 'not-yet' ? '<p class="d">Not now: you decide when the rest is there.</p>' : ''}${list(decisions(asked, num, url))}`
      : '') +
    (other.length ? list(whole(other)) : '')
  )
}

const lines = (L, k, when = '') =>
  L.length ? fold(k, 'The lines as they were given' + when, `<ul>${L.map((x) => `<li>${e(x)}</li>`).join('')}</ul>`) : ''

// One sentence: who acts next. What is missing stands in the list alone.
const sentence = ({ answer, reasons: L }) =>
  answer === 'merge'
    ? 'Nothing is missing: press Approve and merge to merge it.'
    : answer === 'ask'
      ? 'Nothing is missing: if you agree to what is yours to decide, press Approve and merge.'
      : L.some((x) => x.startsWith('missing:')) &&
          L.every((x) => {
            const c = causeOf(x)
            return c ? !c[2] : x.startsWith('ask:')
          })
        ? 'You have nothing to do now.'
        : 'It may wait for you: read the list, then look at the pull request.'
