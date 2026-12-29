#!/usr/bin/env python3
"""Holds the documents to docs/governance/documentation.md, which says what each rule is for.

  docs.py check [path...]  every rule, or only on the Markdown files under these paths
  docs.py trace <file>     the pages that describe a source file; for a page, the pages related to it
  docs.py impact <base>    the pages whose source changed since <base>, and that neither changed nor were waived

Exit codes: 0 success, 1 a fault, 2 a usage error, 3 `trace` of a file that no page covers.
Python 3.8 or later and Git; no other dependency.
"""
import fnmatch
import os
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent.parent
SECTIONS = ["How it works", "Contract", "Find what you need", "Settings", "Code", "Connected"]
REQUIRED = ["How it works", "Contract", "Code", "Connected"]
FIELDS = {"summary", "covers", "related", "id", "status", "date"}
README_WORDS, PAGE_WORDS = 700, 900
# Records keep their whole reasoning, and `gate` reads the merge rule from sections of the last one.
ANY_LENGTH = re.compile(r"docs/research/|docs/operations/work-and-clients\.md$")
PAGE = re.compile(r"docs/.+\.md$|packages/README\.md$|packages/[^/]+/(README|docs/.+)\.md$")
SOURCE = re.compile(r"packages/[^/]+/(src|bin|workflows)/")
# A bare target holds what is escaped, and parentheses in pairs, here to a depth of 32, as GitHub's own reader does.
BARE = r"(?:\\.|[^()\s\\])"
for _ in range(32):
    BARE = rf"(?:\\.|[^()\s\\]|\({BARE}*\))"
LINK = re.compile(rf"\]\(\s*(<[^>\n]*>|{BARE}+)(?:\s+(?:\"[^\"]*\"|'[^']*'|\([^)]*\)))?\s*\)")
RECORD = re.compile(r"docs/research/([A-Z]+-\d+)-")
# A page and a reason, which the Host may have wrapped to the next line but not to a trailer, and not the `<reason>` of the message below.
WAIVER = re.compile(r"(?im)^[ \t]*docs-unchanged:[ \t]*(\S+)[ \t]+[-—–]+(?:[ \t]+|[ \t]*\n(?![\w-]+:))[^\s<*#-]")


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, check=True, stdout=subprocess.PIPE, universal_newlines=True).stdout


def read(path):
    return (ROOT / path).read_text(encoding="utf-8")


def split(path):
    """The fields of a page, each a list, and its text. No field can have the name of a fault, which holds a colon."""
    text, fields = read(path), {}
    front = re.match(r"---\n(.*?)\n---\n", text, re.S)
    if front:
        for line in front[1].splitlines():
            key, _, value = line.partition(":")
            value = value.strip()
            if not value or line[0] in " \t-":
                fields.setdefault("unread:", []).append(line.strip())
                continue
            if key in fields:
                fields.setdefault("twice:", []).append(key)
            listed = value.startswith("[") and value.endswith("]") and not value.startswith("[[")
            fields[key] = [v.strip().strip("\"'") for v in (value[1:-1].split(",") if listed else [value]) if v.strip()]
        text = text[front.end():]
    return fields, text


def prose(text):
    return re.sub(r"(?ms)^[ \t]*(```+|~~~+).*?^[ \t]*\1[ \t]*$", "", text)


def shown(text):
    """A text with a sign that is no word in place of each comment, since what follows one on its line begins no heading."""
    return re.sub(r"(?s)(`[^`\n]*`)|<!--.*?-->", lambda found: found[1] or "\0", prose(text))


def words(text):
    """What is shown of a text and is not code."""
    return re.sub(r"`[^`\n]*`", "", shown(text))


def links(text):
    """The targets of the links in a text, without the escapes of Markdown."""
    return [re.sub(r"\\([!-/:-@\[-`{-~])", r"\1", raw.strip("<>")) for raw in LINK.findall(words(text))]


