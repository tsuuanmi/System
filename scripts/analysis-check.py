#!/usr/bin/env python3
"""Run an analysis again from its manifest, and pass only when it gives the recorded outputs.

usage: analysis-check.py MANIFEST BASE    (in the root of the checkout; BASE is the ref of the base branch)

The manifest, and how to name this script in a Check: docs/operations/check-an-analysis.md of System.
Python 3.8 or newer, the standard library and git.
"""
import hashlib
import json
import math
import os
import re
import subprocess
import sys
import tempfile

FIELDS = ("command", "seed", "code", "inputs", "parameters", "lock", "container", "outputs")
PINNED = ("code", "inputs", "parameters", "lock")
# A number that touches no letter, digit or second point: `plate12` and `1.2.3` are text, a full stop is not.
NUMBER = re.compile(r"(?<![\w.])[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?(?!\w|\.\w)")
# How many failures after the run, and how many tolerances and unlisted files in the report, are named: all of it stays
# within the end of the output that a Check keeps.
FAILURES, TOLERANCES, UNLISTED = 20, 40, 20


class Refused(Exception):
    pass


def require(holds, reason):
    if not holds:
        raise Refused(reason)


def digest(path):
    value = hashlib.sha256()
    with open(path, "rb") as file:
        for chunk in iter(lambda: file.read(1 << 20), b""):
            value.update(chunk)
    return value.hexdigest()


def read(path):
    with open(path, "rb") as file:
        return file.read()


def place(path):
    """Where a path leads, the last name of it not followed."""
    path = os.path.normpath(path)
    return os.path.join(os.path.realpath(os.path.dirname(path) or "."), os.path.basename(path))


def validate(manifest):
    require(isinstance(manifest, dict), "the manifest is not an object")
    for field in manifest:
        require(field in FIELDS, "unknown field %s" % field)
    command = manifest.get("command")
    require(isinstance(command, list) and command and all(isinstance(a, str) for a in command), "command must be a list of strings")
    require("seed" in manifest and (manifest["seed"] is None or type(manifest["seed"]) is int), "seed must be an integer or null")
    require(("lock" in manifest) != ("container" in manifest), "give exactly one of lock or container")
    for field in PINNED:
        if field != "lock" or field in manifest:
            require(isinstance(manifest.get(field), dict), "%s must map each file to its sha256" % field)
    require(manifest["code"], "code names no file")
    if "lock" in manifest:
        require(manifest["lock"], "lock names no file")
    else:
        image = manifest["container"]
        require(isinstance(image, str) and re.search(r"@sha256:[0-9a-f]{64}$", image), "container must be name@sha256:<digest>")
        require(any(image in argument for argument in command), "the command does not name the container")
    outputs = manifest.get("outputs")
    require(isinstance(outputs, dict) and outputs, "outputs must name at least one file")
    root = os.path.realpath(".")
    pinned = {os.path.realpath(path) for field in PINNED for path in manifest.get(field, {})}
    for path, how in outputs.items():
        # Removed and opened as written, so it is checked as written.
        require(os.path.normpath(path) == path, "output %s is not in its normal form %s" % (path, os.path.normpath(path)))
        target = place(path)
        require(not os.path.isabs(path) and target != root and os.path.commonpath([root, target]) == root, "output %s is outside the checkout" % path)
        require(target not in pinned, "%s is both a pinned file and an output" % path)
        require(not os.path.isdir(path), "output %s is a directory" % path)
        require(isinstance(how, dict) and "sha256" in how, "output %s needs a sha256" % path)
        if set(how) == {"sha256"}:
            continue
        require("expected" in how and set(how) <= {"sha256", "expected", "rtol", "atol"} and ("rtol" in how or "atol" in how),
                "output %s takes sha256 alone, or expected, sha256 and rtol or atol" % path)
        for name in ("rtol", "atol"):
            value = how.get(name, 0)
            require(type(value) in (int, float) and math.isfinite(value) and value >= 0, "output %s: %s must be a number, 0 or more" % (path, name))


