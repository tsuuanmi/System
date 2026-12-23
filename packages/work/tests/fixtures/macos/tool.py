#!/usr/bin/env python3
"""
Stand-ins for the programs of macOS that packages/work/src/macos.ts calls, on Linux. One file, called by the name of a
link to it: launchctl, sandbox-exec, ps, perl or sysctl. The directory of the links holds the state of the stand-in
launchd: a file for each job, and `calls`, the command lines it got.

The coalition of a job is what descends from its keeper, a process that takes in every orphan below it (a child
subreaper), so that a child leaves it by no fork, session or environment, as on macOS. Each refuses what the real one
refuses, as far as the code could meet it. Not shown: sandbox-exec here stops no signal and allows a second one inside.

A file `fail-<name>` makes that program fail. A file `unreadable` holds the ID of a process whose coalition is refused.
"""
import ctypes, json, os, plistlib, resource, signal, stat, subprocess, sys, time

STATE = os.path.dirname(os.path.abspath(sys.argv[0]))
NAME = os.path.basename(sys.argv[0])
ARGS = sys.argv[1:]


def refuse(status, text):
    sys.stderr.write(text + '\n')
    sys.exit(status)


def alive(pid):
    try:
        with open(f'/proc/{pid}/stat') as file:
            return file.read().rpartition(')')[2].split()[0] != 'Z'
    except OSError:
        return False


def keep(job, plist):
    """Runs in the keeper: start the job, take in its orphans and stay until the last has ended."""
    os.setsid()
    ctypes.CDLL(None).prctl(36, 1, 0, 0, 0)
    soft = plist.get('SoftResourceLimits', {}).get('NumberOfFiles', 256)
    main = os.fork()
    if main == 0:
        os.setsid()
        null = os.open('/dev/null', os.O_RDWR)
        log = os.open(plist['StandardErrorPath'], os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o644) if 'StandardErrorPath' in plist else null
        os.dup2(null, 0), os.dup2(null, 1), os.dup2(log, 2)
        os.closerange(3, 256)
        os.chdir('/')
        os.umask(0o022)
        resource.setrlimit(resource.RLIMIT_NOFILE, (soft, resource.getrlimit(resource.RLIMIT_NOFILE)[1]))
        os.execve(plist['ProgramArguments'][0], plist['ProgramArguments'], {'PATH': '/usr/bin:/bin:/usr/sbin:/sbin'})
    with open(job + '.new', 'w') as file:
        json.dump({'keeper': os.getpid(), 'main': main}, file)
    os.rename(job + '.new', job)
    null = os.open('/dev/null', os.O_RDWR)
    for fd in range(3):
        os.dup2(null, fd)
    os.closerange(3, 256)
    while True:
        try:
            os.wait()
        except ChildProcessError:
            os._exit(0)


def launchctl():
    with open(f'{STATE}/calls', 'a') as file:
        file.write(json.dumps(ARGS) + '\n')
    domain = f'user/{os.getuid()}'
    if ARGS[0] == 'bootstrap' and ARGS[1] == domain and len(ARGS) == 3:
        mode = os.stat(ARGS[2]).st_mode
        with open(ARGS[2], 'rb') as file:
            text = file.read()
        plist = plistlib.loads(text)
        with open(f'{STATE}/plists', 'ab') as file:
            file.write(text)
        job = f"{STATE}/{plist['Label']}.job"
        if stat.S_IMODE(mode) & 0o022 or plist.get('LimitLoadToSessionType', 'Aqua') != 'Background' or not plist['ProgramArguments'][0].startswith('/') or os.path.exists(job):
            refuse(5, 'Bootstrap failed: 5: Input/output error')
        if os.fork() == 0:
            keep(job, plist)
        while not os.path.exists(job):
            time.sleep(0.005)
    elif ARGS[0] == 'bootout' and ARGS[1].startswith(domain + '/') and len(ARGS) == 2:
        job = f'{STATE}/{ARGS[1][len(domain) + 1:]}.job'
        try:
            with open(job) as file:
                main = json.load(file)['main']
        except FileNotFoundError:
            refuse(3, 'Boot-out failed: 3: No such process')
        # The process of the job only: what left its session stays.
        until = time.time() + 20
        if alive(main):
            os.kill(main, signal.SIGTERM)
        while alive(main):
            if time.time() > until:
                os.kill(main, signal.SIGKILL)
            time.sleep(0.005)
        # The coalition is still there while a process of it is: the keeper is found by the file's new name.
        try:
            os.rename(job, job[:-4] + '.removed')
        except FileNotFoundError:
            pass
    else:
        refuse(64, f'launchctl: {ARGS}')


def ps():
    # An `=` ends the list of keywords: what follows it is the heading, a comma too.
    keywords = [value for option, value in zip(ARGS[1:], ARGS[2:]) if option == '-o']
    if any(',' in keyword for keyword in keywords) or ARGS[0] not in ('-ax', '-axww', '-axwwE'):
        refuse(1, f'ps: {ARGS}')
    for name in os.listdir('/proc'):
        if not name.isdigit():
            continue
        try:
            uid = os.stat(f'/proc/{name}').st_uid
            with open(f'/proc/{name}/cmdline', 'rb') as file:
                command = file.read()
            if 'E' in ARGS[0] and uid == os.getuid():
                with open(f'/proc/{name}/environ', 'rb') as file:
                    command += file.read()
        except OSError:
            continue
        shown = {'pid=': name, 'uid=': str(uid), 'command=': command.replace(b'\0', b' ').replace(b'\n', b'\\n').decode(errors='replace')}
        print(' '.join(shown[keyword] for keyword in keywords))


def sandbox_exec():
    if ARGS[0] != '-p' or not ARGS[1].startswith('(version 1)'):
        refuse(64, f'sandbox-exec: {ARGS}')
    try:
        os.execvp(ARGS[2], ARGS[2:])
    except OSError as error:
        refuse(71, f"sandbox-exec: execvp() of '{ARGS[2]}' failed: {error.strerror}")


def sysctl():
    if ARGS != ['-n', 'kern.bootsessionuuid']:
        refuse(1, f'sysctl: unknown oid {ARGS}')
    with open(f'{STATE}/boot') as file:
        print(file.read())


if os.path.exists(f'{STATE}/fail-{NAME}'):
    refuse(1, f'{NAME} fails here')
if NAME == 'perl':
    # The real perl runs the real text; only its `syscall` is the stand-in's.
    os.environ['COALITIONS'] = STATE
    os.execv('/usr/bin/perl', ['perl', '-I' + os.path.dirname(os.path.realpath(__file__)), '-MCoalitions', *ARGS])
{'launchctl': launchctl, 'ps': ps, 'sandbox-exec': sandbox_exec, 'sysctl': sysctl}[NAME]()
sys.stdout.flush()