def anchors(path):
    """The anchors GitHub gives the headings of a file."""
    found, seen = set(), {}
    for heading in re.findall(r"(?m)^ {0,3}#{1,6} +(.+?)(?: +#+)? *$", shown(split(path)[1])):
        heading = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", heading)
        slug = re.sub(r"[^\w\- ]", "", heading.lower()).strip().replace(" ", "-")
        found.add(f"{slug}-{seen[slug]}" if slug in seen else slug)
        seen[slug] = seen.get(slug, 0) + 1
    # Whichever begins first holds the other: a tag in a code span is text, and so is a backtick in a tag.
    tags = re.finditer(r'(`+)(?!`)[^\n]*?(?<!`)\1(?!`)|<a (?:id|name)="([^"]+)"', shown(read(path)))
    return found | {tag[2] for tag in tags if tag[2]}


def section(text, name):
    found = re.search(rf"(?ms)^## {re.escape(name)}\n(.*?)(?=^## |\Z)", text)
    return found[1] if found else ""


def covered(path, fields):
    return any(fnmatch.fnmatchcase(path, pattern) for pattern in fields.get("covers", []))


class Docs:
    def __init__(self):
        listed = git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0")
        self.files = sorted({path for path in listed if path and (ROOT / path).is_file()})
        self.markdown = [path for path in self.files if path.endswith(".md") and not (ROOT / path).is_symlink()]
        self.pages = {path: split(path) for path in self.markdown if PAGE.match(path)}

    def related(self, page):
        return [re.sub(r"^\[\[|\]\]$", "", raw).split("|")[0] + ".md" for raw in self.pages[page][0].get("related", [])]

    def check(self, under):
        faults = []
        chosen = lambda path: not under or any(u == "." or path == u or path.startswith(u + "/") for u in under)
        known = {}
        doors = {"README.md", "AGENTS.md", "docs/README.md", *("/".join(file.split("/")[:2]) + "/README.md" for file in self.files if SOURCE.match(file))}
        faults += [f"{door}: missing" for door in sorted(doors) if door not in self.files and chosen(door)]
        for path in filter(chosen, self.markdown):
            for raw in links(split(path)[1]):
                if re.match(r"[A-Za-z][\w+.-]*:", raw):
                    continue
                file, _, anchor = unquote(raw).partition("#")
                target = os.path.relpath((ROOT / path).parent.joinpath(file) if file else ROOT / path, ROOT)
                if target.startswith("..") or not (ROOT / target).exists():
                    faults.append(f"{path}: broken link {raw}")
                elif anchor and (ROOT / target).is_dir():
                    faults.append(f"{path}: no such heading {raw}")
                elif anchor and target.endswith(".md"):
                    if target not in known:
                        known[target] = anchors(target)
                    if anchor not in known[target]:
                        faults.append(f"{path}: no such heading {raw}")
        for page in filter(chosen, self.pages):
            faults += [f"{page}: {fault}" for fault in self.page(page)]
        for file in filter(SOURCE.match, filter(chosen, self.files)):
            if not any(covered(file, fields) for fields, _ in self.pages.values()):
                faults.append(f"{file}: no page has it in `covers`")
        return faults

    def page(self, page):
        fields, text = self.pages[page]
        package = re.match(r"packages/[^/]+(?=/)", page)
        front = package and page == f"{package[0]}/README.md"
        if not fields.get("summary"):
            yield "no `summary`"
        for line in fields.get("unread:", []):
            yield f"a field is `name: value` or `name: [a, b]` on one line: {line}"
        for name in fields.get("twice:", []):
            yield f"the field `{name}` stands twice"
        for name in fields.keys() - FIELDS - {"unread:", "twice:"}:
            yield f"no page has a field `{name}`"
        record = RECORD.match(page)
        for other in self.pages if record else []:
            if other != page and RECORD.match(other) and RECORD.match(other)[1] == record[1]:
                yield f"{record[1]} is the ID of {other}"
        if record and (fields.get("id") != [record[1]] or not fields.get("status")):
            yield f"a record has `id: {record[1]}` and a `status`"
        for target in self.related(page):
            if target not in self.files:
                yield f"`related` names no page: {target}"
        for pattern in fields.get("covers", []):
            if pattern.endswith("*"):
                yield f"`covers` names files, not a whole directory: {pattern}"
            elif not fnmatch.filter(self.files, pattern):
                yield f"`covers` names no file: {pattern}"
        words, most = len(text.split()), README_WORDS if front else PAGE_WORDS
        if words > most and not ANY_LENGTH.match(page):
            yield f"{words} words, at most {most}"
        door = f"{package[0]}/README.md" if package else os.path.dirname(page) + "/README.md"
        doors = [door] if package else sorted({door, "docs/README.md"} - {page})
        if page != (door if package else "docs/README.md") and page != "packages/README.md" and not any(self.links(d, page) for d in doors):
            yield f"no link from {' or '.join(doors)}"
        if package:
            yield from self.names(package[0], section(text, "Settings") if front else text if page.endswith("/settings.md") else "")
        if front:
            names = re.findall(r"(?m)^## (.+)$", prose(text))
            if names != [s for s in SECTIONS if s in names]:
                yield f"its sections are not {', '.join(SECTIONS)}, in this order: {', '.join(names)}"
            for name in REQUIRED:
                if name not in names:
                    yield f"no section {name}"
            for file in re.findall(r"`((?:src|bin|tests|workflows)/[^`\s]+)`", section(text, "Code")):
                if not any(fnmatch.filter(self.files, f"{package[0]}/{file.rstrip('/')}{end}") for end in ("", "/*")):
                    yield f"no such file: {file}"

    def links(self, door, page):
        return door in self.pages and any(
            os.path.normpath(os.path.join(os.path.dirname(door), raw.split("#")[0])) == page for raw in links(self.pages[door][1]))

    def names(self, package, text):
        """The settings a table names, in the first column under `Field` or `Setting`, are words of the package's source."""
        source = "\n".join(read(f) for f in self.files if f.startswith(package + "/") and SOURCE.match(f) and f.endswith((".ts", ".yml")))
        for table in re.findall(r"(?m)^\| (?:Field|Setting) \|.*\n\|.*\n((?:\|.*\n?)*)", text):
            for cell in re.findall(r"(?m)^\| (.+?) \|", table):
                for name in re.findall(r"\w+", " ".join(re.findall(r"`([^`]+)`", cell))):
                    if not re.search(rf"\b{name}\b", source):
                        yield f"the setting `{name}` is not in the source"

    def trace(self, file):
        if file in self.pages:
            return sorted({*self.related(file), *(page for page in self.pages if file in self.related(page))})
        return [page for page, (fields, _) in self.pages.items() if covered(file, fields)]

    def impact(self, base):
        base = git("merge-base", base, "HEAD").strip()
        changed = {p for p in (git("diff", "-z", "--name-only", "--no-renames", base) + git("ls-files", "-z", "--others", "--exclude-standard")).split("\0") if p}
        waived = set(WAIVER.findall(git("log", f"{base}..HEAD", "--format=%B") + "\n" + os.environ.get("PR_BODY", "")))
        for page, (fields, _) in self.pages.items():
            hits = [path for path in sorted(changed) if covered(path, fields)]
            if hits and page not in changed and page not in waived:
                yield (f"{page}: describes {', '.join(hits)}, which changed. Read it and correct it; if it is still true, "
                       f"say so in a commit: Docs-Unchanged: {page} — <reason>")


def main(args):
    command, rest = (args[0], args[1:]) if args else ("", [])
    if command not in ("check", "trace", "impact") or (command != "check" and len(rest) != 1):
        print(__doc__, file=sys.stderr)
        return 2
    docs = Docs()
    if command == "trace":
        found = docs.trace(rest[0])
        print("\n".join(found) if found else f"no page covers {rest[0]}", file=sys.stdout if found else sys.stderr)
        return 0 if found else 3
    paths = [os.path.relpath(path, ROOT) if os.path.isabs(path) else os.path.normpath(path) for path in rest] if command == "check" else []
    for path in paths:
        if path != "." and not any(file == path or file.startswith(path + "/") for file in docs.files):
            print(f"no file of the repository: {path}", file=sys.stderr)
            return 2
    faults = docs.check(paths) if command == "check" else list(docs.impact(rest[0]))
    if faults:
        print("\n".join(faults), file=sys.stderr)
        return 1
    print(f"{len(docs.pages)} pages, no fault")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
