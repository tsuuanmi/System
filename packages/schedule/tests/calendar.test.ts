/** The calculation the schedule row makes itself on macOS, with the real `systemd-analyze` as the oracle where it exists. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import { localCalendar, systemdCalendar } from '../src/calendar.ts'
import { apply, createSchedules, parseCalendar, parseTimes, type ScheduleService } from '../src/index.ts'

/** The major version of the machine's `systemd-analyze`, or nothing where there is none. */
const systemd = (() => {
  try {
    return Number(/^systemd (\d+)/.exec(execFileSync('systemd-analyze', ['--version'], { encoding: 'utf8' }))?.[1])
  } catch {
    return undefined
  }
})()
const noOracle = systemd === undefined && 'needs Linux with systemd-analyze'
// At a daylight saving change systemd releases differ, and the calculation follows 245.
const notOracleForChanges = systemd !== 245 && 'needs Linux with systemd 245, whose daylight saving behaviour is followed'

function zone(t: TestContext, name: string): void {
  const before = process.env.TZ
  t.after(() => {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  })
  process.env.TZ = name
}

const local = localCalendar(Date.now)
const times = async (at: string, after: string, count: number) => parseTimes(await local(at, { after, count }))

/**
 * Without a step or a listed day that runs past the end of its field: up to 262 systemd can leave out the first value that
 * follows one, and which it leaves out differs between releases. The test of a step's end has the values of those.
 */
const FORMS = [
  '*-*-* 0/3:00:00',
  '*-*-* 00..08:20:00',
  '*-*-* *:03/15:00',
  '*-*-* 08/2:40:00',
  '*-*-* *:*:0/2',
  '*-*-* 2:30:00',
  '*-*-* *:30:00',
  '*-*-* 2,3:00,30:00',
  'Mon..Fri *-*-* 09:00:00',
  'sat,Sunday, *-*-* 6,18:15:30',
  '*-*-1,15 12:00:00',
  '*-1/3-31 0:0:0',
  'Mon *-02-29 00:00:00',
  '2027-01-01 00:00:00',
  '*-02-30 00:00:00',
  '2020-*-* 0:0:0',
]

async function same(forms: string[], bases: string[], count = 12): Promise<void> {
  const asked = forms.flatMap((at) => bases.map((after) => ({ at, after })))
  // At most eight systemd-analyze calls at a time.
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let one; (one = asked.shift()); ) {
        const { at, after } = one
        const expected = parseTimes(await systemdCalendar(at, { after, count }))
        assert.deepEqual(await times(at, after, count), expected, `${at} after ${after} in ${process.env.TZ}`)
      }
    }),
  )
}

for (const name of ['UTC', 'Asia/Ho_Chi_Minh']) {
  test(`the calculation gives the times systemd-analyze gives in ${name}`, { skip: noOracle }, async (t) => {
    zone(t, name)
    await same(FORMS, ['2026-01-01T00:00:00.000Z', '2026-12-31T16:59:59.000Z', '2027-02-28T23:40:00.000Z'])
  })
}

// Each change of 2026 and 2027, from before it, at it, and inside the hour that is skipped or repeated.
const CHANGES = [
  '2026-03-28T00:00:00.000Z',
  '2026-03-29T00:30:00.000Z',
  '2026-03-29T00:59:59.000Z',
  '2026-03-29T01:00:00.000Z',
  '2026-10-24T22:00:00.000Z',
  '2026-10-25T00:30:00.000Z',
  '2026-10-25T00:59:59.000Z',
  '2026-10-25T01:00:00.000Z',
  '2026-10-25T01:30:00.000Z',
  '2027-03-28T00:00:00.000Z',
  '2027-10-31T00:00:00.000Z',
]

test('the calculation gives the times systemd-analyze gives across both daylight saving changes of Europe/Berlin', { skip: notOracleForChanges }, async (t) => {
  zone(t, 'Europe/Berlin')
  await same([...FORMS, '*-*-* 0/2:30:00', '*-*-* *:*:00', 'Sun *-*-* 2..4:0/20:00'], CHANGES)
})

