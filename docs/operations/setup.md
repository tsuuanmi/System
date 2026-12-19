---
type: operations
status: active
summary: Install the toolchain and the workspace, run the Check, and boot an empty Host from a checkout.
related: [operations/execution-and-portability, architecture/component-boundaries, RES-0010, governance/bootstrap]
---

# Set up a development workspace

Do this once per machine to build System from a checkout. The result is an
**empty Host**: DSH booted from the Profile with DSH's own rows and System's `host`
row, and no Work, Worker or caller yet. It is a run from the checkout, not an
install: install, upgrade and rollback come with a distributable release.

## Prerequisites

| Need | Version | Note |
| --- | --- | --- |
| Linux | | The only platform exercised so far. |
| Node.js | 24.22.3 or a later 24 release | The floor DSH declares. `.nvmrc` names the line. |
| Corepack | the one shipped with Node | Provides the pnpm version named in `package.json`. |
| Git, Python 3.8 or later | | For the [documentation checks](../governance/bootstrap.md#check-a-change). |

## Steps

Run from the repository root.

```sh
nvm install && nvm use            # or select Node 24 your own way
corepack enable                   # puts the pinned pnpm on PATH
pnpm install --frozen-lockfile    # about 70 packages; no dependency install script runs
pnpm check                        # the Check: typecheck, then every test
pnpm host check                   # boot the Host's Profile and print its readiness
```

## Expected result

`pnpm check` ends with `fail 0` in about 5 seconds; its boot tests each start a
real Host in a temporary home. `pnpm host check` exits 0 and prints:

```json
{
  "ready": true,
  "rows": [
    { "id": "storage", "name": "@deepseek-ai/dsh-storage", "state": "mounted" },
    { "id": "sandbox", "name": "@deepseek-ai/dsh-sandbox-local", "state": "disabled" }
  ]
}
```

with one entry for each row the
[host package](../../packages/host/README.md#rows) lists. The `sandbox` row is
disabled by the [Development Profile](../architecture/component-boundaries.md#profile-and-the-development-phase).

## Where a Host keeps its state

In the Host home: `SYSTEM_HOME`, or `~/.system`. A boot creates `state.sqlite`
there and leaves anything else in it alone. Set `SYSTEM_HOME` to a scratch
directory to try something without touching that home; the tests always do. The
launcher never uses `~/.dsh` or a `DSH_HOME` from the environment, so a DSH
installation on the same machine is left alone. Your own settings go in
`cordis.patch.yml` in the Host home. The [host package](../../packages/host/README.md#the-host-home) owns
the details.

## Agent tools

[`.agents/README.md`](../../.agents/README.md) lists the skills a coding agent
uses in this repository and the one plugin to install. `pnpm install` links DSH's
documentation skill for them.

## When something fails

| Symptom | Cause and fix |
| --- | --- |
| `ERR_PNPM_UNSUPPORTED_ENGINE` on install | The shell's Node is older than the floor. Select Node 24 and run the install again. |
| `ERR_PNPM_IGNORED_BUILDS` after adding a dependency | The new dependency has an install script. Decide it in `allowBuilds` in `pnpm-workspace.yaml`; the default answer is `false`. |
| `pnpm host check` exits 1 | A row is `not mounted`. The boot names it and its reason on stderr; the report names it on stdout. |
| A boot test fails with status `null` | The Host did not exit within the test's bound. Run `SYSTEM_HOME=$(mktemp -d) pnpm host check` to see why. |
| The boot stops on `cordis.patch.yml` | Your overrides in the Host home cannot be applied. The message names the file; fix or remove it. |

An older Node only warns outside the install: a Host was seen to boot on
Node 22, which DSH does not support. Check `node --version` before trusting a run.
