#!/usr/bin/env bash
# Installs a System Host on this Linux machine and starts it: docs/operations/setup.md#install-with-one-command.
# Everything is in functions and the last line runs them, so a download that is cut short runs nothing.

REPOSITORY=https://github.com/tsuuanmi/System.git
SETUP=https://github.com/tsuuanmi/System/blob/main/docs/operations/setup.md
NODE_VERSION=24.24.0
NODE_SHA256_x64=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17
NODE_SHA256_arm64=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31
APPARMOR_BWRAP=/usr/bin/bwrap
# The last line of a unit: a file without it was cut short, as on a full disk.
UNIT_END=WantedBy=default.target
TEMPORARY=()

say() { printf 'install: %s\n' "$*" >&2; }
die() { say "$*"; exit 1; }
cleanup() { [[ ${#TEMPORARY[@]} -eq 0 ]] || rm -rf -- "${TEMPORARY[@]}"; }

usage() {
  cat <<'EOF'
usage: install.sh [--to <commit>]
       curl -fsSL https://raw.githubusercontent.com/tsuuanmi/System/main/install.sh | bash [-s -- --to <commit>]
Installs a System Host in SYSTEM_HOME (~/.system) and starts the user unit system-host.
--to installs that commit in place of the head of main.
EOF
}

# Step 1: what this machine must be. Nothing is changed.
check_machine() {
  local os version
  os=$(uname -s)
  [[ $os != Darwin ]] || die "this is macOS, which is not supported yet: the Host needs Linux."
  [[ $os == Linux ]] || die "this is $os, and the Host needs Linux: run this on a Linux machine."
  case $(uname -m) in
    x86_64) ARCH=x64 ;;
    aarch64) ARCH=arm64; say "aarch64 has not been tried; going on." ;;
    *) die "the architecture $(uname -m) is not supported: use an x86_64 or aarch64 machine." ;;
  esac
  getconf GNU_LIBC_VERSION >/dev/null 2>&1 || die "this system has no glibc (musl?), which the Host's Node needs: use a distribution with glibc."
  [[ $(id -u) != 0 ]] || die "this runs as root, and the Host runs as an ordinary user: log in as one and run this again, without sudo."
  systemctl --user show-environment >/dev/null 2>&1 ||
    die "no systemd user manager answers, as in a shell from su or sudo -i: run this from a login session of the user."
  read -r _ version _ < <(systemctl --version)
  [[ ${version%%[!0-9]*} -ge 236 ]] && command -v systemd-analyze >/dev/null ||
    die "the Host needs systemd 236 or later with systemd-analyze, which Schedules ask for times: use a newer distribution."
  command -v curl >/dev/null && command -v tar >/dev/null && command -v xz >/dev/null ||
    die "curl, and tar with xz, are needed to fetch Node: install them and run this again."
}

# Run the commands given, which need sudo, only after a y from the terminal. Standard input is the script itself.
# Returns 1 on any other answer and without a terminal, and 2 when a command fails.
ask_root() {
  local command answer=''
  say "this needs these commands:"
  printf '  %s\n' "$@" >&2
  if { : </dev/tty; } 2>/dev/null; then
    printf 'Run them now? [y/N] ' >/dev/tty
    read -r answer </dev/tty || true
  fi
  [[ $answer == [yY] ]] || return 1
  for command in "$@"; do eval "$command" </dev/tty || { say "this failed: $command"; return 2; }; done
}

# The same for commands the install cannot go on without.
as_root() {
  local status=0
  ask_root "$@" || status=$?
  [[ $status != 1 ]] || die "run them, and then this command again."
  [[ $status == 0 ]] || exit 1
}

namespace_works() {
  bwrap --dev-bind / / --unshare-pid --as-pid-1 --proc /proc -- /bin/sh -c '"$@"; exit $?' system-command /bin/true </dev/null
}

# Step 3: git, and a bubblewrap that really runs.
need_packages() {
  local missing=() why first
  command -v git >/dev/null || missing+=(git)
  command -v bwrap >/dev/null || missing+=(bubblewrap)
  if [[ ${#missing[@]} -gt 0 ]]; then
    # A new image has empty package lists, so apt-get reads them first.
    if command -v apt-get >/dev/null; then as_root "sudo apt-get update" "sudo apt-get install -y ${missing[*]}"
    elif command -v dnf >/dev/null; then as_root "sudo dnf install -y ${missing[*]}"
    elif command -v pacman >/dev/null; then as_root "sudo pacman -S --needed --noconfirm ${missing[*]}"
    elif command -v zypper >/dev/null; then as_root "sudo zypper --non-interactive install ${missing[*]}"
    else die "install ${missing[*]} with this system's package manager and run this again."
    fi
  fi
  why=$(namespace_works 2>&1) && return
  [[ $(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null) == 1 ]] ||
    die "bubblewrap cannot make a process namespace (${why:-it exited with an error}): allow unprivileged user namespaces and run this again."
  # For bubblewrap alone: the restriction stays on for every other program.
  first=$(command -v bwrap)
  [[ $first -ef $APPARMOR_BWRAP ]] ||
    die "the first bwrap on PATH is $first, and the AppArmor profile that allows user namespaces is for /usr/bin/bwrap: remove $first from PATH and run this again."
  say "with an AppArmor profile, any program of this machine can then make user namespaces through /usr/bin/bwrap, which the restriction otherwise prevents."
  as_root "printf '%s\\n' 'abi <abi/4.0>,' 'include <tunables/global>' 'profile system-bwrap /usr/bin/bwrap flags=(unconfined) {' '  userns,' '}' | sudo tee /etc/apparmor.d/system-bwrap >/dev/null" \
    "sudo apparmor_parser -r /etc/apparmor.d/system-bwrap"
  why=$(namespace_works 2>&1) || die "bubblewrap still cannot make a process namespace (${why:-it exited with an error}). /etc/apparmor.d/system-bwrap was written; to remove it: sudo apparmor_parser -R /etc/apparmor.d/system-bwrap && sudo rm /etc/apparmor.d/system-bwrap"
}

# The Host's own Node, unpacked beside its place and renamed, so no half of one is ever used.
need_node() {
  NODE_DIR=$HOME_DIR/node/v$NODE_VERSION
  [[ ! -x $NODE_DIR/bin/node ]] || return 0
  local name=node-v$NODE_VERSION-linux-$ARCH sum=NODE_SHA256_$ARCH unpack
  (umask 077 && mkdir -p "$HOME_DIR/node")
  unpack=$(mktemp -d "$HOME_DIR/node/.unpack.XXXXXX")
  TEMPORARY+=("$unpack")
  say "downloading Node $NODE_VERSION"
  curl -fsSL -o "$unpack/$name.tar.xz" "https://nodejs.org/dist/v$NODE_VERSION/$name.tar.xz" </dev/null || die "Node could not be downloaded: run this again."
  printf '%s  %s\n' "${!sum}" "$unpack/$name.tar.xz" | sha256sum --check --status ||
    die "the checksum of the downloaded Node differs from the one this script names, so nothing was unpacked: run this again."
  tar -xJf "$unpack/$name.tar.xz" -C "$unpack"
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
  node "$clone/System/packages/host/bin/host.ts" update "${args[@]}" </dev/null >&2
}

host_answers() { timeout 10 "$HOME_DIR/bin/system" host status >/dev/null 2>&1 </dev/null; }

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

# A unit of another home or of a checkout: waiting for its Host or starting it would help nobody.
refuse_another_host() {
  local dir real line runs='it names no command'
  real=$(cd "$HOME_DIR" 2>/dev/null && pwd -P) || real=$HOME_DIR
  for dir in "${HOME_DIR%/}" "$real"; do
    # As a unit line writes it.
    dir=${dir//\\/\\\\}
    dir=${dir//\"/\\\"}
    dir=${dir//\%/%%}
    dir=${dir//\$/\$\$}
    [[ $UNIT_TEXT != *"$dir/current/"* ]] || return 0
  done
  while IFS= read -r line; do [[ $line != ExecStart=* ]] || runs=$line; done <<<"$UNIT_TEXT"
  die "$UNIT is there and runs another Host, not the install in $HOME_DIR: $runs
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

# Step 7: the service. A unit that is there means enable, start and reload nothing: its Host may have been stopped
# on purpose. Else linger, then the unit file, written last so that a run cut short before it is finished by the next.
start_unit() {
  local unit=$HOME/.config/systemd/user/system-host.service path=$PATH user new state
  user=$(id -un)
  LINGER_OFF=''
  if [[ -n $UNIT ]]; then
    say "$UNIT is there; it is left as it is, and nothing is enabled or started."
    # The Host of an active unit is still starting, and systemd starts that of an activating one by itself, after the
    # pause that follows a crash: await_host waits for both.
    host_answers || state=$(systemctl --user is-active system-host) || [[ $state == activating ]] || die "the Host does not answer. To start it: systemctl --user enable --now system-host
Do not run that if the Host was moved to another machine: two Hosts would then run on copies of one store."
    [[ $(loginctl show-user "$user" --property=Linger --value </dev/null) == yes ]] || LINGER_OFF=$user
    return
  fi
  # Without linger systemd stops the Host at logout. The install goes on without it.
  if loginctl --no-ask-password enable-linger "$user" </dev/null; then say "linger is on for $user, so the Host goes on when you log out."
  else ask_root "sudo loginctl enable-linger $user" || LINGER_OFF=$user
  fi
  [[ :$path: == *":$HOME/.local/bin:"* ]] || path=$path:$HOME/.local/bin
  mkdir -p "${unit%/*}"
  chmod go-w "${unit%/*}"
  new=$(mktemp "$unit.XXXXXX")
  TEMPORARY+=("$new")
  PATH=$path "$HOME_DIR/bin/system" unit >"$new" && [[ $(tail -n 1 "$new") == "$UNIT_END" ]] ||
    die "the unit could not be written whole, so $unit was not made and nothing was started: free space on the disk, or mend what is said above, and run this again."
  mv "$new" "$unit"
  systemctl --user daemon-reload
  systemctl --user enable --now system-host
}

# Step 8: the Host answers, ready, from the release current names. One minute at most.
await_host() {
  local release status end=$((SECONDS + 60))
  release=$(cd "$HOME_DIR/current" && pwd -P)
  while ((SECONDS < end)); do
    status=$(timeout 10 "$HOME_DIR/bin/system" host status 2>/dev/null </dev/null) &&
      node -e 'const s = JSON.parse(process.argv[1]); process.exit(s.ready === true && s.root === process.argv[2] ? 0 : 1)' "$status" "$release" 2>/dev/null &&
      return
    sleep 1
  done
  die "the Host does not answer as ready from $release after a minute: journalctl --user -u system-host has the reason of a crash.
While systemctl --user is-active system-host prints active or activating, systemd starts a crashed Host again by itself: start nothing, wait and ask again: $(printf %q "$HOME_DIR/bin/system") host status"
}

# Step 9: what only the person can do.
list_what_is_left() {
  local zone
  zone=$(readlink -f /etc/localtime || true)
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

main() {
  set -euo pipefail
  TO=''
  while [[ $# -gt 0 ]]; do
    case $1 in
      --help) usage; return ;;
      --to) [[ -n ${2-} ]] || { usage >&2; exit 2; }; TO=$2; shift 2 ;;
      *) usage >&2; exit 2 ;;
    esac
  done
  trap cleanup EXIT
  check_machine

  # Step 2: what the Host home holds.
  HOME_DIR=${SYSTEM_HOME:-$HOME/.system}
  [[ $HOME_DIR == /* ]] || HOME_DIR=$PWD/$HOME_DIR
  local installed=''
  if [[ -e $HOME_DIR/current || -L $HOME_DIR/current ]]; then
    installed=1
    say "an install is in $HOME_DIR; it is not updated here (system update does that)."
    [[ -z $TO ]] || say "--to $TO is ignored: to move this install, run system update --to $TO"
  elif [[ -e $HOME_DIR/state.sqlite ]]; then
    die "$HOME_DIR holds a state.sqlite and no install, so nothing was changed: \`host check\` or \`host serve\`, run from a checkout without a SYSTEM_HOME of its own, makes one.
If a Host carried Works on it, keep it and follow $SETUP#install-the-host. If not, move $HOME_DIR/state.sqlite away and run this again."
  fi

  find_unit
  [[ -z $UNIT ]] || refuse_another_host
  [[ -z $installed || -n $UNIT || ! -e $HOME_DIR/state.sqlite || ! -x $HOME_DIR/bin/system ]] || refuse_to_start_again

  need_packages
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

  start_unit
  await_host
  list_what_is_left
}

{ main "$@"; }
