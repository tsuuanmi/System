// Loaded into every node process; only a serving Host is watched: how long its event loop stood, and whether it ran, waited for a processor, or for the disk.
import { appendFileSync, readFileSync } from 'node:fs'
import cp from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
if (process.argv.includes('serve') && process.env.LAG) {
  const out = (x) => appendFileSync(process.env.LAG, JSON.stringify({ at: new Date().toISOString(), pid: process.pid, home: process.env.SYSTEM_HOME?.slice(-14), up: Math.round(performance.now()), ...x }) + '\n')
  const sched = () => readFileSync(`/proc/self/task/${process.pid}/schedstat`, 'utf8').split(' ').map((n) => Number(n) / 1e6)
  let last = performance.now(), s = sched()
  setInterval(() => {
    const now = performance.now(), n = sched(), lag = now - last - 200
    if (lag > 1500) out({ lag: Math.round(lag), ran: Math.round(n[0] - s[0]), queued: Math.round(n[1] - s[1]), rest: Math.round(lag + 200 - (n[0] - s[0]) - (n[1] - s[1])) })
    last = now; s = n
  }, 200).unref()
  const real = cp.spawn
  cp.spawn = (...a) => { const from = performance.now(); const child = real(...a); child.once('exit', (c, g) => { const ms = performance.now() - from; if (ms > 4000) out({ child: [a[0], ...(a[1] ?? [])].join(' ').slice(0, 90), ms: Math.round(ms), code: c ?? g }) }); return child }
  const ef = cp.execFile
  syncBuiltinESMExports()
}
