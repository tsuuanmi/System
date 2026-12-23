---
name: add-machine
description: Use when the operator wants System to reach another machine of theirs, Linux or a Mac, for Checks or for a Host there, and when such a machine is taken away again. Orders what to ask the operator and what the Coordinator checks itself.
---

# Add another machine

Every command and what its answer means is in
[Add another machine](../../../docs/operations/add-a-machine.md). Give the operator its
**Operator** commands with the placeholders filled in; run the others yourself on the
Host's machine.

## 1. Ask, in this order

1. Which machine, Linux or a Mac, and what for? Compare with
   [what comes next](../../../docs/operations/add-a-machine.md#what-comes-next) before
   anything is made: some purposes are not possible yet.
2. [Before you start](../../../docs/operations/add-a-machine.md#before-you-start): is the
   account's name free? For a Mac, is FileVault on, and may the machine stay away after a
   power cut? Is Remote Login on already, and for whom?
3. Make the [key](../../../docs/operations/add-a-machine.md#1-make-the-key) if there is
   none, then ask for the [account](../../../docs/operations/add-a-machine.md#2-make-the-account).
   Send the public key only, and ask for no password.
4. Ask for the [address](../../../docs/operations/add-a-machine.md#3-name-the-machine) and
   the [fingerprint](../../../docs/operations/add-a-machine.md#4-compare-and-pin-the-host-key),
   read on the machine itself.

## 2. Check yourself

1. [Name the machine](../../../docs/operations/add-a-machine.md#3-name-the-machine) in the ssh
   configuration of the Host's user.
2. Compare the fingerprint with the one offered to the Host's machine and with one pinned
   before, then pin the key.
3. Run the whole [connection test](../../../docs/operations/add-a-machine.md#5-test-the-connection).
   "It connects" is not enough: the account must also have no administrator rights.
4. Go on with the purpose the operator named, and nothing else.
5. Write the machine, its purpose and the operator's answers in the
   [project's notes](../../../docs/operations/coordinator-notes.md), never in the repository.

## Stop and tell the operator when

- the name `system` is taken there;
- the fingerprints differ, or a pinned key has changed;
- the account turns out to have administrator rights;
- a step needs `sudo`: it is theirs to run;
- a login of a provider would go to the machine: each needs their word for that Account.

Done when each line of the connection test has the answer it must have and the notes name
the machine. To take it back, follow [Undo](../../../docs/operations/add-a-machine.md#undo)
in its order.
