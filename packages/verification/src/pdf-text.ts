/**
 * The text of a PDF, made by `pdftotext` of Poppler. A PDF of the web is untrusted input to a C++ program, so it runs
 * under bubblewrap with the installed system read-only, nothing to write to, no network, no home and no variable of the
 * Host, only the mark of its Attempt, by which the next Host finds one that a killed Host left. Its time, its output and
 * the memory of each of its processes are bounded. The PDF reaches it on its standard input.
 */
import { execFile } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { ATTEMPT_ENV } from '@system/work/processes'
import { plainText } from './citations.ts'
import { resolveBwrap } from './contain.ts'

/** Of a PDF without a text, such as a scan, or one that needs a password, more time or more room, the reason says only that it is unreadable. */
export async function pdfText(
  pdf: Buffer,
  limits: { signal: AbortSignal; seconds: number; characters: number; attempt?: string },
): Promise<{ text: string } | { reason: string }> {
  let bwrap: string
  let program: string
  try {
    bwrap = resolveBwrap('bwrap')
    program = realpathSync(resolveBwrap('pdftotext'))
  } catch {
    return { reason: 'no PDF reader' }
  }
  const output = await new Promise<string | undefined>((resolve) => {
    const child = execFile(
      bwrap,
      [
        '--ro-bind',
        '/usr',
        '/usr',
        ...['/bin', '/lib', '/lib64'].flatMap((path) => ['--ro-bind-try', path, path]),
        '--proc',
        '/proc',
        '--ro-bind',
        program,
        '/pdftotext',
        '--remount-ro',
        '/',
        '--unshare-all',
        '--die-with-parent',
        '--new-session',
        // The time is counted inside: bubblewrap can outlive a stop that comes while it starts.
        '/bin/sh',
        '-c',
        `ulimit -v 1048576 && exec timeout -s KILL ${limits.seconds} /pdftotext -enc UTF-8 - -`,
      ],
      {
        env: limits.attempt === undefined ? {} : { [ATTEMPT_ENV]: limits.attempt },
        signal: limits.signal,
        killSignal: 'SIGKILL',
        maxBuffer: limits.characters,
      },
      // 126: the program cannot be executed. 127: it, or a library of it, is not there.
      (error, stdout, stderr) => resolve(!error ? stdout : error.code === 126 || error.code === 127 || stderr.startsWith('bwrap: ') ? undefined : ''),
    )
    // A program that ends before it has read everything closes the pipe.
    child.stdin!.on('error', () => {}).end(pdf)
  })
  if (output === undefined) return { reason: 'no PDF reader' }
  const text = plainText(output)
  return text ? { text } : { reason: 'unreadable PDF' }
}
