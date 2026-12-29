---
summary: How to run a repository's Check by hand before its first Task
---
# Run a Project's Check by hand

Do this on Linux before the first Task of [a new Project](add-a-project.md). **It runs the repository's code with your access**: use it only on a repository you would approve.

1. Save the block to a file and set its first lines to the workspace's row. Without `pullRequest`, leave `remote` and `base` empty. `ref` is the commit the Task would start from.
2. Add each variable of the `env` of the `checks` row to the `env -i` line as `NAME='value'`, each `'` in a value written `'\''`. That `env` reaches the Check of **every** repository: put no secret there that one of them should not see.
3. Run the file with `sh`, as the Host's user.

```sh
(
  repo=/home/me/workspaces/website
  run=$(cat <<'END_OF_CHECK'
npm ci && npm test
END_OF_CHECK
  )
  name='check'
  limit=600
  remote=origin
  base=main
  ref=HEAD

  [ -n "$run" ] || { echo "the Check has no command" >&2; exit 125; }
  host_path=$(sed -n 's/^Environment="PATH=\(.*\)"$/\1/p' "$HOME/.config/systemd/user/system-host.service" 2>/dev/null)
  [ -n "$host_path" ] || echo "no PATH in the Host's unit: this shell's is used, so a tool the Host lacks goes unnoticed" >&2
  scratch=$(mktemp -d) || exit 125
  group=
  clean() {
    trap '' HUP INT TERM
    [ -z "$group" ] || kill -s KILL -- "-$group" 2>/dev/null || kill -s KILL "$group" 2>/dev/null
    chmod -R u+rwx "$scratch" 2>/dev/null
    git -C "$repo" worktree remove --force "$scratch/work" 2>/dev/null
    rm -rf "$scratch"
  }
  trap clean EXIT
  trap 'exit 130' HUP INT TERM
  GIT_NO_REPLACE_OBJECTS=1 GIT_LFS_SKIP_SMUDGE=1 git -C "$repo" -c core.hooksPath=/dev/null worktree add --detach --quiet "$scratch/work" "$ref" || exit 125

  status=0
  cd "$scratch/work" || exit 125
  timeout -s INT -k 10 "$limit" env -i PATH="${host_path:-$PATH}" HOME="$HOME" ${LANG:+"LANG=$LANG"} CI=1 SYSTEM_CHECK_NAME="$name" GIT_NO_REPLACE_OBJECTS=1 \
    /bin/sh -c "$run" </dev/null & group=$!
  wait "$group" || status=$?
  kill -s KILL -- "-$group" 2>/dev/null
  group=
  git -C "$scratch/work" status --porcelain >&2
  case $status in
    0) echo "the Check passed" >&2 ;;
    124|137) echo "the Check was ended with status $status: the limit of $limit s, or a kill from outside" >&2 ;;
    *) echo "the Check failed with status $status" >&2 ;;
  esac

  destination=0
  wrong() { echo "destination: $1" >&2; destination=1; }
  if [ -n "$remote" ]; then
    url=$(git -C "$repo" config --get "remote.$remote.url")
    if [ -z "$url" ]; then
      wrong "the repository has no remote $remote"
    elif ! printf '%s\n' "$url" | grep -Eq '^(https://github\.com/|git@github\.com:|ssh://git@github\.com/)[^/[:space:]]+/[^/[:space:]]+/?$'; then
      wrong "the remote $remote is not a github.com URL that the Host accepts"
    else
      timeout --foreground -s KILL 60 env GIT_TERMINAL_PROMPT=0 git -C "$repo" ls-remote --exit-code "$remote" "refs/heads/$base" >/dev/null
      case $? in
        0) ;;
        2) wrong "the remote $remote has no branch $base" ;;
        *) wrong "the remote $remote could not be read" ;;
      esac
    fi
  fi
  [ "$status" -ne 0 ] || status=$destination
  exit "$status"
)
```

Exit 0: go on with [the settings](add-a-project.md#3-try-the-settings). Any other is the status of the Check, or 1 when only the destination is wrong. Lines that begin with `??` name what the Check left behind: ignore these files in the repository, or a Worker's change can take them in.

**This is not the Host's Check.** It has no [process namespace](../../packages/runtime/docs/process-namespace.md) and no [sandbox](turn-on-the-sandbox.md), has your `HOME` and logins, and always runs here.
