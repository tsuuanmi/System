---
summary: How to keep the settings, notes and Questions of a Host in a private Git repository without a login in it
related: ["[[docs/operations/back-up]]"]
---
# Keep the Host home under version control

Git shows what changed in the settings and the files of the Projects, and undoes it.

**Never push this repository to a public remote; any remote must be private. A value from `.credentials.yaml` must never appear in a tracked file**: settings hold only the names of credentials.

This block works in the [Host home](../../packages/host/docs/host-home.md), and prints what it commits:

```sh
(
set -e
cd "${SYSTEM_HOME:-$HOME/.system}"
git init
cat > .gitignore <<'EOF'
/*
!/.gitignore
!/cordis.patch.yml
!/reports.yml
!/projects/
!/ui/
/ui/*
!/ui/schedules-aside.yml
__pycache__/
EOF
for f in .gitignore cordis.patch.yml reports.yml projects; do
  if [ -e "$f" ]; then git add "$f"; fi
done
git config user.name >/dev/null || git config user.name "$(id -un)"
git config user.email >/dev/null || git config user.email "$(id -un)@localhost"
git diff --cached
git commit -m "Track Host settings and Project files"
)
```

It worked when `git ls-files` there names only `.gitignore`, `cordis.patch.yml`, `reports.yml` and `projects/`. Stage `ui/schedules-aside.yml`, the Schedules paused or deleted on the dashboard, yourself.

**In a repository with another `.gitignore`, give it these lines**: any other directory there can hold a copy of a login.

After every change of a setting or a Question, stage the changed files, look at `git diff --cached` and commit.
