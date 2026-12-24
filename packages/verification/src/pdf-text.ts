/**
 * The text of a PDF, made by `pdftotext` of Poppler. A PDF of the web is untrusted input to a C++ program, so it runs
 * under bubblewrap with the installed system read-only, no network, no home, no variable of the Host, and bounds on time,
 * memory and output. The PDF reaches it on its standard input.
 */
import { execFile } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { resolveBwrap } from './contain.ts'

const SCRIPT = 'ulimit -v 1048576 && exec /pdftotext -enc UTF-8 - -'

/** Of a PDF without a text, such as a scan, or one that needs a password, more time or more room, the reason says only that it is unreadable. */
export async function pdfText(pdf: Buffer, limits: { signal: AbortSignal; characters: number }): Promise<{ text: string } | { reason: string }> {
  let bwrap: string
  let program: string
  try {
    bwrap = resolveBwrap('bwrap')
    program = realpathSync(resolveBwrap('pdftotext'))
  } catch { return { reason: 'no PDF reader' } }
  const output = await new Promise<string>(resolve => {
    const child = execFile(bwrap, ['--ro-bind', '/usr', '/usr', ...['/bin', '/lib', '/lib64'].flatMap(path => ['--ro-bind-try', path, path]),
      '--proc', '/proc', '--dev', '/dev', '--ro-bind', program, '/pdftotext', '--unshare-all', '--die-with-parent', '--new-session',
      '/bin/sh', '-c', SCRIPT], { env: {}, signal: limits.signal, killSignal: 'SIGKILL', maxBuffer: limits.characters },
    (error, stdout) => resolve(error ? '' : stdout))
    // A program that ends before it has read everything closes the pipe.
    child.stdin!.on('error', () => {}).end(pdf)
  })
  const text = output.replace(/\s+/g, ' ').trim()
  return text ? { text } : { reason: 'unreadable PDF' }
}
