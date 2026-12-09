/**
 * `system bootstrap plan --repo <path>` (Item bs-3): everything a human needs to make a repository ready for System, printed.
 * It writes no file and creates no branch or commit: the draft and the commands are text. It reuses `bootstrapCheck` (bs-2)
 * and `scripts/bootstrap_docs.py --plan` (bs-1, of the running release) and runs nothing else of the target.
 */
import { execFile } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { toplevel } from '@system/git'
import { CHECKS_FILE, repositoryConfig } from '@system/work/contract'
import { draftChecks, type DraftChecks } from './draft-checks.ts'
import { bootstrapCheck, formatBootstrap } from './bootstrap.ts'

/** The System checkout or release this file runs from (`packages/bootstrap/{src,lib}`). */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

interface BootstrapPlan extends DraftChecks {
  text: string
}

const shell = (s: string): string => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`)

export async function bootstrapPlan(path: string): Promise<BootstrapPlan> {
  const top = await toplevel(path)
  const files = await promisify(execFile)('python3', [join(ROOT, 'scripts', 'bootstrap_docs.py'), '--out', top, '--name', basename(top), '--plan'], {
    maxBuffer: 1 << 20,
  }).then(
    (r) => r.stdout,
    (e: Error) => `could not run bootstrap_docs.py --plan: ${e.message}\n`,
  )
  const results = formatBootstrap(await bootstrapCheck(top))

  const dir = join(top, '.github', 'workflows')
  const workflows = (() => {
    try {
      return readdirSync(dir)
        .filter((f) => /\.ya?ml$/.test(f))
        .map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') }))
    } catch {
      return []
    }
  })()
  const draft = draftChecks(workflows)

  const repo = shell(top)
  // The names come from the repository's .system/repository.yaml (the defaults dev, main and origin when it has none).
  const { integrationBranch, releaseBranch, remote } = await repositoryConfig(top)
  const [integration, release] = [shell(integrationBranch), shell(releaseBranch)]
  const draftText = draft.draft ?? `(no draft: ${draft.note ?? 'nothing to translate'})\n`
  const skipped = [...draft.setup, ...draft.notTranslated].map((l) => l + '\n').join('')
  const commands =
    [
      `# 1. Create ${integrationBranch} from ${releaseBranch} (ask the owner first; skip if ${integrationBranch} already exists):`,
      `git -C ${repo} branch ${integration} ${release}`,
      `git -C ${repo} switch ${integration}`,
      `# 2. Review the draft above, save it as ${CHECKS_FILE}, and commit it directly on ${integrationBranch}:`,
      `git -C ${repo} add ${CHECKS_FILE}`,
      `git -C ${repo} commit -m ${shell('Add System checks')}`,
      `# 3. Write each Item as a file .system/items/<id>.yaml (the MCP tool item_new writes one) and commit them on ${integrationBranch}:`,
      `git -C ${repo} add .system/items/`,
      `git -C ${repo} commit -m ${shell('Add System Items')}`,
      '# 4. Push:',
      `git -C ${repo} push -u ${shell(remote)} ${integration}`,
      '# 5. Check the result:',
      `system bootstrap check --repo ${repo}`,
    ].join('\n') + '\n'
  const text = `== files ==\n${files}\n== checks ==\n${results}\n== draft ${CHECKS_FILE} ==\n${draftText}${skipped}\n== commands ==\n${commands}`
  return { ...draft, text }
}
