---
summary: Which page sets up, runs, updates or repairs System on a machine
related: ["[[docs/operations/install]]", "[[docs/operations/develop]]", "[[docs/operations/other-devices]]", "[[docs/operations/recovery-and-releases]]"]
---
# Set up System

Find your task here; each page has the steps. [Work on System itself](develop.md) is the page for a checkout: its tools, its Check and a Host that tries a change.

## Install with one command

On a new Linux machine, or as a trial on a Mac:

```sh
curl -fsSL https://raw.githubusercontent.com/tsuuanmi/System/main/install.sh | bash
```

[Install the Host](install.md) says what it needs, does and asks. On a Mac, a trial, also read [The Host on macOS](install-on-macos.md) and [what was tried there](add-a-machine.md#what-has-been-tried).

## Install the Host

A Host that carries Works runs from an install in the Host home, `~/.system`, and not from a checkout.

- [Install it by hand](install.md#by-hand), on Linux with systemd.
- [Start, stop, change or remove it](run-the-host.md).
- [Use a machine that others use too](install.md#on-a-machine-that-others-use).

## Connect a Coordinator

[Give a client the tools and skills of System](connect-a-coordinator.md): Claude Code or Antigravity, and [Codex](connect-codex.md). For a session on another device, use [a token](mcp-over-tailnet.md); without Tailscale, [an SSH key](connect-with-an-ssh-key.md).

## Add a Project

[Approve a repository](add-a-project.md), [try its Check by hand](prove-a-check.md) and give it its [Memory](add-a-project.md#give-it-its-memory). Approve only one that holds nothing sensitive.

## Remove a Project

[Take a repository off the Host](remove-a-project.md). It deletes nothing.

## Turn the sandbox on or off

[One line](turn-on-the-sandbox.md) confines the commands of Workers and the Checks. It is off by default, and they can then read and write what you can.

## Add an Account

- [A Claude Code or Codex login](add-an-account.md), [a Muse login](add-a-muse-account.md), or [the steps for every kind](sign-in-an-account.md).
- [Send a login to the Host's machine](send-a-login.md) without showing it.
- [Choose which steps an Account takes](give-an-account-work.md): reviews, brainstorms, engineering reports, research results.
- [Let the Host carry findings through](carry-findings-through.md) by itself.

## Open the dashboard

[Turn the page on](open-the-dashboard.md), at an address that only your devices reach.

## Back up every day

[A timer on Linux](back-up.md) or [a job on macOS](back-up-on-macos.md). [Keep the settings in Git](keep-the-host-home-in-git.md) as well.

## Update and go back

- [Update, or go back to an earlier release](update.md).
- Before going back, read [what closes the way back](what-closes-the-way-back.md).
- When the older release cannot read the store, [go back with a backup](go-back-with-a-backup.md).

## When something fails

[Find the message or the symptom](when-something-fails.md). `not connected` just after a start is normal: ask again after a minute.
