---
summary: How to keep the settings, notes and Questions of a Host in a private Git repository without a login in it
related: ["[[packages/host/README]]", "[[docs/operations/back-up]]", "[[docs/operations/coordinator-notes]]"]
---
# Keep the Host home under version control

Git shows what changed in the settings and the files of the Projects, and undoes it. What each file of the Host home is, and which may be deleted, is in [its tree](../../packages/host/README.md#the-host-home).

**Never push this repository to a public remote; any remote must be private. A value from `.credentials.yaml` must never appear in a tracked file**: settings hold only the names of credentials.

This block works in the Host home, and prints what it commits:

```sh
(
set -e
cd "${SYSTEM_HOME:-$HOME/.system}"
git init
cat > .gitignore <<'EOF'
/.credentials.yaml*
/accounts/
/attachments/
/releases/
/source/
/source.set-aside-*/
/current
/.current-*
/bin/
/node/
/host.sock
/host*.lock
/state.sqlite*
/schedules/
/elsewhere/
/namespaces/
/logs/
/system-*.plist*
/ui/*
!/ui/schedules-aside.yml
/system-trial-*/
/system-muse-*/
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

It worked when `git ls-files` in the Host home names only these:

- `cordis.patch.yml`, and `reports.yml` when there is one;
- `projects/`, with the Questions of each Project;
- `.gitignore`, and `ui/schedules-aside.yml` when the dashboard keeps paused or deleted Schedules: stage that one yourself.

The rest is a login, state or code, or, as `ui/names.json`, can hold emails. The top-level `schedules/` is state, not Questions. **In a repository whose `.gitignore` lacks a line of the block, add it**: `system-trial-*/` and `system-muse-*/` too can hold a copy of a login.

After every change of a setting or a Question, stage the changed files, look at `git diff --cached` and commit. `git log` shows the changes, and `git revert <commit>` undoes one: keep no hand copies of settings.
