#!/bin/bash
# Reopens the `claude remote-control` server of each project, one at a time, in a window of the tmux session claude-rc.
# The steps: docs/operations/reopen-remote-control.md
BIN=$HOME/.local/bin/claude LIST=${SYSTEM_HOME:-$HOME/.system}/remote-control.txt
WAIT=${REOPEN_WAIT:-60} # how often each wait looks, a second apart; the tests set it low

fail() { echo "ERROR: $*"; exit 1; }
servers() { # the servers of this user that work in directory $1
  local p a
  for p in $(pgrep -u "$(id -u)" -f remote-control); do
    a=(); mapfile -d '' -t a 2>/dev/null < "/proc/$p/cmdline"
    [[ ${a[0]##*/} == claude && ${a[1]} == remote-control && $(readlink "/proc/$p/cwd") == "$1" ]] && echo "$p"
  done
}

[[ $OSTYPE == linux* ]] || fail "this script reads /proc and runs on Linux alone: nothing was stopped"
[ $# -gt 0 ] || { mapfile -t listed < <(grep -v '^[[:space:]]*$' "$LIST" 2>/dev/null); set -- "${listed[@]}"; }
[ $# -gt 0 ] || fail "no project: name directories, or write them into $LIST"
[[ -L $BIN && -f $BIN && -x $BIN ]] || fail "$BIN is not a link to an installed program that can run: nothing was stopped"
for named; do [[ $named == /* && -d $named ]] || fail "$named: not an absolute path of a directory"; done
for named; do
  dir=$(readlink -f -- "$named"); [[ $dir -ef $named ]] || fail "$named: cannot be resolved to one directory" # $() drops a newline at the end
  old=$(servers "$dir")
  [[ $old != *$'\n'* ]] || fail "$dir: more than one server works there, processes ${old//$'\n'/ }"
  if [ -n "$old" ]; then
    args=$(tr '\0' ' ' < "/proc/$old/cmdline") && [[ $args != *" --no-create-session-in-dir "* ]] || fail "$dir: a stop of server $old could archive its sessions: it runs with --no-create-session-in-dir, or its options cannot be read"
    kill -INT "$old"
    for ((i = 0; i < WAIT; i++)); do [ -z "$(servers "$dir")" ] && break; sleep 1; done
    [ -z "$(servers "$dir")" ] || fail "$dir: the server did not stop within $WAIT seconds"
  fi
  run="$(printf %q "$BIN") remote-control; exec bash" at=${dir//\#/##} # tmux reads a `#` of -c as a format
  if tmux has-session -t =claude-rc 2>/dev/null; then pane=$(tmux new-window -d -P -F '#{pane_pid}' -t =claude-rc: -c "$at" "$run")
  else pane=$(tmux new-session -d -P -F '#{pane_pid}' -s claude-rc -c "$at" "$run"); fi || fail "$dir: no tmux window could be opened"
  for ((i = 0; i < WAIT; i++)); do sleep 1; new=$(servers "$dir"); [ -n "$new" ] && break; done
  sleep 3 # a server that cannot start ends soon
  after=$(servers "$dir")
  [[ $new != *$'\n'* && $after != *$'\n'* ]] || fail "$dir: more than one new server runs there, see the tmux session claude-rc"
  [[ -n $new && $after == "$new" && $(< "/proc/$new/status") == *$'\nPPid:\t'"$pane"$'\n'* ]] || fail "$dir: the window opened for it runs no server, see the tmux session claude-rc"
  echo "$dir: reopened"
done
