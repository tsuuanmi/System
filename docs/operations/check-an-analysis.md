---
type: operations
status: active
summary: A Check for a project's own analysis - the run on the exact commit must give the recorded outputs. It guards against mistakes, stale outputs and unseen changes, not against a hostile candidate.
related: [operations/setup, operations/work-and-clients]
covers: [scripts/analysis-check.py]
---

# Run an analysis again as a Check

A Check is a shell command that the Host runs on a fresh checkout of the exact commit.
With [`analysis-check.py`](../../scripts/analysis-check.py) as that command, a Work passes
only when the Host's own run of the analysis gives the recorded outputs. The script needs
Python 3.8 or newer and `git`, and nothing to install. Any project may copy it.

It guards against mistakes, stale outputs and unseen changes. It is not a jail for a hostile
candidate: the command is the candidate's own code.

## Limits

- It is for small inputs and runs of minutes: every run computes everything again, within
  the time limit of the Check.
- It guards against mistakes, not against a hostile candidate.
- It does not judge the analysis. A person still judges whether it is right.
- A changed manifest passes and is only reported. Before the merge a person reads the
  manifest's difference in the pull request, where it is always whole; the report is short.
- A tolerance holds for every number of its file, counts and IDs too. Compare a file
  exactly where no number of it may move.
- With the [Check's sandbox](../../packages/verification/README.md) off, which is the
  default, the command can move the base ref, and the next Check then takes the candidate's
  script and compares with the candidate's manifest.
- Data of persons is out of scope: do not use it on such data.
- It pins what the manifest lists and nothing else. A file of the repository that the
  candidate changed and did not list is named in the report and does not fail the Check.
  A file outside git and a program the manifest leaves out can change unseen.
- Committed Python bytecode is not used, unless the command runs Python with `-I` or `-E`,
  which ignore the setting for it.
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
repository the Host checks out from: it is as current as the last fetch there. A project without a remote names `refs/heads/main`.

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
| `outputs` | At least one file the command writes, inside the checkout, its path in normal form (`results/a`, not `./results/a` or `x/../results/a`) and not a directory. |

An output has one of two comparisons:

- **Exact:** `sha256` is the hash of the output.
- **With a tolerance:** `expected` is a file of the recorded output and `sha256` its hash.
  The text between the numbers must be the same, and each pair of numbers must be within
  `rtol` (relative to the larger) or `atol` (absolute); give at least one. A number that
  touches a letter, as in `plate12`, is text. A number too large for a float must be the
  same text.

## What a run does

1. It hashes every pinned file. One that is missing or changed fails the run before the
   command starts.
2. It removes each output from the checkout, so that only the command's own file counts.
   Run it by hand only on a checkout whose outputs you may lose.
3. It runs the command, whose output goes to stderr, with `PYTHONPYCACHEPREFIX` set to an
   empty directory.
4. It hashes every pinned file again; one the command changed fails the run. It prints one
   line for each output: `same`, `within tolerance`, `DIFFERS` or `MISSING`. Any of the
   last two exits 1. The `same` and `within tolerance` lines come first; the `MISSING`,
   `DIFFERS` and `CHANGED` lines follow them, up to 20, then their count.
5. It ends stdout with its report, which the Check keeps however long the output is. The
   report compares with the commit where the branch left the base branch (their
   `git merge-base`), so what the base branch changed later is not in it; a base branch
   without a common commit is refused. It holds:
   - how the manifest differs from the one at that commit: a changed command, each
     changed or added tolerance (up to 40, then their count) and the number of other
     changes. A difference alone does not fail the Check.
   - the files that differ from that commit and are not in the manifest, such as an
     added module or a kept intermediate result: up to 20 names, then the count of the rest.

The recorded files and the manifest at that commit are read before the command starts.