def unpinned(manifest):
    """A line for each pinned file that is missing or changed."""
    lines = []
    files = [(field, path, value) for field in PINNED for path, value in manifest.get(field, {}).items()]
    files += [("expected", how["expected"], how["sha256"]) for how in manifest["outputs"].values() if "expected" in how]
    for field, path, value in files:
        if not os.path.isfile(path):
            lines.append("MISSING: %s (%s)" % (path, field))
        elif digest(path) != value:
            lines.append("CHANGED: %s (%s: its sha256 is not the manifest's)" % (path, field))
    return lines


def difference(recorded, got, rtol, atol):
    """(why `got` is not `recorded` within the tolerance or None, how many numbers they hold)."""
    try:
        recorded, got = recorded.decode(), got.decode()
    except UnicodeDecodeError:
        return "not UTF-8 text", 0
    if NUMBER.split(recorded) != NUMBER.split(got):
        return "the text between the numbers differs", 0
    pairs = list(zip(NUMBER.findall(recorded), NUMBER.findall(got)))
    for index, (a, b) in enumerate(pairs):
        x, y = float(a), float(b)
        # Two numbers too large for a float are both infinity: only the same text makes them equal.
        if a != b and not (math.isfinite(x) and math.isfinite(y) and math.isclose(x, y, rel_tol=rtol, abs_tol=atol)):
            return "number %d is %s, recorded %s" % (index + 1, b, a), len(pairs)
    return None, len(pairs)


def run(manifest):
    validate(manifest)
    broken = unpinned(manifest)
    if broken:
        print("\n".join(broken))
        return 1
    outputs = manifest["outputs"]
    # Read before the command runs, which may write these files.
    recorded = {path: read(how["expected"]) for path, how in outputs.items() if "expected" in how}
    for path in outputs:
        if os.path.lexists(path):
            os.remove(path)
    env = dict(os.environ)
    env.pop("ANALYSIS_SEED", None)
    if manifest["seed"] is not None:
        env["ANALYSIS_SEED"] = str(manifest["seed"])
    sys.stdout.flush()
    # An empty cache: Python compiles each module from its source, whatever bytecode the checkout holds.
    with tempfile.TemporaryDirectory() as cache:
        env["PYTHONPYCACHEPREFIX"] = cache
        # To stderr: stdout is this script's, and ends with its report.
        code = subprocess.run(manifest["command"], env=env, stdout=2).returncode
    failures = unpinned(manifest)
    if code != 0:
        print("FAILED: the command exited %d" % code)
        report_failures(failures)
        return 1
    for path, how in outputs.items():
        if not os.path.isfile(path):
            failures.append("MISSING: %s (the command did not write it)" % path)
        elif "expected" not in how:
            if digest(path) == how["sha256"]:
                print("same: %s (exact sha256)" % path)
            else:
                failures.append("DIFFERS: %s (exact sha256)" % path)
        else:
            rtol, atol = how.get("rtol", 0), how.get("atol", 0)
            why, numbers = difference(recorded[path], read(path), rtol, atol)
            if why is None:
                print("within tolerance: %s (%d numbers, rtol %r, atol %r)" % (path, numbers, rtol, atol))
            else:
                failures.append("DIFFERS: %s (%s; rtol %r, atol %r)" % (path, why, rtol, atol))
    report_failures(failures)
    return 1 if failures else 0


def report_failures(failures):
    """After what passed, so that the end of the output, which a Check keeps, holds what failed."""
    for line in failures[:FAILURES]:
        print(line)
    if len(failures) > FAILURES:
        print("  and %d more failures" % (len(failures) - FAILURES))


def git(*args):
    return subprocess.run(("git",) + args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)


def differing(commit):
    """The files of the checkout that are not as in `commit`: changed, removed or added."""
    names = set()
    for args in (("diff", "--name-only", "--no-renames", "--relative", "-z", commit), ("ls-files", "--others", "--exclude-standard", "-z")):
        result = git(*args)
        require(result.returncode == 0, "git %s failed" % args[0])
        names.update(os.fsdecode(name) for name in result.stdout.split(b"\0") if name)
    return sorted(names)


