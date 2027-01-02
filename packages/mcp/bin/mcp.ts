#!/usr/bin/env node
/**
 * The MCP server on stdio. It reaches the Host through the socket in `SYSTEM_HOME` (default `~/.system`). With
 * `--read-only` it serves only what changes nothing, and with `--submit <machine>` that, `work.submit`, the two
 * operations of the work list and those that add a Project or a topic, each asked for under that machine's name; the Host is told of a read-only session too. An argument it does not know ends it with exit
 * status 2, so a mistyped flag never serves every tool.
 *
 * A server that runs from a release of the Host home looks after each call where `current` leads, and takes the tools and
 * the skills of that release. One that runs from a checkout keeps its own.
 */
import { existsSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { machineName, readOnlySession } from '@system/api'
import { request, socketPath, hostHome } from '@system/api/socket'
import { eventsOf } from '../src/events.ts'
import { startingSkills, type Skills } from '../src/extension.ts'
import { createServer, type CallHost, type Mode, type Replace } from '../src/index.ts'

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

/** What a server does after each call: it takes the tools and the skills of the release that `current` names, when that is another one. Nothing from a checkout. */
function follow(): ((replace: Replace) => Promise<void>) | undefined {
  const own = resolve(import.meta.dirname, '..', '..', '..')
  const home = hostHome()
  if (!existsSync(home) || dirname(own) !== join(realpathSync(home), 'releases')) return undefined
  const current = join(home, 'current')
  let serving = own
  /** What could not be followed: it is not tried again, and its reason is told once. */
  const refused = new Set<string>()
  /** A part of the code of `release`. */
  const load = (release: string, ...path: string[]) => import(pathToFileURL(join(release, 'packages', ...path)).href)
  const say = (text: string, error: unknown) => void process.stderr.write(`mcp: this session keeps its ${text}: ${(error as Error).message.split('\n')[0]}\n`)
  const skillless = new Set<string>()
  /** The skills of `release`; nothing when it gives none, which is no reason to refuse its tools. */
  const skillsOf = async (release: string): Promise<Skills | undefined> => {
    try {
      return await (await load(release, 'mcp', 'src', 'extension.ts')).loadSkills()
    } catch (error) {
      if (!skillless.has(release)) say(`skills, ${release} gives none`, error)
      skillless.add(release)
      return undefined
    }
  }
  return async (replace) => {
    let release = current
    try {
      release = realpathSync(current)
      if (release === serving || refused.has(release)) return
      const [contract, given] = [await load(release, 'api', 'src', 'index.ts'), await skillsOf(release)]
      // Another call at the same time was first.
      if (release === serving) return
      replace(contract, given)
      serving = release
    } catch (error) {
      if (!refused.has(release)) say(`tools, ${release} gives none`, error)
      refused.add(release)
    }
  }
}

const { mode, machine } = options()
const skills = await startingSkills()
const callHost: CallHost = (name, params, timeoutMs) => request(socketPath(hostHome()), name, params, timeoutMs, machine)
const events = eventsOf(callHost)
serveStdio(() => createServer(callHost, skills, events, mode, [], follow()), {
  onerror: (error) => void process.stderr.write(`mcp: ${error.message}\n`),
})
