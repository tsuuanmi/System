// What `status` left out may be of any Project, so then none is not said.
const left = () => (D.runningLeft ? `<p class="d gap">${n(D.runningLeft, 'running Work')} not shown.</p>` : '')

// The Accounts to sign in.
const out = () => [
  ...new Set([...D.signedOut.map((x) => x.account), ...D.accounts.filter((a) => a.state === 'signed-out').map((a) => a.ref)]),
]
