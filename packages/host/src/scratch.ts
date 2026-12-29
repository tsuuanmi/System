/**
 * A Host to try a commit on: a home and a repository of its own, made from the settings of the installed home with only
 * the Accounts asked for. Logins and credentials are used where they are and never copied.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadOptionalPatches } from '@deepseek-ai/dsh-app-boot'
import { ApiError, type Handlers } from '@system/api'
import { git, IDENTITY } from '@system/git'
import { composition, type Patches } from './settings.ts'

export class ScratchRefused extends Error {}

export interface Scratch {
  home: string
  repository: string
  /** The root of the Attempts, beside the home: the one thing that ties it to this Host once the Host is gone. */
  attempts: string
  patches: Patches
  /** Deletes the home, the repository and the Attempts' worktrees. The link to the logins goes, the logins stay. It never throws: stderr names what stays. */
  remove(): void
}

const CLAUDE_CODE = '@system/runtime/claude-code'
const CODEX = '@system/runtime/codex'
/** What the Runtime rows run that take a `root` in the temporary directory and a list of paths to hide. An Account of another Runtime row is refused. */
const RUNTIMES = [CLAUDE_CODE, CODEX]

/** Prepare a scratch Host from the settings of `installed`. Writes nothing there. */
export async function prepareScratch(installed: string, profile: string, accounts: string[]): Promise<Scratch> {
  const settings = loadOptionalPatches('host', join(installed, 'cordis.patch.yml')) ?? []
  const rows = composition(profile, settings)
  const configOf = (id: string) => (rows.get(id)?.config ?? {}) as Record<string, unknown>
  const moduleOf = (id: string) => String(rows.get(id)?.name)
  const listed = [...rows.values()].flatMap((row) => {
    const config = row.config as { accounts?: { ref: string }[] } | undefined
    return row.disabled !== true && Array.isArray(config?.accounts) ? [{ id: row.id, accounts: config.accounts }] : []
  })
  const refs = listed.flatMap((row) => row.accounts.map((account) => account.ref))
  const missing = accounts.filter((ref) => !refs.includes(ref))
  if (missing.length > 0) throw new ScratchRefused(`the settings list no Account ${missing.join(', ')}; they list ${refs.join(', ') || 'none'}`)
  for (const row of listed) {
    const ref = row.accounts.find((account) => accounts.includes(account.ref))?.ref
    if (ref !== undefined && moduleOf(row.id).startsWith('@system/runtime/') && !RUNTIMES.includes(moduleOf(row.id))) {
      throw new ScratchRefused(
        `the row ${row.id} of the Account ${ref} runs ${moduleOf(row.id)}: a scratch Host can keep the Attempts in its own directory and hide the installed Host home from them only for ${RUNTIMES.join(' and ')}`,
      )
    }
  }

  const base = realpathSync(mkdtempSync(join(tmpdir(), 'system-scratch-')))
  let root: string | undefined
  const remove = () => {
    for (const directory of root === undefined ? [base] : [base, root]) {
      try {
        rmSync(directory, { recursive: true, force: true })
      } catch (error) {
        process.stderr.write(`host scratch: removing ${directory}: ${error instanceof Error ? error.message : String(error)}\n`)
      }
    }
  }
  try {
    // Beside the base and with a short name: the sandbox of Claude Code takes only a short path here (packages/runtime/docs/sockets-and-temporary-directories.md).
    root = realpathSync(mkdtempSync(join(tmpdir(), 'sysa-')))
    const home = join(base, 'home')
    const repository = join(base, 'repository')
    mkdirSync(home, { mode: 0o700 })
    mkdirSync(repository)
    if (existsSync(join(installed, 'accounts'))) symlinkSync(join(installed, 'accounts'), join(home, 'accounts'))
    writeFileSync(join(repository, 'README.md'), 'A scratch repository. Its Check is `node --test`.\n')
    await git(repository, ['init', '--quiet', '--initial-branch=main'])
    await git(repository, ['add', '--all'])
    await git(repository, ['commit', '--quiet', '--message', 'Start'], IDENTITY)

    const overrides: Patches = [
      { id: 'credentials', config: { path: join(installed, '.credentials.yaml'), ...configOf('credentials') } },
      { id: 'work', config: { ...configOf('work'), workspaces: [{ path: repository, check: { name: 'tests', run: 'node --test', timeoutSeconds: 120 } }] } },
      { id: 'schedule', config: { ...configOf('schedule'), schedules: [] } },
      // The installed Host's page and its MCP server have the ports of their addresses, and the devices are its own.
      { id: 'ui', disabled: true },
      { id: 'mcp', disabled: true },
    ]
    for (const id of new Set([...[...rows.keys()].filter((id) => RUNTIMES.includes(moduleOf(id))), ...listed.map((row) => row.id)])) {
      const kept = listed.find((row) => row.id === id)?.accounts.filter((account) => accounts.includes(account.ref)) ?? []
      // Disabled, not emptied: a Claude Code row without Accounts runs on the operator's own login.
      if (kept.length === 0) overrides.push({ id, disabled: true })
      else {
        const config: Record<string, unknown> = { ...configOf(id), accounts: kept, ...(RUNTIMES.includes(moduleOf(id)) ? { root } : {}) }
        // The Runtime refuses its Workers the home it serves; the installed one needs saying. With its sandbox off the codex row hides nothing.
        const hides = moduleOf(id) === CLAUDE_CODE || (moduleOf(id) === CODEX && config.sandbox === true)
        overrides.push({ id, config: hides ? { ...config, denyRead: [...((config.denyRead as string[] | undefined) ?? []), installed] } : config })
      }
    }
    return { home, repository, attempts: root, patches: [...settings, ...overrides], remove }
  } catch (error) {
    remove()
    throw error
  }
}

/** Refuse a Work beyond `works`, so a trial spends no more of an Account than was agreed. */
export function limitWorks(handlers: Handlers, works: number): Handlers {
  let admitted = 0
  return {
    ...handlers,
    async 'work.submit'(params) {
      if (admitted >= works)
        throw new ApiError('refused', `this scratch Host admits ${works} ${works === 1 ? 'Work' : 'Works'}, and has admitted ${works === 1 ? 'it' : 'them'}`)
      // Counted before it is asked, so that two submissions at once cannot both take the last place.
      admitted++
      let counted = false
      try {
        const receipt = await handlers['work.submit'](params)
        counted = !receipt.duplicate
        return receipt
      } finally {
        if (!counted) admitted--
      }
    },
  }
}
