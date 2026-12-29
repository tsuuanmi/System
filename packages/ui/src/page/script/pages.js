const V = {
  home,
  tasks: () => {
    const p = chosen()
    return `<h1>Tasks</h1><div class="cols">${lane('lane-tasks', 'Tasks', tasks(p).whole + changed(p))}</div>`
  },
  research,
}

// These addresses name what stands on a page, and become the address of that page: System with its parts and the Accounts are on Home,
// the Changelog is in the part of the Host, and a Project is chosen for every page, on Tasks.
const settle = () => {
  const [v, rest = ''] = location.hash.slice(1).split(/(?=\?)/),
    p = /^project-(.*)$/.exec(v)?.[1]
  let to = own({ health: 'home', system: 'home', accounts: 'home', changelog: 'home?part=host' }, v)
  if (v === 'accounts') want = 'quota'
  if (v === 'changelog') want = 'changelog'
  if (p)
    try {
      S.project = decodeURIComponent(p)
      to = 'tasks'
    } catch {}
  if (to) history.replaceState(history.state, '', `#${to}${to.includes('?') ? '' : rest}`)
}