// The values systemd 245 gives, so a machine without it holds the calculation to them.
test('a local time that does not exist or exists twice is read as systemd 245 reads it', async (t) => {
  zone(t, 'Europe/Berlin')
  const at = (hour: string) => `2026-${hour}:00.000Z`
  for (const [expression, after, expected] of [
    ['*-*-* 2:30:00', '03-28T00:00', ['03-28T01:30', '03-30T00:30']],
    ['*-*-* *:30:00', '03-29T00:00', ['03-29T00:30', '03-29T01:30', '03-29T02:30']],
    // An hour jumped to that the clock skips is read as the one after it.
    ['*-*-* 0/2:30:00', '03-29T00:30', ['03-29T02:30', '03-29T04:30']],
    ['*-*-* 2:00/30:00', '03-29T00:00', ['03-30T00:00', '03-30T00:30']],
    ['*-*-* 2:30:00', '10-24T22:00', ['10-25T00:30', '10-26T01:30']],
    ['*-*-* *:30:00', '10-25T00:30', ['10-25T02:30', '10-25T03:30']],
    ['*-*-* *:30:00', '10-25T01:00', ['10-25T01:30', '10-25T02:30']],
  ] as const)
    assert.deepEqual(await times(expression, at(after), expected.length), expected.map(at), `${expression} after ${after}`)
  // Asked from winter, the repeated time is the first one: the offset is that of the last time read.
  assert.deepEqual(await times('*-10-25 2:30:00', at('01-15T00:00'), 1), [at('10-25T00:30')])
  // A step that ends at the end of the first of the repeated hours goes on to the next hour, not back.
  assert.deepEqual(await times('*-*-* *:*:2/46', '2026-10-25T00:59:50.000Z', 2), ['2026-10-25T02:00:02.000Z', '2026-10-25T02:00:48.000Z'])
})

// The values systemd 255 gives, but for the last.
test('a step ends with its field, so midnight and every other first value are kept', async (t) => {
  for (const [name, expression, after, expected] of [
    ['Asia/Ho_Chi_Minh', '*-*-* 0/5:00:00', '2026-01-01T00:00', ['01-01T03:00:00', '01-01T08:00:00', '01-01T13:00:00', '01-01T17:00:00', '01-01T22:00:00']],
    ['UTC', '*-*-* 0/5:00:00', '2026-01-01T12:00', ['01-01T15:00:00', '01-01T20:00:00', '01-02T00:00:00', '01-02T05:00:00']],
    ['UTC', '*-*-* *:*:2/46', '2026-01-01T00:00', ['01-01T00:00:02', '01-01T00:00:48', '01-01T00:01:02']],
    ['UTC', '*-*-* *:0/25:00', '2026-01-01T00:30', ['01-01T00:50:00', '01-01T01:00:00']],
    ['UTC', '*-*-4/12 21:50:13', '2026-01-17T00:00', ['01-28T21:50:13', '02-04T21:50:13']],
    ['UTC', '26..28-6..8-1/10 23:59:59', '2026-07-22T00:00', ['07-31T23:59:59', '08-01T23:59:59']],
    // A listed day past the end of its month leaves no first day of the next one out.
    ['UTC', '*-*-2,31 12:00:00', '2026-02-02T13:00', ['03-02T12:00:00', '03-31T12:00:00']],
    // Releases up to 262 leave this midnight out, where a step runs past the end of a month too.
    ['UTC', '*-*-* 0/5:00:00', '2026-02-28T16:00', ['02-28T20:00:00', '03-01T00:00:00']],
  ] as const) {
    zone(t, name)
    assert.deepEqual(
      await times(expression, `${after}:00.000Z`, expected.length),
      expected.map((time) => `2026-${time}.000Z`),
      `${expression} in ${name}`,
    )
  }
  zone(t, 'UTC')
  assert.deepEqual(await times('*-1/5-01 00:00:00', '2026-07-01T00:00:00.000Z', 2), ['2026-11-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'])
})

test('a year of two digits is of 1970 to 2069, and no step leads past 2199', async (t) => {
  zone(t, 'UTC')
  assert.deepEqual(await times('69-01-01 00:00:00', '1969-06-01T00:00:00.000Z', 1), ['2069-01-01T00:00:00.000Z'])
  assert.deepEqual(await times('70-01-01 00:00:00', '1969-06-01T00:00:00.000Z', 1), ['1970-01-01T00:00:00.000Z'])
  assert.deepEqual(await times('2190/5-01-01 00:00:00', '2190-06-01T00:00:00.000Z', 3), ['2195-01-01T00:00:00.000Z'])
})

