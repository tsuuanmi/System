#!/bin/bash
# Moves this machine's `claude remote-control` servers to the Claude Code that `claude` leads to, one project at a time,
# each in a pane of the tmux session claude-rc. The steps: docs/operations/reopen-remote-control.md
S=claude-rc BIN=$HOME/.local/bin/claude LOCK=$HOME/.local/share/claude-rc.lock
SYS=${SYSTEM_HOME:-$HOME/.system} LIVE=projectThreadSessionIds PARKED=parkedProjectThreadSessionIds
SAVE=$HOME/.local/share/claude-backup/rc-$(date +%m%d-%H%M%S)-$$

refuse() { echo "ERROR: $*"; exit 1; }
end() { exec 9>&-; exec bash; }
stop() { echo "ERROR: $*"; echo "The projects after this one were not touched."; end; }
server() { # is process $1 a remote-control server of this user
  [ -O "/proc/$1" ] || return 1
  local a; mapfile -d '' -t a 2>/dev/null < "/proc/$1/cmdline"
  [ "${a[1]}" = remote-control ] && [ "$(basename -- "${a[0]}")" = claude ]
}
servers() { # the servers of directory $1: they work in it, or its record $2 names them
  local p named; named=$(field "$2" pid)
  for p in $(pgrep -u "$(id -u)" -f remote-control); do
    server "$p" && { [ "$(readlink "/proc/$p/cwd")" = "$1" ] || [ "$p" = "$named" ]; } && echo "$p"
  done
}
live() { local c; for c in $(pgrep -P "$1"); do server "$c" && echo "$c" && return 0; done; return 1; }
wide() { tmux set-option -w -t "=$S:rc" window-size manual && tmux resize-window -t "=$S:rc" -x 200 -y 60; } # room for every pane, also when the screen is a phone
pane() { # the pane tagged $1; -u keeps a path's letters outside ASCII in any locale
  tmux -u list-panes -s -t "=$S" -F '#{pane_id} #{pane_pid} #{@rc}' 2>/dev/null |
    while read -r i p tag; do [ "$tag" = "$1" ] && echo "$i $p" && break; done
}
record() { python3 -c 'import re,sys
print(sys.argv[1] + "/.claude/projects/" + re.sub("[^a-zA-Z0-9]", "-", sys.argv[2]) + "/bridge-pointer.json")' "$HOME" "$1"; }
form() { python3 -c 'import json,re,sys
d = json.load(open(sys.argv[1]))
lists = [d[k] for k in sys.argv[2:]]
sys.exit(not (type(d["pid"]) is int and type(d["dir"]) is str and all(type(l) is list and all(re.search(r"_\w{16,}", json.dumps(x)) for x in l) for l in lists)))' "$1" $LIVE $PARKED 2>/dev/null; }
threads() { python3 -c 'import json,re,sys
d=json.load(open(sys.argv[1]))
print(*sorted(set(re.findall(r"_(\w{16,})", json.dumps([d.get(k) for k in sys.argv[2:]])))), sep="\n")' "$@" 2>/dev/null; }
lost() { LC_ALL=C comm -23 <(threads "$keep" "$1") <(threads "$rec" $LIVE $PARKED); }
field() { python3 -c 'import json,sys;print(json.load(open(sys.argv[1])).get(sys.argv[2],""))' "$1" "$2" 2>/dev/null; }

# Everything up to the lock changes nothing.
[[ $OSTYPE == linux* ]] || refuse "this script reads /proc and runs on Linux alone."
mapfile -t DIRS < <(grep -v '^[[:space:]]*$' "$SYS/remote-control.txt" 2>/dev/null)
[ ${#DIRS[@]} -gt 0 ] || refuse "no directory to move. Write $SYS/remote-control.txt: each project's directory, one absolute path on a line, the one to move last at the end."
for dir in "${DIRS[@]}"; do [[ $dir == /* && -d $dir ]] || refuse "not an absolute path of a directory: $dir"; done
if ! [[ -L $BIN && -f $BIN && -x $BIN ]]; then
  shopt -s nullglob; versions=("$HOME"/.local/share/claude/versions/*)
  echo "ERROR: $BIN is not a link to an installed program. Nothing was changed. This restores the link to the version you choose, and replaces what is there now:"
  printf 'ln -sfn %q/<version> %q\n' "$HOME/.local/share/claude/versions" "$BIN"
  echo "Installed versions: ${versions[*]##*/}"
  exit 1
fi
mkdir -p "${LOCK%/*}"; exec 9>"$LOCK"; flock -n 9 || refuse "another run has not ended"

if [ "$1" != run ]; then # opens the tmux session itself, so it runs to its end when the pane it was typed in closes
  exec 9>&-
  run="SYSTEM_HOME=$(printf %q "$SYS") bash $(printf %q "$(readlink -f "$0")") run"
  read -r id pid <<< "$(pane move)"
  [ -n "$id" ] && [ "$TMUX_PANE" != "$id" ] && pgrep -P "$pid" >/dev/null && id= # as for a server's pane, below
  if [ -n "$id" ]; then tmux respawn-pane -k -t "$id" "$run"
  else
    if tmux has-session -t "=$S" 2>/dev/null; then id=$(tmux new-window -d -P -F '#{pane_id}' -t "=$S:" -n move "$run")
    else id=$(tmux new-session -d -P -F '#{pane_id}' -s "$S" -n move -x 200 -y 60 "$run"); fi && tmux set-option -p -t "$id" @rc move
  fi || exit 1
  tmux select-window -t "$id"
  [ -n "$TMUX" ] && exec tmux switch-client -t "=$S"
  exec tmux attach -t "=$S"
fi

NEW=$(readlink -f "$BIN")
echo "Claude: $("$BIN" --version)"

for n in "${!DIRS[@]}"; do
  dir=$(readlink -f -- "${DIRS[n]}"); rec=$(record "$dir"); keep= recent=
  mapfile -t found < <(servers "$dir" "$rec"); old=${found[0]}
  [ ${#found[@]} -le 1 ] || stop "$dir: more than one server is there, processes ${found[*]}: end all but one, then run again"
  if [ -n "$old" ]; then
    if [ "$(readlink "/proc/$old/exe")" = "$NEW" ]; then echo "$dir: runs the installed version, left alone"; continue; fi
    mapfile -d '' -t args < "/proc/$old/cmdline"
    [[ " ${args[*]} " != *" --no-create-session-in-dir "* ]] || stop "$dir: the server $old runs with --no-create-session-in-dir: stopping it archives its sessions"
  fi
  if [ -e "$rec" ]; then
    form "$rec" || stop "$dir: $rec cannot be read, or does not have the form this script knows"
    if [ -z "$(find "$rec" -mmin +210)" ]; then recent=1
    elif [ -z "$old" ]; then echo "$dir: no server runs and its record is older than 3.5 hours: its threads are not waited for"
    elif [ -n "$(threads "$rec" $LIVE)" ]; then stop "$dir: the record that reconnects its open threads is older than 3.5 hours"; fi
    mkdir -p "$SAVE" && keep=$SAVE/$n.json && cp -p "$rec" "$keep" || stop "$dir: the record could not be copied"
  elif [ -n "$old" ] && pgrep -P "$old" >/dev/null; then
    stop "$dir: the server $old has running sessions and no record at $rec"
  fi
  if [ -n "$old" ]; then
    echo "$dir: stopping the old server $old"
    kill -INT "$old"
    for _ in {1..60}; do server "$old" || break; sleep 1; done
    server "$old" && stop "$dir: the old server $old did not end within 60 seconds"
  fi
  other=$(servers "$dir" "$rec")
  [ -z "$other" ] || stop "$dir: another server is there, process $other"
  run="$(printf %q "$BIN") remote-control; exec bash" cwd=${dir//\#/##} # tmux reads a `#` of -c as a format
  read -r id pid <<< "$(pane "$dir")"
  [ -n "$id" ] && pgrep -P "$pid" >/dev/null && id= # something of the person's runs in that pane
  if [ -n "$id" ]; then tmux respawn-pane -k -t "$id" -c "$cwd" "$run"
  elif tmux list-windows -t "=$S" -F '#W' | grep -qx rc; then
    wide; id=$(tmux split-window -d -P -F '#{pane_id}' -t "=$S:rc" -c "$cwd" "$run") && tmux select-layout -t "=$S:rc" tiled >/dev/null
  else id=$(tmux new-window -d -P -F '#{pane_id}' -t "=$S:" -n rc -c "$cwd" "$run") && wide; fi || stop "$dir: no pane could be opened"
  tmux set-option -p -t "$id" @rc "$dir"
  ok=
  for _ in {1..60}; do
    sleep 1
    pid=$(live "$(tmux display-message -p -t "$id" '#{pane_pid}')") || continue
    if [ "$(field "$rec" pid)" = "$pid" ] || tmux -u capture-pane -p -S -200 -t "$id" | grep -qE '(Ready|Connected) ·'; then ok=1; break; fi
  done
  [ -n "$ok" ] || stop "$dir: not ready after 60 seconds, see the window rc"
  if [ -n "$recent" ] && [ -n "$(threads "$keep" $LIVE)" ]; then
    ok=
    for _ in {1..60}; do
      if [ "$(field "$rec" pid)" = "$pid" ] && [ -z "$(lost $LIVE)" ]; then ok=1; break; fi
      sleep 1
    done
    [ -n "$ok" ] || stop "$dir: opened again, but the record does not show every thread that was open (copy: $keep)"
    echo "$dir: done, $(threads "$keep" $LIVE | wc -l) open threads are back; suspended threads missing: $(lost $PARKED | grep -c .)"
  else echo "$dir: done"; fi
done
if tmux list-windows -t "=$S" -F '#W' 2>/dev/null | grep -qx rc; then
  tmux set-option -w -t "=$S:rc" pane-border-status top
  tmux set-option -w -t "=$S:rc" pane-border-format ' #{@rc} '
  tmux set-option -wu -t "=$S:rc" window-size
  tmux select-window -t "=$S:rc"
fi
echo DONE
end
