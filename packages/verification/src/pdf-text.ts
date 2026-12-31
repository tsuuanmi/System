/**
 * The text of a PDF, made by `pdftotext` of Poppler. A PDF of the web is untrusted input to a C++ program, so it runs
 * under bubblewrap with the installed system read-only, nothing to write to, no network, no home and no variable of the
 * Host, only the mark of its Attempt, by which the next Host finds one that a killed Host left. Its time, its output and
 * the memory of each of its processes are bounded. The PDF reaches it on its standard input.
 */
import { execFile, spawn } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { addAbortSignal } from 'node:stream'
import { ATTEMPT_ENV } from '@system/work/processes'
import { decodeEntities, plainText, raised } from './citations.ts'
import { resolveBwrap } from './contain.ts'

/**
 * How far the base lines of two words lie apart when one is raised or lowered, as a part of the greater height. Beside
 * 10 points, a digit of 7 points lowered by 1.5 gives 0.17, and one of 5 points on the line 0.01.
 */
const shiftOfRaised = 0.08
/** Characters. A word of the boxes that does not stand at the place reached in the text is looked for so far ahead. */
const lookAhead = 300
/** Characters. More than this of a line that has not ended yet ends the reading of the boxes. */
const lineLimit = 64 * 1024

/**
 * The text with `raised` between two digits where one of them is raised or lowered. The program gives its words a second
 * time as `chunks`, each with its box, in the order of the text, and those tell only the places of the marks. The text
 * can lack a hyphen at the end of a line, and with it the place is lost until a word is found ahead. The marks go as far as the boxes can be read.
 * One at a line break changes nothing: that parts two digits already.
 */
async function markRaised(text: string, chunks: AsyncIterable<string>, limit: number): Promise<string> {
  let marked = ''
  let copied = 0
  let at = 0
  let before: { digit: boolean; base: number; height: number } | undefined
  let rest = ''
  let size = 0
  try {
    for await (const chunk of chunks) {
      size += chunk.length
      const end = chunk.lastIndexOf('\n') + 1
      const lines = end ? rest + chunk.slice(0, end) : ''
      rest = end ? chunk.slice(end) : rest + chunk
      for (const [, top, bottom, escaped] of lines.matchAll(/<word xMin="[^"]*" yMin="([^"]*)" xMax="[^"]*" yMax="([^"]*)">([^<]*)<\/word>/g)) {
        const word = decodeEntities(escaped!)
        while (/\s/.test(text.charAt(at))) at++
        if (!text.startsWith(word, at)) {
          before = undefined
          // A hyphen that the text lacks would be found too far ahead, and the words after it no more.
          const ahead = word.endsWith('-') ? -1 : text.slice(at, at + lookAhead).indexOf(word)
          if (ahead < 0) continue
          at += ahead
        }
        const height = Number(bottom) - Number(top)
        // About a quarter of a box is below the base line, in any size.
        const base = Number(bottom) - height / 4
        if (before?.digit && /^\p{Nd}/u.test(word) && Math.abs(base - before.base) > shiftOfRaised * Math.max(height, before.height)) {
          marked += text.slice(copied, at) + raised
          copied = at
        }
        before = { digit: /\p{Nd}$/u.test(word.slice(-2)), base, height }
        at += word.length
      }
      if (size > limit || rest.length > lineLimit) break
    }
  } catch {
    /* The boxes ended early, or the Attempt did. */
  }
  return marked + text.slice(copied)
}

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
  const env = limits.attempt === undefined ? {} : { [ATTEMPT_ENV]: limits.attempt }
  const contained = (options: string, seconds: number) => [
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
    `ulimit -v 1048576 && exec timeout -s KILL ${seconds} /pdftotext -enc UTF-8 ${options}- -`,
  ]
  const started = performance.now()
  const output = await new Promise<string | undefined>((resolve) => {
    const child = execFile(
      bwrap,
      contained('', limits.seconds),
      {
        env,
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
  if (!output) return { reason: 'unreadable PDF' }
  // Both runs share the time.
  const left = Math.max(0.01, limits.seconds - (performance.now() - started) / 1000)
  const child = spawn(bwrap, contained('-bbox-layout ', left), { env, stdio: ['pipe', 'pipe', 'ignore'] })
  child.on('error', () => {})
  child.stdin.on('error', () => {}).end(pdf)
  let marked: string
  try {
    // With its box a word takes about 100 characters, whatever its length. The boxes are read as they come and not kept.
    marked = await markRaised(output, addAbortSignal(limits.signal, child.stdout.setEncoding('utf8')), 8 * limits.characters)
  } finally {
    child.kill('SIGKILL')
  }
  const text = plainText(marked)
  return text ? { text } : { reason: 'unreadable PDF' }
}
