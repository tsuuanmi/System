const V = {
  home,
  tasks: () => {
    const t = stand()
    return `<h1>Tasks</h1><div class="cols${t ? ' two' : ''}">${lane('lane-tasks', 'Tasks', tasks(chosen()).whole)}${t ? lane(`lane-task-${t.project}/${t.id}`, 'The chosen task', taskHtml(t), ' pane') : ''}</div>`
  },
  research,
  operations,
}

// These addresses name what stands on a page, and become the address of that page: System with its parts and the Accounts are on Home,
// and a Project is chosen for every page, on Tasks.
const settle = () => {
  const [v, rest = ''] = location.hash.slice(1).split(/(?=\?)/),
    p = /^project-(.*)$/.exec(v)?.[1]
  let to = own({ health: 'home', system: 'home', accounts: 'home' }, v)
  if (v === 'accounts') want = 'quota'
  if (p)
    try {
      S.project = decodeURIComponent(p)
      to = 'tasks'
    } catch {}
  if (to) history.replaceState(history.state, '', `#${to}${to.includes('?') ? '' : rest}`)
}
