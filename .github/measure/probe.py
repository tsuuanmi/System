# One write through to the disk each half second, and the pressure of the machine, until it is ended; then a summary.
import os, signal, sys, time, json
stop = []
signal.signal(signal.SIGTERM, lambda *_: stop.append(1))
f = open(os.path.expanduser('~/probe'), 'wb'); rows = []; t0 = time.time()
psi = lambda k: int(open(f'/proc/pressure/{k}').read().split('total=')[1].split()[0]) / 1e6
last = (time.time(), psi('cpu'), psi('io'), psi('memory'))
while not stop:
    f.write(b'x' * 4096); f.flush(); s = time.time(); os.fsync(f.fileno()); e = time.time()
    now = (e, psi('cpu'), psi('io'), psi('memory')); d = now[0] - last[0]
    rows.append((round(s - t0), e - s, *[(now[i] - last[i]) / d for i in (1, 2, 3)])); last = now
    time.sleep(.5)
w = sorted(r[1] for r in rows)
print(f'fsync: {len(w)} writes, median {w[len(w)//2]*1000:.0f} ms, p90 {w[int(len(w)*.9)]*1000:.0f} ms, p99 {w[int(len(w)*.99)]*1000:.0f} ms, max {w[-1]:.1f} s')
for i, k in ((2, 'cpu'), (3, 'io'), (4, 'memory')): print(k, 'pressure mean %.0f%%' % (100 * sum(r[i] for r in rows) / len(rows)))
print('longest writes (second of the run, seconds):', [(r[0], round(r[1], 1)) for r in sorted(rows, key=lambda r: -r[1])[:12]])
L = [json.loads(l) for l in open('/tmp/lag')] if os.path.exists('/tmp/lag') else []
a = sorted((x for x in L if 'lag' in x), key=lambda x: -x['lag'])
print(len(a), 'standstills of a Host over 1.5 s; the longest:'); [print(' ', x) for x in a[:10]]
