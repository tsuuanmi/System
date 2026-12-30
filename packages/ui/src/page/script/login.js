// The sign-in of a website Account with a pasted cookie. The field is named to no browser and no keeper of passwords, and what was in it
// is sent once and kept nowhere.
const SITE = { 'muse-website': 'muse.ai', 'chatgpt-website': 'chatgpt.com', 'gemini-website': 'gemini.google.com' }

const loginHtml = (r) => {
  const site = D.logins && own(SITE, r.split('/')[0])
  if (!site) return ''
  const form = `<p class="d">Sign in at ${site} in a private window${site === 'chatgpt.com' ? ' of the usual browser' : ''}. In its developer tools, under Network, copy a request to ${site} as cURL, or its Cookie header.</p><p class="d">Then close that window without signing out.</p><p class="field"><label for="login">New login</label><textarea id="login" data-ref="${e(r)}" rows="2" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-1p-ignore data-lpignore="true"></textarea></p><p class="row gap"><button data-login="${e(r)}">Check</button></p>`
  return `<div id="lform">${out().includes(r) ? form : fold('login ' + r, 'Sign in again', form)}</div><p id="lsaid" class="d" role="status"></p>`
}

// The pane of Home has no field: it is drawn anew with each reading, and what is typed would go.
const loginLink = (r) =>
  D.logins && own(SITE, r.split('/')[0]) ? `<p class="gap"><button data-acc="${e(r)}">Paste a new login</button></p>` : ''

const login = async (r) => {
  const f = $('login'),
    text = f.value
  f.value = ''
  if (sending) return tell('The press before is still being sent. Paste the login again after its answer.')
  f.disabled = true
  const mine = turn,
    a = await once(() => written('login', { token: D.logins, ref: r, login: text })),
    // The dialog of this Account tells what became of the press, also one that was opened again meanwhile.
    own0 = $('dlg').open && shownAcc === r
  f.disabled = false
  if (a.why) {
    if (own0) {
      tell(a.unknown ? `It is not known whether this was done: ${a.why}. Press Check again.` : named(a.why), true)
      // In the middle of the dialog: what stays in place covers its edges.
      place()?.scrollIntoView?.({ block: 'center' })
    }
    return a.unknown && load(true)
  }
  D = {
    ...D,
    tag: undefined,
    signedOut: D.signedOut.filter((x) => x.account !== r),
    accounts: D.accounts.map((x) => (x.ref === r ? { ...x, state: 'blind', until: undefined, signedOutSince: undefined, saved: a.at } : x)),
  }
  draw()
  load()
  // One that was opened again stays as it is but for this line: something can be typed there.
  if (here(mine)) act.acc(r)
  if (own0) tell(a.said)
}
