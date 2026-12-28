---
summary: Add an Account or sign one in again, step by step - which section holds each kind's commands, who does each step and when to stop - and renew the operator's own Claude Code login.
related: ["[[docs/operations/setup]]"]
---

# Sign in an Account

For a new login, an Account that shows `signed-out` or a website login that ended. The
operator signs in; no login value is ever shown, typed on a command line or put in a
chat.

| Kind | How to sign in |
| --- | --- |
| Claude Code | [Add an Account](add-an-account.md) |
| Codex | [A Codex Account](add-an-account.md#a-codex-account) |
| Antigravity | [Sign in to the Antigravity CLI](connect-a-coordinator.md#sign-in-to-the-antigravity-cli) |
| Gemini | [Website credential](../../packages/website/docs/sign-in.md#copy-a-login) |
| ChatGPT | [Website credential](../../packages/website/docs/sign-in.md#copy-a-login), with its `userAgent` |
| DeepSeek | [DeepSeek](../../packages/website/docs/sign-in.md#copy-a-login) |
| Kimi | [Kimi](../../packages/website/docs/sign-in.md#copy-a-login) |
| Muse | [A Muse Account](add-a-muse-account.md) |

## Steps

For Antigravity, which has no Account number, do steps 1 and 3, then ask whether
it is signed in, as its section says.

1. **Which Account.** The Coordinator asks, the operator answers: the kind, new or
   again, the number and the email. The [numbers](add-an-account.md)
   say which number. To sign in again,
   [`account list`](../../packages/website/docs/sign-in.md#see-whose-login-it-is)
   names a website Account's email.
2. **Prepare.** The Coordinator reads the kind's section and tells the operator what
   it needs first, such as a Codex setting or muse-cli.
3. **Sign in.** The operator does it: a website in a private window of its own,
   `claude setup-token` in their own terminal, the Codex and Antigravity CLIs on the
   machine that keeps the login. For Codex, go on at step 5.
4. **Send** (Claude Code and websites). The Coordinator gives the operator the
   [command](send-a-login.md)
   for this Account; the operator runs it and says the count.
5. **One login, one Account.** For Muse the Coordinator
   [compares](../../packages/website/docs/sign-in.md#two-accounts-with-one-login)
   before storing; for Kimi it asks the operator for the email, and for Claude Code
   and Codex which login it is.
6. **Store and list.** The Coordinator
   [stores](send-a-login.md) a
   sent login (the operator, where the client may not read the file),
   [deletes its file](send-a-login.md) at once, also when the login
   is not kept, and lists a new Account as its section says.
7. **Look.** The Coordinator reads `worker list` and, for a website, `account list`,
   which also
   [finds a shared login](../../packages/website/docs/sign-in.md#two-accounts-with-one-login).

## Your own Claude Code login

The login your own sessions and `claude remote-control` use on a machine is not one of the
Accounts you add above. The operator renews it.

- **When it ends.** It has two end dates, and using Claude Code does not extend it: sign in again
  before the earlier one. A Remote Control session that outlives the login disconnects until you
  sign in again. (Read: [authentication](https://code.claude.com/docs/en/authentication.md),
  "Check when a stored login ends" and "After the login expires", 2026-12-26.)
- **Where to see it.** `claude auth status` prints `loginExpiresAt`. A `claude -p` run with text
  output prints `Warning: this sign-in` when the later date is under 10 days away (read, the same
  page). Seen on one Linux machine with Claude Code 2.1.358: that field, and the warning with two
  dates. The output also holds your email: keep it out of anything public.
- **Renew it** with `/login` in a session, or `claude auth login` (read, the same page). A token of
  `claude setup-token` cannot serve Remote Control (read:
  [Remote Control](https://code.claude.com/docs/en/remote-control.md)). Not tried: renewing while
  Remote Control servers run.
- **What it affects.** Your sessions and Remote Control. A Worker runs on it only while the
  `claude-code` row lists no Account, as `claude-code/1`
  ([the row](../../packages/runtime/docs/settings.md), read; what to do when it is
  [`signed-out`](../../packages/runtime/docs/settings.md#an-account-of-either-row)).
- **What it does not.** An Account you add for a Worker has a token or a login file of its own, which this
  renewal does not touch ([Renew a login](add-an-account.md#renew-a-login), read).

## Stop and tell the operator

- The count is `0`: the wrong value, or none, arrived.
- Another Account holds the login: say which number.
- The login is refused, or the Account is still `signed-out` after storing.
- A login value was pasted into the chat or printed: name it, do not repeat it, and
  ask the operator to end that session and sign in again.
- A step needs something that is missing: device code login not enabled, a command
  not installed, a file your permissions deny.
