/**
 * Stands in for `sudo` and `launchctl` on a Mac, for the tests of `install.sh`: `launchd.ts <sudo|launchctl> <args>`.
 * `sudo` runs the commands of an install and the `rm` of its list, and refuses any other: `install` copies without the owner, which needs a real
 * root, `chmod -N` only finds its file, as Linux has no such option, and `plutil` prints the text of a list and its `UserName`. A command of `sudo` that begins with the text of the file `FAKE_JOB`.fail fails. When the file `FAKE_JOB`.after-copy is there, a shell runs it after the copy. launchd keeps the job in the file `FAKE_JOB`; it loads one only for root, from a list that others cannot write and
 * with the directory of its output there, and starts its Host once, whose pid goes to `host.pid` in the home.
 */
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const job = process.env.FAKE_JOB!
const [program, ...given] = process.argv.slice(2)

function refuse(code: number, said: string): never {
  process.stderr.write(`${said}\n`)
  process.exit(code)
}

function launchctl(args: string[], root: boolean): void {
  if (args.join(' ') === 'print system/system-host') {
    if (!existsSync(job)) refuse(113, 'Could not find service "system-host" in domain for system')
    process.stdout.write(readFileSync(job))
    return
  }
  if (args.length !== 3 || args[0] !== 'bootstrap' || args[1] !== 'system') refuse(64, `Unrecognized subcommand: ${args.join(' ')}`)
  if (!root) refuse(1, 'Bootstrap failed: 1: Operation not permitted')
  if (existsSync(job)) refuse(5, 'Bootstrap failed: 5: Input/output error')
  const list = args[2]!
  if ((statSync(list).mode & 0o777) !== 0o644) refuse(5, `${list}: the mode is not 0644`)
  const text = readFileSync(list, 'utf8')
  const plain = (xml: string) =>
    xml.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&amp;', '&')
  const value = (key: string) => plain(new RegExp(`<key>${key}</key>\\s*<string>(.*)</string>`).exec(text)![1]!)
  const command = [.../<key>ProgramArguments<\/key>\s*<array>([^]*?)<\/array>/.exec(text)![1]!.matchAll(/<string>(.*)<\/string>/g)].map((found) =>
    plain(found[1]!),
  )
  const home = value('SYSTEM_HOME')
  for (const key of ['StandardOutPath', 'StandardErrorPath']) if (!existsSync(dirname(value(key)))) refuse(5, `${key} has no directory`)
  writeFileSync(
    job,
    `system/system-host = {\n\tactive count = 1\n\tpath = ${list}\n\ttype = LaunchDaemon\n\tstate = running\n\n\tprogram = ${command[0]}\n\targuments = {\n${command.map((word) => `\t\t${word}\n`).join('')}\t}\n}\n`,
  )
  const child = spawn(command[0]!, command.slice(1), { detached: true, stdio: 'ignore', env: { ...process.env, PATH: value('PATH'), SYSTEM_HOME: home } })
  child.unref()
  writeFileSync(join(home, 'host.pid'), String(child.pid))
}

if (program === 'sudo' && existsSync(`${job}.fail`) && given.join(' ').startsWith(readFileSync(`${job}.fail`, 'utf8')))
  refuse(1, `sudo: it failed: ${given.join(' ')}`)
if (program === 'launchctl') launchctl(given, false)
else if (given[0] === 'launchctl') launchctl(given.slice(1), true)
else if (given[0] === 'rm' && given.length === 2) rmSync(given[1]!)
else if (given[0] === 'mv' && given.length === 3) renameSync(given[1]!, given[2]!)
else if (given[0] === '/bin/chmod' && given[1] === '-N' && given.length === 3) statSync(given[2]!)
else if (given[0] === 'plutil' && given[1] === '-p' && given.length === 3) process.stdout.write(readFileSync(given[2]!))
else if (/^plutil -extract UserName raw( -expect string)? \S+$/.test(given.join(' '))) {
  const file = given.at(-1)!
  const user = /<key>UserName<\/key>\s*<(string|integer)>(.*)<\/\1>/.exec(readFileSync(file, 'utf8'))
  // The real one says this on standard output too.
  if (!user || (given.includes('-expect') && user[1] !== 'string')) {
    process.stdout.write(`${file}: Could not extract value, error: No value at that key path or invalid key path: UserName\n`)
    process.exit(1)
  }
  process.stdout.write(`${user[2]}\n`)
} else {
  const [from, to, ...more] = given.slice(7)
  if (given.slice(0, 7).join(' ') !== 'install -o root -g wheel -m 0644' || !from || !to || more.length > 0)
    refuse(1, `sudo: not a command of an install: ${given.join(' ')}`)
  copyFileSync(from, to)
  chmodSync(to, 0o644)
  if (existsSync(`${job}.after-copy`)) execFileSync('/bin/sh', [`${job}.after-copy`])
}