// A user namespace lets a process without root put its own /etc/localtime in place.
const noOwnEtc = (() => {
  try {
    execFileSync('unshare', ['-rm', 'mount', '-t', 'tmpfs', 'none', '/etc'], { stdio: 'ignore' })
    return false
  } catch {
    return 'needs Linux with unprivileged mount namespaces'
  }
})()

test("a change of the machine's time zone moves the next time of a running process", { skip: noOwnEtc }, () => {
  const script = `
    import { symlinkSync, unlinkSync } from 'node:fs'
    import { localCalendar, machineZone } from ${JSON.stringify(new URL('../src/calendar.ts', import.meta.url).href)}
    const next = () => localCalendar(() => Date.parse('2026-06-01T00:00:00Z'))('*-*-* 09:00:00')
    const before = await next()
    const zone = machineZone()
    if (zone !== machineZone()) throw new Error('the zone did not change')
    unlinkSync('/etc/localtime')
    symlinkSync('/usr/share/zoneinfo/Asia/Ho_Chi_Minh', '/etc/localtime')
    if (zone === machineZone()) throw new Error('the change of zone is not seen')
    const moved = machineZone()
    process.env.TZ = ':/etc/localtime'
    if (machineZone() !== moved) throw new Error('the file that TZ names is not read')
    delete process.env.TZ
    process.stdout.write(before + await next())`
  const env = { ...process.env }
  delete env.TZ
  const output = execFileSync(
    'unshare',
    [
      '-rm',
      'sh',
      '-c',
      'mount -t tmpfs none /etc && ln -s /usr/share/zoneinfo/Europe/Berlin /etc/localtime && exec "$0" "$@"',
      process.execPath,
      '--input-type=module',
      '-e',
      script,
    ],
    { env, encoding: 'utf8' },
  )
  assert.deepEqual(parseTimes(output), ['2026-06-01T07:00:00.000Z', '2026-06-01T02:00:00.000Z'])
})

test('the calculation leaves TZ as it was', async (t) => {
  zone(t, '')
  for (const set of ['Europe/Berlin', '', undefined]) {
    if (set === undefined) delete process.env.TZ
    else process.env.TZ = set
    await local('*-*-* 09:00:00')
    assert.equal(process.env.TZ, set)
  }
})

test('the next time is strictly after the clock, to the second', async (t) => {
  zone(t, 'UTC')
  for (const now of ['2026-01-01T03:00:00.000Z', '2026-01-01T03:00:00.900Z', '2026-01-01T05:59:59.999Z']) {
    assert.equal(parseCalendar(await localCalendar(() => Date.parse(now))('*-*-* 0/3:00:00')), '2026-01-01T06:00:00.000Z', now)
  }
})

const INVALID = [
  '*-*-* 24:00:00',
  '*-*-* 0:60:00',
  '*-*-* 0:0:60',
  '*-13-* 0:0:0',
  '*-*-0 0:0:0',
  '*-*-32 0:0:0',
  '2200-*-* 0:0:0',
  '100-*-* 0:0:0',
  '*-*-* 8..2:00:00',
  '*-*-* 5..5:00:00',
  '*-*-* 0/0:00:00',
  '*-*-* 20/5:00:00',
  '*-*-* */2:00:00',
  '*-*-* 1,:00:00',
  'Fri..Mon *-*-* 0:0:0',
  'Mond *-*-* 0:0:0',
  ' *-*-* 1:00:00',
  '*-*-*\t1:00:00',
  'nonsense',
]
/** Forms systemd reads and the calculation does not. */
const UNSUPPORTED = [
  'daily',
  'weekly',
  '*-*-* 1..5/2:00:00',
  '*-*-* 1:00',
  '1:00:00',
  '*-*-*',
  '*-*-* 1:00:00 UTC',
  '*-*~1 0:0:0',
  '*-*-* 0:0:0.5',
  'Mon-Fri *-*-* 1:00:00',
  'Mon',
]

