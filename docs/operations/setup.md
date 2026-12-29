---
summary: Which page sets up, runs, updates or repairs System on a machine
---
# Set up System

For a checkout: [Work on System itself](develop.md).

## Install with one command

```sh
curl -fsSL https://raw.githubusercontent.com/tsuuanmi/System/main/install.sh | bash
```

[What it needs and does](install.md). A Mac is a trial: [its page](install-on-macos.md), [what was tried](add-a-machine.md#on-a-mac).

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
