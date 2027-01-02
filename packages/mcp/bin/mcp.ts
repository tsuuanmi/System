#!/usr/bin/env node
/**
 * The MCP server on stdio. It reaches the Host through the socket in `SYSTEM_HOME` (default `~/.system`). With
 * `--read-only` it serves only what changes nothing, and with `--submit <machine>` that, `work.submit`, the two
 * operations of the work list and those that add a Project or a topic, each asked for under that machine's name; the Host is told of a read-only session too. An argument it does not know ends it with exit
 * status 2, so a mistyped flag never serves every tool.
 *
 * A server that runs from a release of the Host home looks after each call where `current` leads, and takes the tools of
 * that release. One that runs from a checkout keeps its own.
 */
import { existsSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { machineName, readOnlySession } from '@system/api'
import { request, socketPath, hostHome } from '@system/api/socket'
import { createServer, type Mode, type Replace } from '../src/index.ts'

function options(): { mode?: Mode; machine?: string } {
  try {
    const { values, tokens } = parseArgs({ options: { 'read-only': { type: 'boolean' }, submit: { type: 'string' } }, tokens: true })
    if (tokens.some(({ kind }) => kind === 'option-terminator')) throw new Error("Unknown argument '--'")
    const { 'read-only': readOnly, submit } = values
    if (submit === undefined) return readOnly ? { mode: 'read-only', machine: readOnlySession } : {}
    if (readOnly) throw new Error('--read-only and --submit exclude each other')
    if (!machineName.safeParse(submit).success)
      throw new Error('the name of a machine is lower-case letters and digits with single hyphens between them, at most 40 characters')
    return { mode: 'submit', machine: submit }
  } catch (error) {
    process.stderr.write(`mcp: ${(error as Error).message}\nusage: system mcp [--read-only | --submit <machine>]\n`)
    process.exit(2)
  }
}

/** What a server does after each call: it takes the tools of the release that `current` names, when that is another one. Nothing from a checkout. */
function follow(): ((replace: Replace) => Promise<void>) | undefined {
  const own = resolve(import.meta.dirname, '..', '..', '..')
  const home = hostHome()
  if (!existsSync(home) || dirname(own) !== join(realpathSync(home), 'releases')) return undefined
  const current = join(home, 'current')
  let serving = own
  /** What could not be followed: it is not tried again, and its reason is told once. */
  const refused = new Set<string>()
  return async (replace) => {
    let release = current
    try {
      release = realpathSync(current)
      if (release === serving || refused.has(release)) return
      replace(await import(pathToFileURL(join(release, 'packages', 'api', 'src', 'index.ts')).href))
      serving = release
    } catch (error) {
      if (!refused.has(release)) process.stderr.write(`mcp: this session keeps its tools, ${release} gives none: ${(error as Error).message.split('\n')[0]}\n`)
      refused.add(release)
    }
  }
}

const { mode, machine } = options()
serveStdio(() => createServer((name, params) => request(socketPath(hostHome()), name, params, undefined, machine), mode, [], follow()), {
  onerror: (error) => void process.stderr.write(`mcp: ${error.message}\n`),
})