test('an unsupported or invalid expression is refused with a reason that names it', async () => {
  for (const at of [...INVALID, ...UNSUPPORTED]) {
    await assert.rejects(
      local(at),
      (error: Error) => error.message.startsWith(`calendar expression '${at}' `) && /(not supported|invalid): \S/.test(error.message),
      JSON.stringify(at),
    )
  }
})

function home(t: TestContext): string {
  const home = mkdtempSync(join(tmpdir(), 'system-calendar-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return home
}

test('the row shows a refused expression and one that never elapses apart', async (t) => {
  const schedules = [
    ['wrong', 'daily'],
    ['never', '*-02-30 00:00:00'],
  ].map(([name, at]) => ({ name, at, project: 'P', workflow: 'brainstorm' }))
  const row = createSchedules(
    { schedules },
    {
      home: home(t),
      now: Date.now,
      calendar: local,
      work: {
        submit: async () => {
          throw new Error('not called')
        },
        show: () => undefined,
      },
    },
  )
  await row.tick()
  const [wrong, never] = row.status()
  assert.match(wrong!.reason!, /^calendar expression 'daily' is not supported: /)
  assert.equal(never!.reason, 'calendar expression never elapses')
})

test('the row computes the times itself on macOS and asks systemd-analyze on Linux', async (t) => {
  zone(t, 'UTC')
  const directory = home(t)
  const bin = join(directory, 'bin')
  const asked = join(directory, 'asked')
  mkdirSync(bin)
  writeFileSync(
    join(bin, 'systemd-analyze'),
    `#!/bin/sh\necho "$SYSTEMD_LOG_COLOR $@" >> '${asked}'\n[ "$2" != wrong ] || { echo 'Failed to parse calendar specification' >&2; exit 1; }\necho 'Next elapse: Tue 2999-01-01 00:00:00 UTC'\n`,
    {
      mode: 0o755,
    },
  )
  const before = {
    PATH: process.env.PATH,
    SYSTEMD_LOG_COLOR: process.env.SYSTEMD_LOG_COLOR,
    SYSTEM_HOME: process.env.SYSTEM_HOME,
    platform: Object.getOwnPropertyDescriptor(process, 'platform')!,
  }
  t.after(() => {
    process.env.PATH = before.PATH
    if (before.SYSTEMD_LOG_COLOR === undefined) delete process.env.SYSTEMD_LOG_COLOR
    else process.env.SYSTEMD_LOG_COLOR = before.SYSTEMD_LOG_COLOR
    if (before.SYSTEM_HOME === undefined) delete process.env.SYSTEM_HOME
    else process.env.SYSTEM_HOME = before.SYSTEM_HOME
    Object.defineProperty(process, 'platform', before.platform)
  })
  process.env.PATH = `${bin}${delimiter}${before.PATH}`
  // A reason that every client reads holds no terminal escape, whatever the Host was started with.
  process.env.SYSTEMD_LOG_COLOR = '1'
  const next = async (platform: NodeJS.Platform, at = '2199-06-01 00:00:00') => {
    Object.defineProperty(process, 'platform', { ...before.platform, value: platform })
    process.env.SYSTEM_HOME = join(directory, platform, at)
    let row: ScheduleService | undefined
    apply(
      {
        work: { show: () => undefined },
        provide: (_: string, service: ScheduleService) => {
          row = service
        },
        effect: () => {},
      } as unknown as Context,
      { schedules: [{ name: 'nightly', project: 'P', workflow: 'brainstorm', at }] },
    )
    await row!.tick()
    return row!.status()[0]
  }
  assert.deepEqual(await next('darwin'), { name: 'nightly', nextAt: '2199-06-01T00:00:00.000Z' })
  assert.equal(existsSync(asked), false, 'macOS starts no systemd-analyze')
  assert.deepEqual(await next('linux'), { name: 'nightly', nextAt: '2999-01-01T00:00:00.000Z' })
  assert.equal(readFileSync(asked, 'utf8'), '0 calendar 2199-06-01 00:00:00\n')
  assert.deepEqual(await next('linux', 'wrong'), { name: 'nightly', reason: 'systemd-analyze calendar: Failed to parse calendar specification' })
})