def listed(manifest):
    """Each file the manifest names, also of a manifest that `validate` refuses."""
    for field in PINNED + ("outputs",):
        entries = manifest.get(field) if isinstance(manifest, dict) else None
        if isinstance(entries, dict):
            yield from entries
            yield from (how["expected"] for how in entries.values() if isinstance(how, dict) and isinstance(how.get("expected"), str))


def leaves(value, path=()):
    if isinstance(value, dict):
        for key, inner in value.items():
            yield from leaves(inner, path + (key,))
    else:
        yield path, json.dumps(value)


def clip(text, limit=100):
    return text if len(text) <= limit else text[:limit] + "..."


def printable(name):
    """A name of the candidate on one line, in ASCII, so that it cannot pass for a line of the report."""
    return clip(json.dumps(name)[1:-1])


def report(manifest, before, base):
    """Says how the manifest differs from `before`, the text of the one on the base branch, or None."""
    if before is None:
        print("THE MANIFEST DIFFERS from %s, which has none: read all of it" % base)
        return
    try:
        old = dict(leaves(json.loads(before)))
    except ValueError:
        print("THE MANIFEST DIFFERS from %s, whose manifest is not JSON: read all of it" % base)
        return
    new = dict(leaves(manifest))
    changed = [path for path in set(old) | set(new) if old.get(path) != new.get(path)]
    if not changed:
        print("manifest: the same as on %s" % base)
        return
    print("THE MANIFEST DIFFERS from %s: read its whole difference in the pull request" % base)
    command = [path for path in changed if path == ("command",)]
    # The removed ones last, so that the bound drops them first.
    tolerances = sorted((path for path in changed if len(path) == 3 and path[0] == "outputs" and path[2] in ("rtol", "atol")),
                        key=lambda path: (path not in new, path))
    for path in command + tolerances[:TOLERANCES]:
        limit = 400 if path in command else 30
        values = (clip(side.get(path, "(absent)"), limit) for side in (old, new))
        print("  %s: %s -> %s" % ((" > ".join(map(printable, path)),) + tuple(values)))
    if len(tolerances) > TOLERANCES:
        print("  and %d more tolerances" % (len(tolerances) - TOLERANCES))
    other = len(changed) - len(command) - len(tolerances)
    if other:
        print("  other changes: %d" % other)


def report_unlisted(files, base):
    if not files:
        return
    print("files that differ from %s and are not in the manifest, which nothing checks: %d" % (base, len(files)))
    for name in files[:UNLISTED]:
        print("  %s" % printable(name))
    if len(files) > UNLISTED:
        print("  and %d more" % (len(files) - UNLISTED))


def main(argv):
    if len(argv) != 2:
        print("usage: analysis-check.py MANIFEST BASE", file=sys.stderr)
        return 2
    path, base = argv
    try:
        manifest = json.loads(read(path))
        found = git("rev-parse", "--verify", "--quiet", base + "^{commit}")
        require(found.returncode == 0, "there is no base branch %s here" % base)
        tip = found.stdout.decode().strip()
        # What the base branch changed since the branch left it is not the candidate's.
        fork = git("merge-base", tip, "HEAD")
        require(fork.returncode == 0, "the base branch %s and HEAD have no common commit" % base)
        commit = fork.stdout.decode().strip()
        since = base if commit == tip else base + " where the branch left it"
        # Read before the command runs, which may move the ref and write files.
        shown = git("show", "%s:./%s" % (commit, path))
        named = {place(name) for name in [path, *listed(manifest)]}
        unlisted = [name for name in differing(commit) if place(name) not in named]
    except (OSError, ValueError, Refused) as error:
        print("REFUSED: %s" % error)
        return 1
    try:
        status = run(manifest)
    except (OSError, Refused) as error:
        print("REFUSED: %s" % error)
        status = 1
    # Last, so that it is in the end of the output, which a Check keeps.
    report(manifest, shown.stdout if shown.returncode == 0 else None, since)
    report_unlisted(unlisted, since)
    return status


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
