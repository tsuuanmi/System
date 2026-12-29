---
summary: Which page sets up, runs, updates or repairs System on a machine
---
# Set up System

For a checkout: [Work on System itself](develop.md).

## Install with one command

```sh
curl -fsSL https://raw.githubusercontent.com/tsuuanmi/System/main/install.sh | bash
```

That is a Host. For another role put `bash -s -- <options>` in place of `bash`:

| The machine is to | Options |
| --- | --- |
| Run System | none: [what it needs and does](install.md) |
| Carry Checks and Attempts for a Host elsewhere | `--role worker --key '<public key>'`, then `--role worker`: [the steps](add-a-machine.md) |
| Only read a Host, or give it work | `--role client`: [the steps](mcp-over-tailnet.md#add-a-device) |

With `--check` it changes nothing: it says what is there and what is missing, and exits 1 when something is. What only an administrator or another account can read it marks `unknown`. Run again, each role finishes what is missing, as far as its lines say that the script does it. What needs `sudo` it shows and asks first. It prints no token and no private key, signs in no Account and writes no settings of a Host: it prints what is left to you.

A Mac is a trial: [its page](install-on-macos.md), [what was tried](add-a-machine.md#on-a-mac).

## Install the Host

[By hand](install.md#by-hand). Then [start, stop, change or remove it](run-the-host.md).

## Connect a Coordinator

[On the Host's machine](connect-a-coordinator.md), or [from another device](other-devices.md).

## Add a Project

[Approve a repository](add-a-project.md) that holds nothing sensitive, [try its Check](prove-a-check.md), or [remove one](add-a-project.md#remove-a-project).

## Add an Account

[Sign in](sign-in-an-account.md), then choose [which steps it takes](give-an-account-work.md).

## Back up every day

[On Linux](back-up.md) or [macOS](back-up.md#a-job-on-a-mac), and [the settings in Git](keep-the-host-home-in-git.md).

## When something fails

[Find the symptom](when-something-fails.md). `not connected` just after a start is normal for a minute.

## More

- [Turn the sandbox on](turn-on-the-sandbox.md). It is off by default: Workers and Checks can then read and write what you can.
- [Open the dashboard](open-the-dashboard.md).
- [Update](update.md), and [what closes the way back](what-closes-the-way-back.md).
