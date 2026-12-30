#!/usr/bin/env bash
# Sets this Linux machine or Mac up for System, in one of three roles: docs/operations/setup.md#install-with-one-command.
# It runs under the bash 3.2 of macOS too.
# Everything is in functions and the last line runs them, so a download that is cut short runs nothing.

REPOSITORY=https://github.com/tsuuanmi/System.git
SETUP=https://github.com/tsuuanmi/System/blob/main/docs/operations/setup.md
NODE_VERSION=24.24.0
NODE_SHA256_x64=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17
NODE_SHA256_arm64=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31
NODE_SHA256_darwin_x64=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272
NODE_SHA256_darwin_arm64=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14
# The least macOS that Node runs on, by its BUILDING.md.
MACOS_LEAST=13.5
# What a worker builds when the git of its distribution is not of the Host's version.
GIT_BUILD=2.55.1
GIT_SHA256=7bc345dba23c9089fa71bcf4e793d13d204fdc99b96abc118b3a29c18159eb16
# The account in which a worker runs what a Host sends.
ACCOUNT=system
SSH_KEYS=/etc/ssh
# A copy of bubblewrap for the group of that account alone, with an AppArmor profile of its own.
OWN_BWRAP=/usr/local/libexec/system/bwrap
PROFILE=/etc/apparmor.d/system-worker-bwrap
APPARMOR_BWRAP=/usr/bin/bwrap
DAEMON=/Library/LaunchDaemons/system-host.plist
# In the home of root, where the list waits for the look of whoever loads it.
ROOT_COPY=/var/root/system-host.plist
# The last line of a unit or a property list: a file without it was cut short, as on a full disk.
UNIT_END=WantedBy=default.target
PLIST_END='</plist>'
MOVED="Do not run that if the Host was moved to another machine: two Hosts would then run on copies of one store."
TEMPORARY=()

