#!/bin/sh
# Stands in for the command of `--approve` as `approve-command.ts` does, without the start of a Node: it logs what it was sent,
# whatever that is, to `$1.log`, and answers as the directory that `$1` names says. What has to live or to leave a process
# behind is given to that program: `$2` is Node, `$3` the program.
line=$(cat; echo x)
# Read before the log says that it was asked: a test that sees the line may give the next answers at once.
IFS= read -r says < "$1"
verb=${line#*\"do\":\"} verb=${verb%%\"*}
number=${line#*\"number\":} number=${number%%[!0-9]*}
at="$says/$verb $number"
[ -e "$at.out" ] || at="$says/$verb"
if [ -e "$at.node" ]; then
  exec "$2" "$3" "$1" "$says/parts.json" <<END
${line%?x}
END
fi
printf %s "${line%x}" >> "$1.log"
[ -e "$at.out" ] || { echo "no answer is set for $verb $number" >&2; exit 1; }
if [ -e "$at.after" ]; then
  IFS= read -r gate < "$at.after"
  while [ ! -e "$gate" ]; do sleep 0.02; done
fi
cat "$at.err" >&2
cat "$at.out"
read -r status < "$at.status"
exit "$status"
