---
summary: Which page sets up, runs, updates or repairs System on a machine
---
# Set up System

For a checkout: [Work on System itself](install.md#from-a-checkout).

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

## After the Host

In this order: [connect a Coordinator](connect-a-coordinator.md) (or [a device](mcp-over-tailnet.md#add-a-device)), [add a Project](add-a-project.md), [sign in an Account](sign-in-an-account.md) and choose [which steps it takes](give-an-account-work.md), then [back up every day](back-up.md) and [update](update.md). The other pages: [Operations](README.md).

## When something fails

[Find the symptom](when-something-fails.md).
