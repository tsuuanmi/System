/**
 * The defaults table of the clocks (operator, 2026-12-02: "Clocks, one unit, one defaults table"): the named default of every timing value of
 * the built packages, in milliseconds, with its class and the one line that says why it has this value. A package reads its default from here,
 * so a value is changed in one place; a plugin whose operator may need another value takes it from its `Config` and falls back to this table.
 *
 * The classes (AGENTS.md, "No petty failures"):
 * - `poll`: how often to look again; a wait goes on while the thing waited for makes progress, so a poll is never a limit;
 * - `stall`: "no progress for N", the only way a wait is judged to have failed; any sign of life restarts it;
 * - `backstop`: a wide bound on something that gives no sign of progress (a grace before a kill, a probe of a tool); generous, because
 *   duration depends on load, the number of checks and the machine.
 * Durations that are domain rules (held longer than 12 hours is a finding, failed Works of the last 7 days...) are product behaviour, are not
 * here and stay where their rule is. Seconds appear only in files an operator writes that already say seconds (`timeoutSeconds` of
 * `.system/checks.yaml`, the `timeouts` of a web row).
 */

type Clock = { readonly ms: number; readonly kind: 'poll' | 'stall' | 'backstop'; readonly why: string }

const minute = 60_000

/** The table. The key is the name a package imports through `CLOCKS`. */
export const CLOCK_TABLE = {
  // Host and its clients
  callStallMs: {
    ms: 10 * minute,
    kind: 'stall',
    why: 'a call with no answer and no reply to a ping from the Host for this long is given up on; the Host answering pings is never cut',
  },
  laneQuietMs: {
    ms: 5 * minute,
    kind: 'stall',
    why: 'a commit lane section that runs longer than this is logged by name as a warning; nothing is cut or failed',
  },
  pingMaxMs: { ms: 30_000, kind: 'poll', why: 'how often a waiting client pings the Host, at most; shorter when the call stall window is' },
  stopGraceMs: { ms: 2_000, kind: 'backstop', why: 'how long a closing Host lets admitted calls finish before it drops the connections' },
  exitGraceMs: { ms: 10_000, kind: 'backstop', why: 'how long a stopped Host process may keep running before it logs what is open and exits' },
  upgradePollMs: { ms: 10_000, kind: 'poll', why: 'how often the Host looks at the disk for a new release under the install link' },
  holdPollMs: { ms: 2_000, kind: 'poll', why: 'how often the Host process follows the upgrade hold file' },
  socketRetryMs: { ms: 50, kind: 'poll', why: 'how soon a client tries a Host socket again that refused or is not there yet' },
  connectRetryMs: { ms: 3_000, kind: 'backstop', why: 'how long a client keeps trying a Host that is starting or upgrading before it says so' },
  clientRetryMs: { ms: 1_000, kind: 'poll', why: 'the first wait between retries of a patient read; it doubles up to `clientBackoffCapMs`' },
  clientBackoffCapMs: { ms: 10_000, kind: 'poll', why: 'the longest wait between retries of a patient read during an outage' },
  workPollMs: { ms: 1_000, kind: 'poll', why: 'how often `work wait` looks at a Work when the Host sends no notification' },
  taskPollMs: { ms: 2_000, kind: 'poll', why: 'how often `system mcp` tells a client to ask `tasks/get` again about a Work it holds as an MCP task' },
  approvalListPollMs: {
    ms: 2_000,
    kind: 'poll',
    why: 'how often `system mcp` looks again at the approval tools it left out of a list because the Host or the Operator socket did not answer',
  },
  probeQuietMs: { ms: 3_000, kind: 'stall', why: 'how long a Host probe of `system doctor` hears nothing before it calls the Host busy, not down' },
  // Work Controller and its Accounts
  attemptQuietReportMs: {
    ms: 10 * minute,
    kind: 'stall',
    why: 'a running attempt that reports nothing for this long is reported stalled by the Host, and still runs (the `stallMinutes` of the work row)',
  },
  attemptOutputStallMs: {
    ms: 60 * minute,
    kind: 'stall',
    why: 'an attempt whose output has not grown for this long is stopped and failed; wide, since a model turn can be slow (the `attemptStallMinutes` of the runtime-cli row)',
  },
  cancelPollMs: { ms: 250, kind: 'poll', why: 'how often a running step looks at whether its Work was cancelled' },
  quotaRetryMs: { ms: 5 * minute, kind: 'poll', why: 'how long a step waits for a free Account before it looks again when no reading says when one is free' },
  cpuRetryMs: { ms: 30_000, kind: 'poll', why: 'how long a step held by CPU pressure waits before it looks again' },
  accountLimitMs: { ms: 5 * 3_600_000, kind: 'backstop', why: 'how long an Account that was rate-limited without a reset time is left alone' },
  statusFetchMaxAgeMs: { ms: 3 * minute, kind: 'backstop', why: 'a fetch of the base branch is reused for the Gate this long' },
  // One attempt of an external process
  drainMs: {
    ms: 5_000,
    kind: 'backstop',
    why: 'after a process exits: how long its output may still be read and its group may still empty before what is left is killed',
  },
  attemptGraceMs: { ms: 30_000, kind: 'backstop', why: "how long a stopped attempt's process gets to end before it is killed" },
  attemptProgressMs: { ms: 500, kind: 'poll', why: "how often a Worker looks at the attempt's output for progress to report" },
  versionProbeGraceMs: { ms: 2_000, kind: 'backstop', why: 'the grace of a `--version` probe of a CLI before it is killed' },
  checkGraceMs: { ms: 5_000, kind: 'backstop', why: "the grace of a check's process after its abort signal, before it is killed" },
  // Quota readers
  quotaReadIdleMs: {
    ms: 2 * minute,
    kind: 'stall',
    why: 'a quota read that gets no output from its CLI for this long is "quota unknown" (the row\'s `quota.readIdleMs`)',
  },
  quotaProbeIdleMs: { ms: 5 * minute, kind: 'stall', why: 'a quota probe is a model turn, so it is given longer than a read to produce output' },
  quotaKillMs: { ms: 2_000, kind: 'backstop', why: "the grace of a quota reader's CLI before it is killed" },
  quotaTtlMs: { ms: 10 * minute, kind: 'poll', why: "how long a quota reading is reused before the CLI is asked again (the row's `quota.ttlMs`)" },
  quotaProbeStaleMs: {
    ms: 30 * minute,
    kind: 'poll',
    why: 'how old a reading from a rate-limit event may be before a probe is made, and the least time between probes',
  },
  displayStartMs: { ms: 60_000, kind: 'backstop', why: 'how long Xvfb may take to own its display number; the wait ends at once when it exits' },
  displayGraceMs: { ms: 10_000, kind: 'backstop', why: 'how long a display program may take to leave after SIGTERM before it is killed' },
  signInPollMs: { ms: 1_000, kind: 'poll', why: 'how often a sign-in window looks again at whether the operator has signed in' },
  signInClosePauseMs: {
    ms: 3_000,
    kind: 'backstop',
    why: 'how long a signed-in window stays open so that Chrome writes the session to the profile before it closes; fixed, because nothing on the page tells when the session is written',
  },
  displayPollMs: { ms: 25, kind: 'poll', why: 'how often the start of Xvfb is looked at for its display number' },
  failureShotRetryMs: { ms: 400, kind: 'poll', why: 'the pause between tries of the screenshot of a failed web attempt' },
  vncPollMs: { ms: 100, kind: 'poll', why: "how often the VNC server's socket is looked for while it starts" },
  signInServerGraceMs: {
    ms: 1_000,
    kind: 'backstop',
    why: "how long the sign-in server's connections may stay open after it is asked to close before they are closed",
  },
  processGonePollMs: { ms: 50, kind: 'poll', why: 'how often a web launch looks again at whether the process it stopped has gone' },
  agentStopPollMs: { ms: 20, kind: 'poll', why: "how often a stopped attempt's process is looked at to see whether it has exited" },
  holdFilePollMs: { ms: 50, kind: 'poll', why: 'how often the fake Worker looks at its hold file' },
  // Schedule
  scheduleHostWaitMs: {
    ms: 5 * minute,
    kind: 'backstop',
    why: 'how long a Scheduled pass waits for the Host to answer before it reports it down (it waits on while the Host is upgrading)',
  },
  scheduleHostWaitIntervalMs: { ms: 10_000, kind: 'poll', why: 'how often a Scheduled pass looks again while it waits for the Host' },
  notifyBackstopMs: {
    ms: 15_000,
    kind: 'backstop',
    why: 'how long a notifier (URL or command) may take before the pass stops waiting for it; a pass never fails on its notifier',
  },
  githubApiBackstopMs: {
    ms: 5 * minute,
    kind: 'backstop',
    why: "how long one GitHub API call of the publisher may take before it is ended (the effects row's `apiBackstopMs`)",
  },
  // Bootstrap and the verifiers
  docsCheckBackstopMs: {
    ms: 30 * minute,
    kind: 'backstop',
    why: 'how long `docs.py check` may run in the bootstrap check before it is killed (a hang is caught by this alone)',
  },
  namedTestBackstopMs: {
    ms: 30 * minute,
    kind: 'backstop',
    why: "how long one named test of `satisfied-tests-v1` may run (the verifiers row's `namedTestTimeoutSeconds`)",
  },
  chromeDownloadStallMs: {
    ms: 5 * minute,
    kind: 'stall',
    why: 'a fetch of the managed Chrome that receives no byte for this long is given up on; one that still receives is never cut',
  },
  toolProbeBackstopMs: { ms: 30_000, kind: 'backstop', why: "how long a `<tool> --version` probe (a check's pnpm, the browser) may take before it is killed" },
  checkBackstopMs: { ms: 20_000, kind: 'backstop', why: "time past a check's `timeoutSeconds` before the abort signal ends a `timeout` that itself hangs" },
  checkKillAfterMs: { ms: 10_000, kind: 'backstop', why: '`timeout -k`: time after the interrupt before a check still running is killed' },
} as const satisfies Record<string, Clock>

/** Each clock's default in milliseconds. */
export const CLOCKS: { readonly [K in keyof typeof CLOCK_TABLE]: number } = Object.fromEntries(
  Object.entries(CLOCK_TABLE).map(([name, clock]) => [name, clock.ms]),
) as { [K in keyof typeof CLOCK_TABLE]: number }
