---
summary: A Check for a project's own analysis - the run on the exact commit must give the recorded outputs
covers: [scripts/analysis-check.py]
related: ["[[docs/operations/prove-a-check]]"]
---
# Run an analysis again as a Check

With [`analysis-check.py`](../../scripts/analysis-check.py) as its Check, a Work passes only when the Host's own run of the analysis on the exact commit gives the recorded outputs. It needs Python 3.8 or newer and `git`.

## Limits

- It is for small inputs and runs of minutes: every run computes everything again, within the time limit of the Check.
- It does not guard against a hostile candidate: with the [Check's sandbox](../../packages/verification/README.md) off, the default, the command can move the base ref, and with it the script and manifest of the next Check.
- **Do not use it on data of persons.**
- A changed manifest passes and is only reported: a person reads its difference before the merge, and judges the analysis.
- It pins only what the manifest lists. A file outside git or a program that is not listed can change unseen.
- A lock file is pinned, not installed: the command installs from it. Python run with `-I` or `-E` may use committed bytecode.

## Set it up

Put the script, as `analysis-check.py`, and `analysis.json` in the root of the project on the base branch. Name this as the workspace's Check command, with your base branch:

```sh
script=$(git show refs/remotes/origin/main:analysis-check.py) && python3 -I -c "$script" analysis.json refs/remotes/origin/main
```

Keep the script from the base branch and `-I`: a candidate could otherwise change its own Check. The ref is as current as the last fetch in the repository the Host checks out from. Without a remote, name `refs/heads/main`. With the sandbox on, list the directory of an outside input under `readable` of the `checks` row.

## The manifest

```json
{
  "command": ["python3", "fit.py", "/data/plate.csv"],
  "seed": 7,
  "code": {"fit.py": "<sha256>"},
  "inputs": {"/data/plate.csv": "<sha256>"},
  "parameters": {},
  "lock": {"uv.lock": "<sha256>"},
  "outputs": {
    "results/table.csv": {"sha256": "<sha256>"},
    "results/fit.json": {"expected": "expected/fit.json", "sha256": "<sha256>", "rtol": 1e-9, "atol": 0}
  }
}
```

Every field is required.

- `command`: run without a shell in the root of the checkout.
- `seed`: an integer or `null`, which the command reads from `ANALYSIS_SEED`.
- `code`, `inputs`, `parameters`: files with their hashes, by a path from the root, or an absolute one outside git. Only `code` must name one.
- `lock`: lock files with their hashes. Or instead `container`: an image `name@sha256:<digest>` that `command` holds.
- `outputs`: at least one file the command writes inside the checkout.

An output is compared exactly by its `sha256`, or with a tolerance: `expected` is a recorded file, `sha256` its hash, and each number must be within `rtol` (relative) or `atol` (absolute) while the text between is the same. A tolerance holds for every number of the file, IDs too.

## What a run does

It fails when a pinned file is missing or changed, before or after the command, or when an output `DIFFERS` or is `MISSING`. It reports how the manifest changed on the branch, and which changed files are not in it.

**It deletes each output from the checkout** before the command: by hand, run it only where you may lose them.
