---
type: operations
status: active
summary: A Check for a project's own analysis - a manifest pins the command and what it reads, and the Work passes only when the run on the exact commit gives the recorded outputs.
related: [operations/setup, operations/work-and-clients]
covers: [scripts/analysis-check.py]
---

# Run an analysis again as a Check

A Check is a shell command that the Host runs on a fresh checkout of the exact commit.
With [`analysis-check.py`](../../scripts/analysis-check.py) as that command, a Work passes
only when the Host's own run of the analysis gives the recorded outputs. The script needs
Python 3.8 or newer and `git`, and nothing to install. Any project may copy it.

## Limits

- It is for small inputs and runs of minutes: every run computes everything again, within
  the time limit of the Check.
- It does not judge the analysis. A person still judges whether it is right, and reads
  each change of the manifest.
- Data of persons is out of scope: do not use it on such data.
- It pins what the manifest lists and nothing else. A module, a data file or a program the
  analysis uses and the manifest leaves out can change unseen.
- A lock file is pinned, not installed: the command installs from it (for example
  `uv run --locked`). A container digest is only required to stand in the command.

## Set it up

1. Copy the script to the root of the project as `analysis-check.py`.
2. Write `analysis.json` beside it.
3. Put both on the base branch.
4. Name this as the Check command of the workspace, with your base branch:

```sh
script=$(git show refs/remotes/origin/main:analysis-check.py) && python3 -I -c "$script" analysis.json refs/remotes/origin/main
```

The command takes the script from the base branch, so a candidate that edits the script
changes nothing in its own Check. `-I` keeps a file of the candidate, such as a
`hashlib.py`, from standing in for a module of Python. Keep both. The ref is read from the
repository the Host checks out from: it is as current as the last fetch there, and this
guards against what a candidate holds, not against whoever can move that repository's refs.
A project without a remote names `refs/heads/main`.

With the Check's sandbox on, list the directory of an input outside the repository under
`readable` of the [`checks` row](../../packages/verification/README.md).

## The manifest

```json
{
  "command": ["python3", "fit.py", "/data/assay/plate.csv"],
  "seed": 7,
  "code": {"fit.py": "<sha256>"},
  "inputs": {"/data/assay/plate.csv": "<sha256>"},
  "parameters": {"parameters.json": "<sha256>"},
  "lock": {"uv.lock": "<sha256>"},
  "outputs": {
    "results/table.csv": {"sha256": "<sha256>"},
    "results/fit.json": {"expected": "expected/fit.json", "sha256": "<sha256>", "rtol": 1e-9, "atol": 0}
  }
}
```

Every field is required, and another field is refused. A hash is what `sha256sum` prints.

| Field | Holds |
| --- | --- |
| `command` | The program and its arguments, run without a shell in the root of the checkout. |
| `seed` | An integer, or `null`. The command reads it from `ANALYSIS_SEED`. |
| `code`, `inputs`, `parameters` | Each file with its hash. `code` names at least one; the others may be `{}`. A path is relative to the root, or absolute for a file outside git. |
| `lock` or `container` | The environment, one of the two: lock files with their hashes, or an image as `name@sha256:<digest>` that an argument of `command` holds. |
| `outputs` | At least one file the command writes, inside the checkout. |

An output has one of two comparisons:

- **Exact:** `sha256` is the hash of the output.
- **With a tolerance:** `expected` is a file of the recorded output and `sha256` its hash.
  The text between the numbers must be the same, and each pair of numbers must be within
  `rtol` (relative to the larger) or `atol` (absolute); give at least one. A number that
  touches a letter, as in `plate12`, is text.

## What a run does

1. It reports how the manifest differs from the one on the base branch: each changed
   command, hash and tolerance. A difference alone does not fail the Check, so read these
   lines in the Check's output before the merge.
2. It hashes every pinned file. One that is missing or changed fails the run before the
   command starts.
3. It removes each output from the checkout, so that only the command's own file counts.
   Run it by hand only on a checkout whose outputs you may lose.
4. It runs the command and prints one line for each output: `same`, `within tolerance`,
   `DIFFERS` or `MISSING`. Any of the last two exits 1.
