// The front of `system mcp` (Items mcp-2, mcpv2-3): it owns the session's stdio and runs the MCP server of the release the install's
// `current` link points to as a child (`system mcp` with SYSTEM_MCP_CHILD=1). The server speaks only MCP 2026-07-28, which has no
// handshake: every request carries what it needs. When the link moves (a `system update`), or the child exits, the front starts the
// child again from `current` (with SYSTEM_MCP_REPLACED=1) and sends it every request still unanswered, an open `subscriptions/listen`
// among them; the child tells that listen `notifications/tools/list_changed` itself. The front hides the second
// `notifications/subscriptions/acknowledged` of a resent listen. Client fixes of a new release therefore reach a session that began
// days earlier. It imports nothing of a release and no SDK, so it needs no change to pick up later fixes; its own code is read once,
// when the session starts (an update of this file reaches the sessions started after it).
import { spawn } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { releaseEntry } from '@system/install/service'

/** Newline-delimited JSON messages: the line, and its parsed form when it is a JSON object. */
const parse = (line) => {
  try {
    const value = JSON.parse(line)
    return value && typeof value === 'object' ? value : undefined
  } catch {
    return undefined
  }
}

/**
 * Serve one session: `install` is the `current` link (or a checkout), `pollMs` how often an idle session looks at the link.
 * Resolves the exit code once the client closes stdin and the child has ended.
 */
export function front({
  install,
  args = [],
  env = process.env,
  stdin = process.stdin,
  stdout = process.stdout,
  stderr = process.stderr,
  pollMs = 30_000,
  node = process.execPath,
}) {
  return new Promise((done) => {
    const target = () => {
      try {
        return realpathSync(install)
      } catch {
        return undefined
      }
    }
    let child
    let release
    let swapping = false
    let ended = false
    let starts = []
    let replaced = false
    /** Requests sent to the child and not answered yet, by id; a new child gets them again. */
    const pending = new Map()
    /** Ids of the listens the client has seen acknowledged, and of those among them resent to a new child (its acknowledgement is hidden). */
    const acknowledged = new Set()
    const resent = new Set()

    const send = (line) => {
      if (child?.stdin.writable) child.stdin.write(`${line}\n`)
    }

    const start = () => {
      release = target()
      if (release === undefined) {
        stderr.write('system mcp: the install has no current release\n')
        finish(1)
        return
      }
      starts = [...starts.filter((at) => Date.now() - at < 10_000), Date.now()]
      if (starts.length > 5) {
        stderr.write('system mcp: the server keeps exiting; giving up\n')
        finish(1)
        return
      }
      let entry
      try {
        entry = releaseEntry(release, existsSync)
      } catch (error) {
        stderr.write(`system mcp: ${error.message}\n`)
        finish(1)
        return
      }
      const spawned = spawn(node, [entry, 'mcp', ...args], {
        stdio: ['pipe', 'pipe', 'inherit'],
        env: { ...env, SYSTEM_MCP_CHILD: '1', SYSTEM_MCP_REPLACED: replaced ? '1' : '' },
      })
      child = spawned
      spawned.stdin.on('error', () => {})
      createInterface({ input: spawned.stdout }).on('line', (line) => {
        if (child !== spawned) return
        const message = parse(line)
        if (message && message.method === undefined && 'id' in message) pending.delete(message.id)
        else if (message?.method === 'notifications/subscriptions/acknowledged') {
          const id = message.params?._meta?.['io.modelcontextprotocol/subscriptionId']
          if (resent.delete(id)) return
          acknowledged.add(id)
        }
        stdout.write(`${line}\n`)
      })
      spawned.on('error', (error) => {
        stderr.write(`system mcp: ${error.message}\n`)
      })
      spawned.on('exit', (code) => {
        if (child !== spawned) return
        // A clean exit, or the usage error (2) of a bad argument, is the session's end; any other exit is a crash.
        if (ended || code === 0 || code === 2) {
          finish(code ?? 0)
          return
        }
        // The child went away by itself: run the server of `current` again.
        launch()
      })
    }

    /** Start a child and send it the requests still unanswered. */
    const launch = () => {
      start()
      replaced = true
      if (!child) return
      for (const [id, line] of pending) {
        if (acknowledged.has(id)) resent.add(id)
        send(line)
      }
    }

    /** The link points to another release than the child's: replace the child. */
    const swap = () => {
      const now = target()
      if (ended || swapping || child === undefined || now === undefined || now === release) return
      const old = child
      swapping = true
      child = undefined
      old.kill('SIGTERM')
      swapping = false
      launch()
    }

    const finish = (code) => {
      clearInterval(timer)
      done(code)
    }

    stdin.setEncoding('utf8')
    createInterface({ input: stdin }).on('line', (line) => {
      if (!line.trim()) return
      const message = parse(line)
      swap()
      if (message?.method === 'notifications/cancelled') {
        pending.delete(message.params?.requestId)
        acknowledged.delete(message.params?.requestId)
        resent.delete(message.params?.requestId)
      }
      if (message && message.method !== undefined && 'id' in message) pending.set(message.id, line)
      send(line)
    })
    stdin.on('end', () => {
      ended = true
      if (child === undefined) {
        finish(0)
        return
      }
      child.stdin.end()
    })
    for (const signal of ['SIGTERM', 'SIGINT'])
      process.on(signal, () => {
        ended = true
        child?.kill(signal)
      })
    const timer = setInterval(swap, pollMs)
    timer.unref()
    launch()
  })
}
