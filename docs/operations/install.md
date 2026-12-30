---
summary: How to install a Host, with one command or by hand, also on a machine that others use, and what a checkout needs
covers: [install.sh]
---
# Install the Host

A Host that carries Works runs from an **install** in the Host home, `~/.system`, not from a checkout. `releases/<commit>` holds one release, `current` names the one that a start runs, and only [an update](update.md) moves it. To bring an existing store here, [move the Host](move-the-host.md) instead.

## With one command

```sh
curl -fsSL https://raw.githubusercontent.com/tsuuanmi/System/main/install.sh | bash
```

[`install.sh`](../../install.sh) installs and starts the Host, and prints what is left for you. For another role put `bash -s -- <options>` in place of `bash`:

| The machine is to | Options |
| --- | --- |
| Carry Checks and Attempts for a Host elsewhere | `--role worker --key '<public key>'`, then `--role worker`: [the steps](add-a-machine.md) |
| Only read a Host, or give it work | `--role client`: [the steps](mcp-over-tailnet.md#add-a-device) |

For a Host:

| Topic | Behaviour |
| --- | --- |
| Linux | x86_64 or aarch64, with glibc, systemd 236 or later, `curl` and `tar` with xz. Run it as an ordinary user in a login session |
| macOS | [A trial](install-on-macos.md): 13.5 or later, with Apple's Command Line Tools |
| Release | The head of `main`, or `bash -s -- --to <commit>` in place of `bash` |
| Node | Its own. Before a command of these pages that calls `node`: `export PATH=~/.system/node/v<version>/bin:$PATH` |
| sudo | It shows the commands and asks first |
| Look only | `bash -s -- --check` changes nothing, and says what is missing |
| Run again | It finishes a run cut short. It never updates or restarts a Host, nor replaces its unit or property list |

**Danger:** before you start a stopped Host with a command that the script prints, be sure that the Host was not moved to another machine. Two would run on copies of one store.

## By hand

For systemd. You need a checkout whose `origin` is the repository to follow, with [what it needs](#from-a-checkout) and its packages installed. For another Host home, set `SYSTEM_HOME` first.

1. Stop a `pnpm host serve` that still runs, once its Works have ended.
2. In the checkout, install the release and link its launcher:

   ```sh
   pnpm --silent host update && mkdir -p ~/.local/bin && ln -sf "${SYSTEM_HOME:-$HOME/.system}/bin/system" ~/.local/bin/system
   ```

3. [Write the unit](run-the-host.md#write-the-unit-again), which starts the Host.
4. Run `loginctl enable-linger "$USER"`, with `sudo` when that is refused: without it systemd stops the Host when you log out.

**It worked** when `system host status` says `"ready": true` and `root` is the release. It can take a minute or longer. `~/.local/bin` must be on your `PATH`.

## From a checkout

To try a change, the Host runs from a checkout on Linux: [the commands](../../.agents/project.md#commands). It needs Node.js 24.22.3 or a later 24 release with Corepack, bubblewrap 0.4.0 or later (`bwrap --dev-bind / / --unshare-pid --proc /proc true` must exit 0, or no Host starts), Git 2.31 or later (2.41 for the Check), Python 3.8 or later and, to run a Work, a signed-in Worker CLI, with `gh` for a workspace with `pullRequest`.

To run a Work from it:

1. **Approve a workspace.** Run `mkdir -p -m 700 ~/.system` and write `cordis.patch.yml` in it with [the row of a Project](add-a-project.md#2-add-the-row) for the repository. For System itself its Check is `corepack pnpm install --frozen-lockfile && node --run check`. Leave `pullRequest` out until an Account offers [`review.finding`](add-an-account.md#choose-which-steps-it-takes).
2. **Serve:** `pnpm host serve`, ready once it prints `{"listening":`.
3. [Write the Task](write-a-task.md) and [submit it](submit-and-follow.md), with `pnpm --silent system` for `system`; a `development` Work also needs `--repository <absolute path of the repository>`.

## On a machine that others use

First, as the user the Host is for, and before [the dashboard](open-the-dashboard.md#before-you-turn-it-on):

```sh
chmod go-w ~
umask 077    # in your shell profile too
mkdir -p -m 700 "${SYSTEM_HOME:-$HOME/.system}"
```

Serve the dashboard [over a socket](../../packages/ui/docs/run-by-hand.md#over-a-socket).

- Give each [`root`](turn-on-the-sandbox.md), the `commandHome` and a [cache of the Check](../../packages/verification/docs/containment.md#turn-it-on) a directory of your own with mode 700.
- Every user can read command lines: put no secret in the command of a Check.
- Exit 3 without a Host of your own: another user may hold the lock.
