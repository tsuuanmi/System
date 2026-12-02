#!/usr/bin/env bash
# The one script of a new machine (docs/operations/install-and-update.md, "Install and start", Item install-1): from a clone of System, build the install
# `system update` would leave (`$SYSTEM_INSTALL`, default ~/.system: release/, releases/<commit>/, current) for the commit this
# clone has checked out, and write the profile with `system init`. It never enables or starts the Host. Needs git, corepack and
# the Node that package.json asks for (`engines.node`; a Node on PATH that does not fit is replaced by the newest one under ~/.nvm that does, as bin/system does).
# Set INSTALL_WEB=1 to also require Xvfb (the web Worker only).
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
install=${SYSTEM_INSTALL:-$HOME/.system}
fail() { echo "install: $*" >&2; exit 1; }

command -v git >/dev/null || fail "git is not installed: install it with your package manager"
git -C "$root" rev-parse --git-dir >/dev/null 2>&1 || fail "$root is not a git clone: run \`git clone <origin> && cd System\` first"
commit=$(git -C "$root" rev-parse HEAD)

# The Node the repository asks for (`engines.node` of package.json, through scripts/node-bin.ts): the one on PATH, else the newest that fits
# under ~/.nvm (service.mjs does the same at run time). A Node too old to run the .ts file is skipped like one that does not fit.
find_node() {
  local candidate bin
  for candidate in "$@"; do
    [ -x "$candidate" ] || continue
    bin=$("$candidate" "$root/scripts/node-bin.ts" "$root" 2>/dev/null) || continue
    if [ -n "$bin" ]; then echo "$bin/node"; else echo "$candidate"; fi
    return 0
  done
  return 1
}
node=$(find_node "$(command -v node || true)" $(ls -d "$HOME"/.nvm/versions/node/v*/bin/node 2>/dev/null | sort -V -r) || true)
[ -n "$node" ] || fail "the Node that package.json asks for (engines.node) is required: run \`nvm install 24\` (https://github.com/nvm-sh/nvm), then run this again"
export PATH="$(dirname "$node"):$PATH"
command -v corepack >/dev/null || fail "corepack not found beside $node: run \`nvm install 24\` or \`npm install -g corepack\`"
if [ "${INSTALL_WEB:-}" = 1 ]; then command -v Xvfb >/dev/null || fail "Xvfb is required for the web Worker: install the xvfb package"; fi

release="$install/releases/$commit"
mkdir -p "$install/releases"
if [ ! -d "$install/source/.git" ] && [ ! -f "$install/source/HEAD" ]; then
  origin=$(git -C "$root" remote get-url origin 2>/dev/null || echo "$root")
  git clone --quiet --no-checkout "$origin" "$install/source"
fi
# The commit may be one origin does not have (a branch not pushed yet): take it from this clone.
git -C "$install/source" cat-file -e "$commit^{commit}" 2>/dev/null || git -C "$install/source" fetch --quiet "$root" "$commit"
[ -d "$release" ] || git -C "$install/source" worktree add --quiet --detach "$release" "$commit"
echo "install: building $commit in $release"
(cd "$release" && corepack pnpm install --frozen-lockfile && corepack pnpm build)
ln -sfn "releases/$commit" "$install/current.new" && mv -T "$install/current.new" "$install/current"
# The entry is the `bin` field of packages/cli/package.json; the launcher it writes then follows `current`.
entry=$("$node" -e 'const d=process.argv[1]+"/packages/cli";const b=require(d+"/package.json").bin;console.log(d+"/"+(typeof b==="string"?b:b.system))' "$install/current")
"$node" "$entry" init
echo "install: done. Put $install/bin/system (the launcher system init wrote) on PATH as \`system\`, then run: systemctl --user enable --now system"