say() { printf 'install: %s\n' "$*" >&2; }
die() { say "$*"; exit 1; }
cleanup() { [[ ${#TEMPORARY[@]} -eq 0 ]] || rm -rf -- "${TEMPORARY[@]}"; }

usage() {
  cat <<'EOF'
usage: install.sh [--role host] [--to <commit>] [--check]
       install.sh --role worker --key '<public key>' [--git <version>] [--check]
       install.sh --role worker [--to <commit>] [--git <version>] [--check]
       install.sh --role client [--url <address>] [--check]
       curl -fsSL https://raw.githubusercontent.com/tsuuanmi/System/main/install.sh | bash [-s -- <the same>]
host    (the default) installs a System Host in SYSTEM_HOME (~/.system) and starts the user unit system-host,
        or on macOS the launchd job system-host.
worker  prepares a Linux machine for the Checks and Attempts that a Host sends. With --key, run by the operator, it
        makes the account system, which that key opens. Without it, run in that account, it installs Node and System.
client  makes the token with which this machine reads a Host, or gives it work, at its MCP address.
--check changes nothing: it says what is there and what is missing, and exits 1 when something is.
--to    installs that commit in place of the head of main.
--git   is the git version of the Host, which a worker has to have too: 2.55 or 2.55.1.
EOF
}

# Step 1: what this machine must be. Nothing is changed.
check_machine() {
  local version
  OS=$(uname -s)
  [[ $OS == Linux || $OS == Darwin ]] || die "this is $OS, and System needs Linux or macOS: run this on such a machine."
  [[ $(id -u) != 0 ]] || die "this runs as root, and System runs as an ordinary user: log in as one and run this again, without sudo."
  [[ $ROLE != client ]] || return 0
  [[ $ROLE != worker || $OS == Linux ]] || die "a worker needs Linux: the programs that carry a Host's Checks and Attempts refuse macOS."
  [[ $OS != Darwin ]] || { check_mac; return; }
  case $(uname -m) in
    x86_64) ARCH=x64 ;;
    aarch64) ARCH=arm64; say "aarch64 has not been tried; going on." ;;
    *) die "the architecture $(uname -m) is not supported: use an x86_64 or aarch64 machine." ;;
  esac
  getconf GNU_LIBC_VERSION >/dev/null 2>&1 || die "this system has no glibc (musl?), which the Host's Node needs: use a distribution with glibc."
  [[ $ROLE == host ]] || return 0
  systemctl --user show-environment >/dev/null 2>&1 ||
    die "no systemd user manager answers, as in a shell from su or sudo -i: run this from a login session of the user."
  read -r _ version _ < <(systemctl --version)
  [[ ${version%%[!0-9]*} -ge 236 ]] && command -v systemd-analyze >/dev/null ||
    die "the Host needs systemd 236 or later with systemd-analyze, which Schedules ask for times: use a newer distribution."
  command -v curl >/dev/null && command -v tar >/dev/null && command -v xz >/dev/null ||
    die "curl, and tar with xz, are needed to fetch Node: install them and run this again."
}

check_mac() {
  local version major minor
  say "a Host on macOS is a trial, not supported: $SETUP#install-with-one-command says what was tried."
  case $(uname -m) in
    arm64) ARCH=arm64 ;;
    x86_64)
      ARCH=x64
      # Under Rosetta an Apple silicon Mac says x86_64 too.
      [[ $(sysctl -n hw.optional.arm64 2>/dev/null) != 1 ]] || ARCH=arm64 ;;
    *) die "the architecture $(uname -m) is not supported: use an arm64 or x86_64 Mac." ;;
  esac
  version=$(sw_vers -productVersion 2>/dev/null) || version=''
  IFS=. read -r major minor _ <<<"$version"
  ((${major:-0} > ${MACOS_LEAST%.*} || (${major:-0} == ${MACOS_LEAST%.*} && ${minor:-0} >= ${MACOS_LEAST#*.}))) ||
    die "this is macOS ${version:-of an unknown version}, and the Host's Node needs macOS $MACOS_LEAST or later: update macOS and run this again."
  # Until they are there, git is a stub that opens a dialog.
  xcode-select -p >/dev/null 2>&1 ||
    die "Apple's Command Line Tools, which hold git, are not installed: run xcode-select --install at the desktop of this Mac, where it opens a dialog, and then this command again."
}

# Run the commands given, which need sudo, only after a y from the terminal. Standard input is the script itself.
# Returns 1 on any other answer and without a terminal, and 2 when a command fails.
# On macOS the commands are those of root_commands, printed as its one line. Each says itself why it stopped.
ask_root() {
  local command answer=''
  say "this needs these commands:"
  if [[ $OS == Darwin ]]; then printf '  %s\n' "$ROOT_LINE" >&2; else printf '  %s\n' "$@" >&2; fi
  if { : </dev/tty; } 2>/dev/null; then
    printf 'Run them now? [y/N] ' >/dev/tty
    read -r answer </dev/tty || true
  fi
  [[ $answer == [yY] ]] || return 1
  for command in "$@"; do eval "$command" </dev/tty || { [[ $OS == Darwin ]] || say "this failed: $command"; return 2; }; done
}

# The same for commands the install cannot go on without.
as_root() {
  local status=0
  ask_root "$@" || status=$?
  [[ $status != 1 ]] || die "run them, and then this command again."
  [[ $status == 0 ]] || exit 1
}

# Whether bubblewrap ($1) makes a process namespace, and with a second argument also one inside it, as a sandboxed command
# of a Worker or a Check does.
namespace_works() {
  local space=("$1" --dev-bind / / --unshare-pid --as-pid-1 --proc /proc --)
  "${space[@]}" ${2:+"${space[@]}"} /bin/sh -c '"$@"; exit $?' system-command /bin/true </dev/null
}

# Install the packages given that are missing, by the command or the file each one brings: <command>=<package>.
missing_packages() {
  local pair name
  MISSING=()
  for pair in "$@"; do
    name=${pair%%=*}
    command -v "$name" >/dev/null || [[ $name == /* && -e $name ]] || MISSING+=("${pair#*=}")
  done
}
need_commands() {
  missing_packages "$@"
  local missing=(${MISSING[@]+"${MISSING[@]}"})
  [[ ${#missing[@]} -gt 0 ]] || return 0
  # A new image has empty package lists, so apt-get reads them first.
  if command -v apt-get >/dev/null; then as_root "sudo apt-get update" "sudo apt-get install -y ${missing[*]}"
  elif command -v dnf >/dev/null; then as_root "sudo dnf install -y ${missing[*]}"
  elif command -v pacman >/dev/null; then as_root "sudo pacman -S --needed --noconfirm ${missing[*]}"
  elif command -v zypper >/dev/null; then as_root "sudo zypper --non-interactive install ${missing[*]}"
  else die "install ${missing[*]} with this system's package manager and run this again."
  fi
}

restricted() { [[ $(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null) == 1 ]]; }

# Step 3: git, and a bubblewrap that really runs.
need_packages() {
  local why first
  need_commands git=git bwrap=bubblewrap
  why=$(namespace_works bwrap 2>&1) && return
  restricted ||
    die "bubblewrap cannot make a process namespace (${why:-it exited with an error}): allow unprivileged user namespaces and run this again."
  # For bubblewrap alone: the restriction stays on for every other program.
  first=$(command -v bwrap)
  [[ $first -ef $APPARMOR_BWRAP ]] ||
    die "the first bwrap on PATH is $first, and the AppArmor profile that allows user namespaces is for /usr/bin/bwrap: remove $first from PATH and run this again."
  say "with an AppArmor profile, any program of this machine can then make user namespaces through /usr/bin/bwrap, which the restriction otherwise prevents."
  as_root "printf '%s\\n' 'abi <abi/4.0>,' 'include <tunables/global>' 'profile system-bwrap /usr/bin/bwrap flags=(unconfined) {' '  userns,' '}' | sudo tee /etc/apparmor.d/system-bwrap >/dev/null" \
    "sudo apparmor_parser -r /etc/apparmor.d/system-bwrap"
  why=$(namespace_works bwrap 2>&1) || die "bubblewrap still cannot make a process namespace (${why:-it exited with an error}). /etc/apparmor.d/system-bwrap was written; to remove it: sudo apparmor_parser -R /etc/apparmor.d/system-bwrap && sudo rm /etc/apparmor.d/system-bwrap"
}

# The Host's own Node, unpacked beside its place and renamed, so no half of one is ever used.
need_node() {
  NODE_DIR=$PROGRAMS/node/v$NODE_VERSION
  [[ ! -x $NODE_DIR/bin/node ]] || return 0
  local name=node-v$NODE_VERSION-linux-$ARCH sum=NODE_SHA256_$ARCH type=tar.xz check=sha256sum unpack
  # A Mac may have neither xz nor sha256sum.
  [[ $OS != Darwin ]] || { name=node-v$NODE_VERSION-darwin-$ARCH sum=NODE_SHA256_darwin_$ARCH type=tar.gz check='shasum -a 256'; }
  (umask 077 && mkdir -p "$PROGRAMS/node")
  unpack=$(mktemp -d "$PROGRAMS/node/.unpack.XXXXXX")
  TEMPORARY+=("$unpack")
  say "downloading Node $NODE_VERSION"
  curl -fsSL -o "$unpack/$name.$type" "https://nodejs.org/dist/v$NODE_VERSION/$name.$type" </dev/null || die "Node could not be downloaded: run this again."
  printf '%s  %s\n' "${!sum}" "$unpack/$name.$type" | $check --check --status ||
    die "the checksum of the downloaded Node differs from the one this script names, so nothing was unpacked: run this again."
  tar -xf "$unpack/$name.$type" -C "$unpack"
  rm -rf -- "$NODE_DIR"
  mv "$unpack/$name" "$NODE_DIR"
}

# The Node of a complete install, as its launcher names it.
launcher_node() {
  local line node=''
  line=$(grep -m1 '^node=' "$HOME_DIR/bin/system") && eval "$line" && [[ -x $node ]] ||
    die "$HOME_DIR/bin/system names no Node that runs: see $SETUP#when-something-fails."
  NODE=$node
}

# An update of a release that is there asks git for `rev-parse --path-format`.
need_git_for_update() {
  local version major minor
  read -r _ _ version _ < <(git --version)
  major=${version%%.*}
  minor=${version#*.}
  minor=${minor%%.*}
  ((major > 2 || (major == 2 && minor >= 31))) ||
    die "$HOME_DIR/bin/system is missing, and writing it needs git 2.31 or later, and this is git $version: install a newer git and run this again."
}

# A run cut between the release and the launcher. Only an update writes the launcher: it is run to the commit current
# names. With a store a Host has run here, so the command is left to the person.
repair_launcher() {
  local commit update=$HOME_DIR/current/packages/host/bin/host.ts
  commit=$(readlink "$HOME_DIR/current")
  commit=${commit##*/}
  need_git_for_update
  [[ ! -e $HOME_DIR/state.sqlite ]] || die "$HOME_DIR/bin/system is missing. Write it with this command, then run this again:
$(printf 'PATH=%q:"$PATH" SYSTEM_HOME=%q %q %q update --to %q' "${NODE%/*}" "$HOME_DIR" "$NODE" "$update" "$commit")"
  "$NODE" "$update" update --to "$commit" </dev/null >&2
}

# Step 5: the first update, run from a clone that is removed again. It finds the origin itself.
install_release() {
  local clone aside free n=1 args=()
  [[ -z $TO ]] || args=(--to "$TO")
  # A clone that was cut short has no origin/main, and the update would not clone again.
  # It may be a person's own directory, so it is renamed to a free name and kept.
  if [[ -e $HOME_DIR/source || -L $HOME_DIR/source ]] &&
    ! git --git-dir="$HOME_DIR/source/.git" rev-parse --verify --quiet 'origin/main^{commit}' >/dev/null 2>&1; then
    aside=$HOME_DIR/source.set-aside-$(date -u +%Y%m%dT%H%M%SZ)
    free=$aside
    while [[ -e $free || -L $free ]]; do n=$((n + 1)); free=$aside-$n; done
    mv -- "$HOME_DIR/source" "$free"
    say "$HOME_DIR/source has no origin/main, so it was renamed to $free"
  fi
  clone=$(mktemp -d)
  TEMPORARY+=("$clone")
  git clone --quiet --depth 1 "$REPOSITORY" "$clone/System" </dev/null
  (cd "$clone/System" && corepack pnpm install --frozen-lockfile --prod </dev/null >&2)
  node "$clone/System/packages/host/bin/host.ts" update ${args[@]+"${args[@]}"} </dev/null >&2
}

# What the Host says of itself, asked for 10 seconds at most. macOS has no timeout: there an alarm ends the command.
host_status() {
  local limit=(timeout 10)
  [[ $OS != Darwin ]] || limit=(/usr/bin/perl -e 'alarm 10; exec @ARGV or exit 127')
  { "${limit[@]}" "$HOME_DIR/bin/system" host status </dev/null; } 2>/dev/null
}

host_answers() { host_status >/dev/null; }

# The unit system-host: the file, or one that systemd knows from another directory. UNIT is its path, empty when there
# is none, and UNIT_TEXT is what it says.
find_unit() {
  local file=$HOME/.config/systemd/user/system-host.service
  UNIT=''
  if UNIT_TEXT=$(systemctl --user cat system-host 2>/dev/null </dev/null); then
    UNIT=${UNIT_TEXT%%$'\n'*}
    UNIT=${UNIT#'# '}
    [[ ! -e $file && ! -L $file ]] || UNIT=$file
  elif [[ -e $file || -L $file ]]; then
    UNIT=$file
    UNIT_TEXT=$(cat "$file" 2>/dev/null) || true
  fi
}

job_loaded() { launchctl print system/system-host >/dev/null 2>&1 </dev/null; }

# A property list that was cut short in its place, as on a full disk: launchd loads no job from it. $1 is the job that
# launchd still has from before, if any.
refuse_cut_list() {
  local first=''
  [[ -z $1 ]] || first="  sudo launchctl bootout system/system-host
"
  die "$DAEMON is not whole: it has no $PLIST_END, so launchd cannot load it. Nothing was changed.${1:+
The job of this install is still loaded. The first command stops its Host, which cancels the running Attempts.}
Free space on the disk, remove the file with this, and run this command again:
$first  sudo rm $DAEMON"
}

# The same as find_unit on macOS: the property list, or a job that launchd was given from another file or whose file is
# gone. A list that is not whole ends the script here: whose it is, only a loaded job can say.
find_job() {
  local job path='' cut=''
  UNIT=''
  job=$(launchctl print system/system-host 2>/dev/null </dev/null) || job=''
  [[ -z $job ]] || path=$(LC_ALL=C sed -n '/^[[:space:]]*path = /{s///p;q;}' <<<"$job")
  if [[ -e $DAEMON || -L $DAEMON ]]; then
    UNIT=$DAEMON
    # One that cannot be read or has the binary form is not known to be cut.
    if UNIT_TEXT=$(cat "$DAEMON" 2>/dev/null) && [[ $UNIT_TEXT != bplist* && $UNIT_TEXT != *"$PLIST_END"* ]]; then cut=1; fi
  fi
  if [[ -n $job ]] && { [[ -n $cut || ! -e $DAEMON ]] || [[ -n $path && $path != "$DAEMON" ]]; }; then
    UNIT="the launchd job system/system-host (loaded from ${path:-a file it does not name})"
    UNIT_TEXT=$job
  fi
  if [[ -n $cut ]]; then
    [[ -z $job ]] || refuse_another_host
    refuse_cut_list "$job"
  fi
}

# Whether what find_job found runs the install in the directory given: as launchctl prints an argument, or as a property
# list writes it.
job_runs() {
  local escaped
  escaped=$(LC_ALL=C sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g' -e "s/'/\&apos;/g" <<<"$1")
  [[ $UNIT_TEXT == *$'\t'"$1/current/"* || $UNIT_TEXT == *"<string>$escaped/current/"* ]]
}

# The command of what find_job found, on one line.
job_command() {
  LC_ALL=C sed -n -e '/<key>ProgramArguments</,/<\/array>/s/^[[:space:]]*<string>\(.*\)<\/string>.*/\1/p' \
    -e '/^[[:space:]]*arguments = {/,/^[[:space:]]*}/{/[{}]$/!s/^[[:space:]]*//p;}' <<<"$UNIT_TEXT" | tr '\n' ' '
}

# A unit of another home or of a checkout: waiting for its Host or starting it would help nobody.
refuse_another_host() {
  local dir real line runs='it names no command'
  real=$(cd "$HOME_DIR" 2>/dev/null && pwd -P) || real=$HOME_DIR
  for dir in "${HOME_DIR%/}" "$real"; do
    if [[ $OS == Darwin ]]; then
      ! job_runs "$dir" || return 0
      continue
    fi
    # As a unit line writes it.
    dir=${dir//\\/\\\\}
    dir=${dir//\"/\\\"}
    dir=${dir//\%/%%}
    dir=${dir//\$/\$\$}
    [[ $UNIT_TEXT != *"$dir/current/"* ]] || return 0
  done
  while IFS= read -r line; do [[ $line != ExecStart=* ]] || runs=$line; done <<<"$UNIT_TEXT"
  [[ $OS != Darwin ]] || runs=$(job_command)
  die "$UNIT is there and runs another Host, not the install in $HOME_DIR: ${runs:-it names no command}
Nothing was changed. That Host is left to whoever installed it: see $SETUP#install-the-host."
}

# A Host has served from this install and no unit runs it: it was removed, perhaps because the Host was moved.
refuse_to_start_again() {
  local bin unit=$HOME/.config/systemd/user
  bin=$(printf %q "$HOME_DIR/bin/system")
  die "$HOME_DIR has served before (it holds a state.sqlite) and has no unit system-host, so nothing was changed.
To write the unit and start it, in a shell whose PATH finds claude, git and Node 24 ($SETUP#install-the-host):
  (
    set -e
    mkdir -p $(printf %q "$unit")
    $bin unit > $(printf %q "$unit/system-host.service.new")
    tail -n 1 $(printf %q "$unit/system-host.service.new") | grep -qx $UNIT_END || { echo 'the unit was not written whole: free space on the disk' >&2; exit 1; }
    mv $(printf %q "$unit/system-host.service.new") $(printf %q "$unit/system-host.service")
    chmod go-w $(printf %q "$unit") $(printf %q "$unit/system-host.service")
    systemctl --user daemon-reload
    systemctl --user enable --now system-host
  )
Do not run these if the Host was moved to another machine: two Hosts would then run on copies of one store."
}

# The commands that put the property list in its place and load it. An administrator may run them from another account
# and directory, and long after this run looked for another Host: they replace no list that is there by then.
# The account of the Host can change the list in its home at any time, so what is shown, checked and loaded is a copy
# that only root can write. install carries the access list of the home's file along, so chmod -N takes its entries away.
# The copy gets to its place after the y: launchd loads what is there at the next start of the Mac.
# pipefail, or cat hides that nothing was shown. answer is emptied, as a read that gets nothing may leave an earlier y.
# The question names the account that was checked: a key of the list can draw a UserName line of its own.
# launchd runs a list without a UserName as root, and only a string is a name. id takes a name or a number; for one of no account it prints nothing, and the 0 refuses it.
# ROOT_LINE is all of them for a person to paste: a shell runs the second of two lines also when the first refused.
root_commands() {
  local command free="if [ -e $DAEMON ]; then echo '$DAEMON is there already: it was not replaced' >&2; false; else"
  ROOT_COMMANDS=("$free sudo install -o root -g wheel -m 0644 $(printf %q "$HOME_DIR/system-host.plist") $ROOT_COPY; fi"
    "sudo /bin/chmod -N $ROOT_COPY"
    "(set -o pipefail; sudo plutil -p $ROOT_COPY | cat -v)"
    "{ account=\$(sudo plutil -extract UserName raw -expect string $ROOT_COPY); if [ \"0\$(id -u -- \"\$account\" 2>/dev/null)\" -gt 0 ]; then printf 'Load exactly this list, which runs as %s? Type y: ' \"\$account\"; answer=; read -r answer; [ \"\$answer\" = y ] || [ \"\$answer\" = Y ] || { echo 'the answer was not y: nothing was loaded' >&2; false; }; else echo 'its UserName names no ordinary account, so it would run as root or not at all: it was not loaded' >&2; false; fi; }"
    "$free sudo mv $ROOT_COPY $DAEMON; fi"
    "sudo launchctl bootstrap system $DAEMON")
  ROOT_LINE=${ROOT_COMMANDS[0]}
  for command in "${ROOT_COMMANDS[@]:1}"; do ROOT_LINE="$ROOT_LINE && $command"; done
}

# refuse_to_start_again on macOS.
refuse_to_load_again() {
  local list
  list=$(printf %q "$HOME_DIR/system-host.plist")
  root_commands
  die "$HOME_DIR has served before (it holds a state.sqlite) and has no launchd job system-host, so nothing was changed.
To write the property list and load it, in a shell whose PATH finds claude, git and Node 24 ($SETUP#install-the-host; an administrator can run the line with sudo from another account):
  (
    set -e
    umask 077
    mkdir -p $(printf %q "$HOME_DIR/logs")
    $(printf %q "$HOME_DIR/bin/system") unit > $list
    tail -n 1 $list | grep -qx '$PLIST_END' || { echo 'the property list was not written whole: free space on the disk' >&2; exit 1; }
    $ROOT_LINE
  )
Do not run these if the Host was moved to another machine: two Hosts would then run on copies of one store."
}

# Write what `system unit` prints to the file $1, whose last line is $2: whole, or not at all.
write_unit() {
  local path=$PATH new
  [[ :$path: == *":$HOME/.local/bin:"* ]] || path=$path:$HOME/.local/bin
  new=$(mktemp "$1.XXXXXX")
  TEMPORARY+=("$new")
  PATH=$path "$HOME_DIR/bin/system" unit >"$new" && [[ $(tail -n 1 "$new") == "$2" ]] ||
    die "the unit could not be written whole, so $1 was not made and nothing was started: free space on the disk, or mend what is said above, and run this again."
  mv "$new" "$1"
}

# Step 7 on macOS. A property list or a job that is there is left as it is: its Host may have been stopped on purpose.
# Else the list is written in the Host home, where it waits for whoever may run the root commands.
start_job() {
  local status=0
  LINGER_OFF=''
  if [[ -n $UNIT ]]; then
    say "$UNIT is there; it is left as it is, and nothing is loaded or started."
    # launchd starts the Host of a loaded job by itself: await_host waits for it.
    host_answers || job_loaded || die "the Host does not answer, and its job is not loaded. To start it: sudo launchctl bootstrap system $DAEMON
$MOVED"
    return
  fi
  # launchd makes no directory for the output.
  (umask 077 && mkdir -p "$HOME_DIR/logs")
  write_unit "$HOME_DIR/system-host.plist" "$PLIST_END"
  root_commands
  ask_root "${ROOT_COMMANDS[@]}" || status=$?
  [[ $status != 1 ]] || die "the Host is installed and not started. An administrator can run them from any account and directory; then run this command again."
  [[ $status != 0 ]] || return 0
  # The first command would refuse the list that an earlier run of them has put there.
  ! cmp -s "$HOME_DIR/system-host.plist" "$DAEMON" || die "the property list is in its place, and launchd did not load it, so the Host is not started. An administrator can run this from any account and directory; then run this command again:
  ${ROOT_COMMANDS[5]}"
  die "the Host is installed and not started. An administrator can run these from any account and directory; then run this command again:
  $ROOT_LINE"
}

# Step 7: the service. A unit that is there means enable, start and reload nothing: its Host may have been stopped
# on purpose. Else linger, then the unit file, written last so that a run cut short before it is finished by the next.
start_unit() {
  local unit=$HOME/.config/systemd/user/system-host.service user state
  user=$(id -un)
  LINGER_OFF=''
  if [[ -n $UNIT ]]; then
    say "$UNIT is there; it is left as it is, and nothing is enabled or started."
    # The Host of an active unit is still starting, and systemd starts that of an activating one by itself, after the
    # pause that follows a crash: await_host waits for both.
    host_answers || state=$(systemctl --user is-active system-host) || [[ $state == activating ]] || die "the Host does not answer. To start it: systemctl --user enable --now system-host
$MOVED"
    [[ $(loginctl show-user "$user" --property=Linger --value </dev/null) == yes ]] || LINGER_OFF=$user
    return
  fi
  # Without linger systemd stops the Host at logout. The install goes on without it.
  if loginctl --no-ask-password enable-linger "$user" </dev/null; then say "linger is on for $user, so the Host goes on when you log out."
  else ask_root "sudo loginctl enable-linger $user" || LINGER_OFF=$user
  fi
  mkdir -p "${unit%/*}"
  chmod go-w "${unit%/*}"
  write_unit "$unit" "$UNIT_END"
  systemctl --user daemon-reload
  systemctl --user enable --now system-host
}

# Step 8: the Host answers, ready, from the release current names. One minute at most.
await_host() {
  local release status end=$((SECONDS + 60))
  release=$(cd "$HOME_DIR/current" && pwd -P)
  while ((SECONDS < end)); do
    status=$(host_status) &&
      node -e 'const s = JSON.parse(process.argv[1]); process.exit(s.ready === true && s.root === process.argv[2] ? 0 : 1)' "$status" "$release" 2>/dev/null &&
      return
    sleep 1
  done
  [[ $OS != Darwin ]] || die "the Host does not answer as ready from $release after a minute: $HOME_DIR/logs/host.err.log has the reason of a crash.
While launchctl print system/system-host finds the job, launchd starts a crashed Host again by itself: start nothing, wait and ask again: $(printf %q "$HOME_DIR/bin/system") host status"
  die "the Host does not answer as ready from $release after a minute: journalctl --user -u system-host has the reason of a crash.
While systemctl --user is-active system-host prints active or activating, systemd starts a crashed Host again by itself: start nothing, wait and ask again: $(printf %q "$HOME_DIR/bin/system") host status"
}

# Step 9: what only the person can do.
list_what_is_left() {
  local zone
  # Followed to its end, the link of a Mac need not pass a directory zoneinfo.
  if [[ $OS == Darwin ]]; then zone=$(readlink /etc/localtime || true)
  else zone=$(readlink -f /etc/localtime || true)
  fi
  [[ $zone != */zoneinfo/* ]] || zone="${zone#*/zoneinfo/}, "
  [[ $zone != /* ]] || zone=''
  [[ -z $LINGER_OFF ]] || printf '\nThe Host stops when you log out until this has been run: sudo loginctl enable-linger %s\n' "$LINGER_OFF"
  printf '\nThe Host is serving. What is left for you:\n'
  if PATH=$GIVEN_PATH command -v claude >/dev/null; then printf -- '- Sign in to Claude Code, if you have not: claude\n'
  else printf -- '- Install Claude Code (https://code.claude.com/docs/en/setup) and sign in: claude\n'; fi
  if PATH=$GIVEN_PATH command -v gh >/dev/null; then printf -- '- Sign in to GitHub, if you have not: gh auth login\n'
  else printf -- '- Install gh (https://cli.github.com) and sign in: gh auth login\n'; fi
  printf -- '- Add Accounts: %s#add-an-account\n' "$SETUP"
  printf -- '- Approve your first workspace: %s#add-a-project\n' "$SETUP"
  printf -- '- Connect a Coordinator: %s#connect-a-coordinator\n' "$SETUP"
  printf -- '- Back up every day: %s#back-up-every-day\n' "$SETUP"
  [[ :$GIVEN_PATH: == *":$HOME/.local/bin:"* ]] ||
    printf -- '- Put ~/.local/bin on your PATH: export PATH="$HOME/.local/bin:$PATH" in your shell profile\n'
  [[ $(PATH=$GIVEN_PATH node --version 2>/dev/null) == v"${NODE_VERSION%%.*}".* ]] ||
    printf -- '- In a shell where a command of the guide calls node, put this Node first: export PATH=%q:"$PATH"\n' "${NODE%/*}"
  printf -- '- Schedules are read in the time zone of this machine: %s%s\n' "$zone" "$(date '+%Z, UTC%z')"
}

# One line of --check: what it is, and whether the command that follows succeeds.
look() {
  local what=$1 how=$2
  shift 2
  if "$@" >/dev/null 2>&1; then printf 'ok       %s\n' "$what"
  else printf 'missing  %s: %s\n' "$what" "$how"; COMPLETE=''
  fi
}
private_file() { [[ -s $1 && $(ls -ld "$1") == -rw------* ]]; }
finish_check() {
  [[ -n $COMPLETE ]] || { printf 'Nothing was changed. Each line says what sets up what is missing: the script is this command without --check.\n'; exit 1; }
  [[ -z $UNKNOWN ]] || { printf 'All that could be looked at is there, and nothing was changed.\n'; return; }
  printf 'Nothing is missing, and nothing was changed.\n'
}

check_host() {
  look git 'the script installs it, with sudo' command -v git
  if [[ $OS == Linux ]]; then
    look 'bubblewrap, with a namespace' 'the script installs it, with sudo, and where AppArmor stops it allows it that' namespace_works bwrap
  fi
  look "a release in $HOME_DIR" 'the script installs it' test -e "$HOME_DIR/current"
  look "$HOME_DIR/bin/system" 'the script writes it' test -x "$HOME_DIR/bin/system"
  look '~/.local/bin/system' "the script links it, unless something else is there: the command is then $HOME_DIR/bin/system" test "$HOME/.local/bin/system" -ef "$HOME_DIR/bin/system"
  look 'the service system-host' "the script makes it$([[ $OS == Linux ]] || echo ', with sudo'), unless a Host has served from here" test -n "$UNIT"
  look 'the Host answers' 'the script starts a new one, and none that was stopped' host_answers
  [[ $OS != Linux ]] || look 'linger, so that the Host goes on when you log out' 'the script asks for it, or names the command where the service is there' lingers
}
lingers() { [[ $(loginctl show-user "$(id -un)" --property=Linger --value) == yes ]]; }

# The first two numbers of a git version.
minor_of() { local rest=${1#*.}; printf '%s.%s' "${1%%.*}" "${rest%%.*}"; }
git_version() { local version; read -r _ _ version _ < <("$1" --version 2>/dev/null) && printf %s "$version"; }
# The git of the distribution, unless --git names another version.
git_fits() { [[ -z $GIT ]] || [[ $(minor_of "$(git_version "${1:-git}")") == "$(minor_of "$GIT")" ]]; }

# Ubuntu lets no program make namespaces inside one another, which a sandboxed command does, and from 25.04 on ships a
# profile for /usr/bin/bwrap that allows one alone. That one stays as it is: the account gets a copy, under a profile of
# its own. The copy comes last, and no package updates it. The profile is written anew beside its place, under a name with a
# dot, which AppArmor does not load, and moved there in one step.
# Both directories are named: a parent that install makes by itself has the operator's umask, which may shut the account out.
needs_copy() { restricted && ! namespace_works "$APPARMOR_BWRAP" nested >/dev/null 2>&1; }
copy_is_current() {
  [[ -e $PROFILE && -e $OWN_BWRAP && $(stat -c '%s %Y %g' "$OWN_BWRAP") == "$(stat -c '%s %Y' "$APPARMOR_BWRAP") $(id -g "$ACCOUNT")" ]]
}
bwrap_for_worker() { ! needs_copy || copy_is_current; }
account_there() { [[ $(getent passwd "$ACCOUNT" | cut -d: -f5) =~ ^System,*$ ]]; }

# What building git takes, with the packages of apt-get.
GIT_NEEDS=(make=make cc=gcc msgfmt=gettext curl-config=libcurl4-openssl-dev
  /usr/include/expat.h=libexpat1-dev /usr/include/zlib.h=zlib1g-dev /usr/include/openssl/ssl.h=libssl-dev)
# Whether the git that --git names is the one this script builds. MISSING is then what the build lacks here.
git_builds() { [[ $(minor_of "$GIT_BUILD") == "$(minor_of "$GIT")" ]] && missing_packages "${GIT_NEEDS[@]%%=*}"; }

# The operator's part of a worker: everything that needs sudo, and nothing else.
worker_packages() {
  local xz=xz-utils
  command -v apt-get >/dev/null || xz=xz
  PACKAGES=(git=git bwrap=bubblewrap socat=socat curl=curl xz=$xz)
  if ! git_fits && git_builds && command -v apt-get >/dev/null; then PACKAGES+=("${GIT_NEEDS[@]}"); fi
}
packages_there() { worker_packages; missing_packages "${PACKAGES[@]}"; [[ ${#MISSING[@]} -eq 0 ]]; }
# Commands for root that do no harm when they are run again, so without a y the rest goes on and says that they are open.
worker_step() {
  local status=0
  ask_root "$@" || status=$?
  [[ $status != 2 ]] || exit 1
  [[ $status == 0 ]] || LEFT=' once the commands above were run'
}
worker_account() {
  local key_file found fresh=${PROFILE%/*}/.${PROFILE##*/}.new
  LEFT=''
  # Before anything is installed, what this script cannot bring.
  if ! git_fits; then
    found=$(git_version git) || found='not there yet'
    if ! git_builds; then say "the Host's git is $(minor_of "$GIT"), the one here is $found, and this script builds $GIT_BUILD only: unless the packages bring that version, put it at ~$ACCOUNT/system-worker/git."
    elif [[ ${#MISSING[@]} -gt 0 ]] && ! command -v apt-get >/dev/null; then
      say "the Host's git is $(minor_of "$GIT"), and the one here is $found: unless the packages bring that version, put it at ~$ACCOUNT/system-worker/git, or install what building $GIT_BUILD there needs: ${MISSING[*]}"
    fi
  fi
  worker_packages
  need_commands "${PACKAGES[@]}"
  if account_there; then say "the account $ACCOUNT is there."
  elif id "$ACCOUNT" >/dev/null 2>&1; then die "an account $ACCOUNT is there that this script did not make, so nothing was changed."
  else
    # The password * lets nobody in and, unlike a locked one, does not shut the key out.
    as_root "sudo useradd --create-home --shell /bin/bash --comment System --password '*' --user-group $ACCOUNT"
  fi
  # The account writes its own file: root would follow a link that a command of a Worker or a Check has put there.
  say "the next command lets the key of the Host in, and changes nothing when that is done."
  worker_step "sudo -H -u $ACCOUNT /bin/sh -c 'umask 077; mkdir -p ~/.ssh && cd ~/.ssh && { grep -qxF \"\$1\" authorized_keys 2>/dev/null || printf \"\\n%s\\n\" \"\$1\" >>authorized_keys; } && chmod 700 . && chmod 600 authorized_keys' sh '$KEY'"
  if needs_copy; then
    say "AppArmor lets no program make namespaces inside one another here. With the next commands a copy of $APPARMOR_BWRAP may, which only the group of the account can run; the restriction stays on for every other program. Run again they make the same."
    worker_step "sudo install -d -m 0755 ${OWN_BWRAP%/*/*} ${OWN_BWRAP%/*}" \
      "sudo rm -f $fresh && printf '%s\\n' 'abi <abi/4.0>,' 'include <tunables/global>' 'profile system-worker-bwrap $OWN_BWRAP flags=(unconfined) {' '  userns,' '}' | sudo tee $fresh >/dev/null" \
      "sudo mv -T $fresh $PROFILE" \
      "sudo apparmor_parser -r $PROFILE" \
      "sudo install -p -o root -g $(id -g "$ACCOUNT") -m 0750 $APPARMOR_BWRAP $OWN_BWRAP"
  fi
  printf '\nThe account is ready%s. Give this to whoever sets up the Host; nothing in it is secret.\n===== BEGIN =====\n' "$LEFT"
  for key_file in "$SSH_KEYS"/ssh_host_*_key.pub; do [[ ! -e $key_file ]] || ssh-keygen -lf "$key_file"; done
  printf 'account: %s\n%s, %s, %s\n===== END =====\n' "$(id "$ACCOUNT")" "$(git --version)" "$(bwrap --version)" "$(uname -m)"
}

# The programs that go before the system's own, in a directory of its own: System puts that of Node before every other, also
# before the stand-ins of its own tests. What no longer applies goes.
link_tools() {
  local tools=$PROGRAMS/tools/bin
  mkdir -p "$tools"
  rm -f -- "$tools/bwrap" "$tools/timeout"
  ! needs_copy || ln -s "$OWN_BWRAP" "$tools/bwrap"
  # The timeout that Ubuntu ships since 25.10 kills at once where it is to ask first; GNU's is there by this name.
  [[ ! -x /usr/bin/gnutimeout ]] || ln -s /usr/bin/gnutimeout "$tools/timeout"
}

# The rest of a worker, in the account itself: no sudo. Run again with another commit it moves the checkout.
worker_install() {
  local work=$HOME_DIR/worker tools=$PROGRAMS/tools/bin commit why own_git clone
  git_fits || git_fits "$PROGRAMS/git/bin/git" || can_build_git
  mkdir -p "$HOME_DIR" "$PROGRAMS"
  chmod 700 "$HOME_DIR" "$PROGRAMS"
  rm -f "$PROGRAMS/ready"
  need_node
  export PATH=$NODE_DIR/bin:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
  git_fits || build_git
  # On PATH by its own directory: a contained Check gets back what lies beside a bin, and not what a link leads to.
  own_git=$(own_git_path)
  export PATH=$own_git$PATH
  link_tools
  export PATH=$tools:$PATH
  why=$(namespace_works bwrap nested 2>&1) || die "bubblewrap makes no namespace inside another here (${why:-it exited with an error}): the operator runs this first, with --role worker --key."
  # Programs of a Host's request find the tools only through the Node it names, which this is.
  printf '#!/bin/sh\nPATH=%q:"$PATH" exec %q "$@"\n' "$tools${own_git:+:${own_git%:}}" "$NODE_DIR/bin/node" >"$PROGRAMS/tools/node"
  chmod 755 "$PROGRAMS/tools/node"
  if ! git --git-dir="$work/.git" rev-parse --verify --quiet 'origin/main^{commit}' >/dev/null 2>&1; then
    [[ ! -e $work ]] || die "$work is there and is no whole clone of System: move it away and run this again."
    clone=$(mktemp -d "$HOME_DIR/.worker.XXXXXX")
    TEMPORARY+=("$clone")
    git clone --quiet "$REPOSITORY" "$clone/worker" </dev/null
    mv "$clone/worker" "$work"
  fi
  git -C "$work" fetch --quiet origin main </dev/null
  # A whole commit is fetched; a short one, which no remote takes, names only what is here now.
  [[ -z $TO ]] || git -C "$work" fetch --quiet origin "$TO" </dev/null 2>/dev/null || true
  commit=$(worker_commit) || die "--to $TO names no commit of System."
  git -C "$work" checkout --quiet --detach "$commit"
  (cd "$work" && corepack pnpm install --frozen-lockfile </dev/null >&2)
  node --input-type=module - "$work" "$PROGRAMS/tools/node" <<'EOF' || die "the program for Checks does not run here."
import { spawnSync } from 'node:child_process'
const work = process.argv[2]
const { PROTOCOL } = await import(`${work}/packages/verification/src/protocol.ts`)
const input = JSON.stringify({ request: 'hello', protocol: PROTOCOL, repository: 'try', sandbox: { network: true, readable: [] } })
const run = spawnSync(process.argv[3], [`${work}/packages/verification/bin/check-machine.ts`], { input, encoding: 'utf8', timeout: 120_000 })
console.error(run.stdout.trim() || run.stderr.trim())
const answer = run.status === 0 ? JSON.parse(run.stdout) : {}
process.exit(answer.protocol === PROTOCOL && !answer.unable ? 0 : 1)
EOF
  printf '%s\n' "$commit" >"$PROGRAMS/ready"
  cat <<EOF

This machine can carry Checks. For the settings of the Host (cordis.patch.yml), under machines of the row checks:
- name: $(uname -n)
  ssh: <its name in ~/.ssh/config of the Host's user>
  checkout: $work
  node: $PROGRAMS/tools/node
Attempts need the command line of their provider here too: https://github.com/tsuuanmi/System/blob/main/packages/runtime/docs/other-machines.md#set-up-a-machine
EOF
}

# The directory of the git that was built or put there, with a colon after it, where it is to go first.
own_git_path() { [[ ! -x $PROGRAMS/git/bin/git ]] || { [[ -n $GIT ]] && git_fits; } || printf '%s:' "$PROGRAMS/git/bin"; }

# Before anything is changed: stop where git cannot be built, or where somebody else put one. Beside its own the script
# leaves the sum of it, so a program that was put in its place is not taken for it.
can_build_git() {
  local own=$PROGRAMS/git
  [[ ! -e $own && ! -L $own ]] || (cd "$own" && sha256sum --check --status built-by-install.sh) 2>/dev/null ||
    die "$own/bin/git is $(git_version "$own/bin/git" || echo 'no git that runs'), which this script did not build, so it stays and nothing was changed: put a git $(minor_of "$GIT") there, or move $own away, and run this again."
  git_builds ||
    die "the git here is $(git_version git), and this script builds $GIT_BUILD only: install a git $(minor_of "$GIT") at $PROGRAMS/git and run this again."
  [[ ${#MISSING[@]} -eq 0 ]] ||
    die "the git here is $(git_version git), and building $GIT_BUILD needs ${MISSING[*]}: whoever administers this machine installs that, or a git $(minor_of "$GIT") goes to $PROGRAMS/git. Nothing was changed: then run this again."
}

build_git() {
  local build made
  ! git_fits "$PROGRAMS/git/bin/git" || return 0
  build=$(mktemp -d)
  made=$(mktemp -d "$PROGRAMS/.git.XXXXXX")
  TEMPORARY+=("$build" "$made")
  say "building git $GIT_BUILD, which takes some minutes"
  curl -fsSL -o "$build/git.tar.xz" "https://www.kernel.org/pub/software/scm/git/git-$GIT_BUILD.tar.xz" </dev/null || die "git could not be downloaded: run this again."
  printf '%s  %s\n' "$GIT_SHA256" "$build/git.tar.xz" | sha256sum --check --status || die "the checksum of the downloaded git differs from the one this script names, so nothing was unpacked: run this again."
  tar -xf "$build/git.tar.xz" -C "$build"
  make -C "$build/git-$GIT_BUILD" -j4 prefix="$PROGRAMS/git" NO_TCLTK=1 NO_PERL=1 NO_PYTHON=1 NO_RUST=1 DESTDIR="$made" all install </dev/null >"$build/log" 2>&1 ||
    { tail -n 20 "$build/log" >&2; die "git could not be built."; }
  (cd "$made$PROGRAMS/git" && sha256sum bin/git >built-by-install.sh)
  # Put into its place in one step, so that no half of one is ever used.
  rm -rf -- "$PROGRAMS/git"
  mv "$made$PROGRAMS/git" "$PROGRAMS/git"
}

check_worker() {
  if [[ $(id -un) != "$ACCOUNT" ]]; then
    look 'the packages of a worker' 'the script installs them, with sudo' packages_there
    look "the account $ACCOUNT" 'the script makes it, with sudo and the key of the Host' account_there
    look 'a bubblewrap for the account' 'the script makes it, with sudo' bwrap_for_worker
    UNKNOWN=1
    printf 'unknown  whether the key of the Host opens the account: only the account can read that. The script sets it, with sudo\n'
    return
  fi
  local node=$PROGRAMS/node/v$NODE_VERSION/bin
  look "Node $NODE_VERSION" 'the script downloads it' test -x "$node/node"
  PATH=$PROGRAMS/tools/bin:$(own_git_path)$node:$PATH
  look 'bubblewrap, with a namespace inside another' 'the operator runs the script with --key, and then it is linked here' namespace_works bwrap nested
  ! needs_copy || look "$OWN_BWRAP is a copy of the system's bubblewrap" 'the operator runs the script with --key' copy_is_current
  look "git${GIT:+ $(minor_of "$GIT")}" 'the script builds it, or says why it cannot' git_fits
  look "System in $HOME_DIR/worker${TO:+ at $TO}, which answered as a Host asks" 'the script puts it there' worker_at
}
# The commit that --to names: a branch is that of the origin.
worker_commit() {
  git -C "$HOME_DIR/worker" rev-parse --verify --quiet "origin/${TO:-main}^{commit}" || git -C "$HOME_DIR/worker" rev-parse --verify --quiet "$TO^{commit}"
}
# What a run writes at its end is the commit that was there and answered.
worker_at() {
  local head
  "$PROGRAMS/tools/node" --version && head=$(git -C "$HOME_DIR/worker" rev-parse HEAD) && [[ $(cat "$PROGRAMS/ready") == "$head" ]] && [[ -z $TO || $(worker_commit) == "$head" ]]
}

# A client keeps its token in one file, which every program that can read a file or a variable can use.
client() {
  local dir=$HOME_DIR/mcp sum=sha256sum url=${URL:-'<the address, which ends in /mcp>'}
  [[ $OS != Darwin ]] || sum='shasum -a 256'
  (umask 077 && mkdir -p "$dir")
  chmod 700 "$dir"
  if [[ -s $dir/token ]]; then say "$dir/token is there; it is left as it is. For a new one remove that file and run this again."
  else (umask 077 && LC_ALL=C od -An -v -tx1 -N32 /dev/urandom | tr -d ' \n' >"$dir/token.new" && [[ $(wc -c <"$dir/token.new") -eq 64 ]]) || die "the token could not be written whole: free space on the disk and run this again."
    mv "$dir/token.new" "$dir/token"
  fi
  chmod 600 "$dir/token"
  # A client that runs a command for its headers never has the token among its own settings.
  printf '%s\n' '#!/bin/sh' '# Prints the header with which this machine signs in to the System Host.' \
    'printf '\''{"Authorization":"Bearer %s"}'\'' "$(cat "$(dirname "$0")/token")"' >"$dir/headers.new"
  chmod 700 "$dir/headers.new"
  mv "$dir/headers.new" "$dir/headers.sh"
  cat <<EOF

The token of this machine is in $dir/token. It stays here. Give this line, which is not secret, to whoever sets up the Host:
  sha256:$($sum <"$dir/token" | cut -d' ' -f1)
When the Host knows it, register the address in each client you use:
- Claude Code:
  claude mcp add-json --scope user system '{"type":"http","url":"$url","headersHelper":"$dir/headers.sh"}'
- Codex CLI, with this variable set where it starts: export SYSTEM_MCP_TOKEN="\$(cat "$dir/token")"
  codex mcp add system --url '$url' --bearer-token-env-var SYSTEM_MCP_TOKEN
- Any other client: that address, over HTTP, with the header Authorization: Bearer and the token
More: https://github.com/tsuuanmi/System/blob/main/docs/operations/mcp-over-tailnet.md
EOF
}

check_client() {
  look "a token in $HOME_DIR/mcp/token that only you can read" 'the script makes it' private_file "$HOME_DIR/mcp/token"
  look "$HOME_DIR/mcp/headers.sh, which prints the header" 'the script writes it' prints_header
  if [[ -n $URL ]]; then look "$URL takes the token" 'the Host does not know it yet, or is not reached' client_answers; fi
}
prints_header() { [[ $("$HOME_DIR/mcp/headers.sh") == *"Bearer $(cat "$HOME_DIR/mcp/token")"* ]]; }
# Whether a Host answers there, and no other page or server. The token goes to curl on its standard input, so no other user reads it
# among the arguments.
client_answers() {
  local answer
  # An http address is one of this machine, which no proxy of the environment reaches.
  set --
  [[ $URL != http://* ]] || set -- --noproxy localhost,127.0.0.1
  answer=$(printf 'header = "Authorization: Bearer %s"\n' "$(cat "$HOME_DIR/mcp/token")" | curl -fsS "$@" --max-time 20 --config - -H 'Content-Type: application/json' \
    -H 'Accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"install.sh","version":"1"}}}' -w '\n%{content_type}' "$URL") || return
  case ${answer##*$'\n'} in
    application/json*) tr -d '\r\n' <<<"${answer%$'\n'*}" ;;
    # The data of each event on one line.
    text/event-stream*) tr -d '\r' <<<"${answer%$'\n'*}" | sed -n -e $'s/^$/\001/p' -e 's/^data://p' | tr -d '\n' | tr '\001' '\n' ;;
  esac | names_system
}
# Whether a line is a JSON-RPC answer whose result.serverInfo.name is "system". No program that reads JSON is sure to be
# here, so an expression goes over whole strings and pairs of brackets, 8 deep, and finds a member only at its own depth.
names_system() {
  local any='([^]["{}]|"[^"]*")*' _
  for _ in 1 2 3 4 5 6 7 8; do any="([^][\"{}]|\"[^\"]*\"|[[{]${any}[]}])*"; done
  tr '\t' ' ' | LC_ALL=C sed 's/\\./_/g' | LC_ALL=C grep -E "^ *\{$any\"jsonrpc\" *: *\"2\.0\"" |
    LC_ALL=C grep -E "^ *\{$any\"result\" *: *\{$any\"serverInfo\" *: *\{$any\"name\" *: *\"system\"$any\}$any\}$any\} *\$"
}

main() {
  set -euo pipefail
  TO='' ROLE=host CHECK='' KEY='' GIT='' URL='' COMPLETE=1 UNKNOWN=''
  while [[ $# -gt 0 ]]; do
    case $1 in
      --help) usage; return ;;
      --check) CHECK=1; shift ;;
      --to | --role | --key | --git | --url)
        [[ -n ${2-} ]] || { usage >&2; exit 2; }
        case $1 in --to) TO=$2 ;; --role) ROLE=$2 ;; --key) KEY=$2 ;; --git) GIT=$2 ;; --url) URL=$2 ;; esac
        shift 2 ;;
      *) usage >&2; exit 2 ;;
    esac
  done
  case $ROLE:${TO:+t}${KEY:+k}${GIT:+g}${URL:+u} in
    host: | host:t | worker: | worker:t | worker:g | worker:tg | worker:k | worker:kg | client: | client:u) ;;
    *) usage >&2; exit 2 ;;
  esac
  [[ -z $KEY || $KEY =~ ^(ssh|ecdsa|sk)-[a-z0-9@.-]+\ [A-Za-z0-9+/=]+(\ [A-Za-z0-9@._-]+)?$ ]] ||
    die "--key takes the one line of the Host's public key, as ~/.ssh/system-machine.pub has it."
  [[ -z $URL || $URL =~ ^(https://[A-Za-z0-9.-]+|http://(localhost|127\.0\.0\.1))(:[0-9]+)?(/[A-Za-z0-9._/-]*)?$ ]] ||
    die "--url takes an https address, as the token goes there; http only for this machine itself."
  trap cleanup EXIT
  check_machine

  # Step 2: what the Host home holds.
  HOME_DIR=${SYSTEM_HOME:-$HOME/.system}
  [[ $HOME_DIR == /* ]] || HOME_DIR=$PWD/$HOME_DIR
  # Node and what goes before the system's programs. On a worker the commands of an Attempt run them too, and System hides
  # its home from those.
  PROGRAMS=$HOME_DIR
  [[ $ROLE != worker ]] || PROGRAMS=$HOME/system-worker
  case $ROLE:$CHECK in
    worker:1) check_worker; finish_check; return ;;
    client:1) check_client; finish_check; return ;;
    client:) client; return ;;
    worker:)
      if [[ -n $KEY ]]; then worker_account
      elif [[ $(id -un) == "$ACCOUNT" ]]; then worker_install
      else die "without --key this runs in the account $ACCOUNT, and with --key it makes that account: see --help."
      fi
      return ;;
  esac
  local installed=''
  if [[ -e $HOME_DIR/current || -L $HOME_DIR/current ]]; then
    installed=1
    say "an install is in $HOME_DIR; it is not updated here (system update does that)."
    [[ -z $TO ]] || say "--to $TO is ignored: to move this install, run system update --to $TO"
  elif [[ -e $HOME_DIR/state.sqlite ]]; then
    die "$HOME_DIR holds a state.sqlite and no install, so nothing was changed: \`host check\` or \`host serve\`, run from a checkout without a SYSTEM_HOME of its own, makes one.
If a Host carried Works on it, keep it and follow $SETUP#install-the-host. If not, move $HOME_DIR/state.sqlite away and run this again."
  fi

  if [[ $OS == Darwin ]]; then find_job; else find_unit; fi
  [[ -z $UNIT ]] || refuse_another_host
  [[ -z $CHECK ]] || { check_host; finish_check; return; }
  [[ -z $installed || -n $UNIT || ! -e $HOME_DIR/state.sqlite || ! -x $HOME_DIR/bin/system ]] ||
    if [[ $OS == Darwin ]]; then refuse_to_load_again; else refuse_to_start_again; fi

  [[ $OS == Darwin ]] || need_packages
  # Step 4: a complete install runs on a Node of its own, so nothing is fetched for it.
  if [[ -n $installed && -x $HOME_DIR/bin/system ]]; then launcher_node
  else
    need_node
    NODE=$NODE_DIR/bin/node
  fi
  GIVEN_PATH=$PATH
  export SYSTEM_HOME=$HOME_DIR COREPACK_ENABLE_DOWNLOAD_PROMPT=0 PATH=${NODE%/*}:$PATH
  if [[ -z $installed ]]; then install_release
  elif [[ ! -x $HOME_DIR/bin/system ]]; then repair_launcher
  fi

  # Step 6: system on the person's PATH.
  local link=$HOME/.local/bin/system
  if [[ -L $link && $(readlink "$link") == "$HOME_DIR/bin/system" ]]; then :
  elif [[ -e $link || -L $link ]]; then say "$link is something else; it is left as it is. The command is $HOME_DIR/bin/system."
  else
    mkdir -p "${link%/*}"
    ln -s "$HOME_DIR/bin/system" "$link"
  fi

  if [[ $OS == Darwin ]]; then start_job; else start_unit; fi
  await_host
  # The copy in the Host home has done its work once the same text is in place.
  [[ $OS != Darwin ]] || ! cmp -s "$HOME_DIR/system-host.plist" "$DAEMON" || rm -f -- "$HOME_DIR/system-host.plist"
  list_what_is_left
}

{ main "$@"; }
