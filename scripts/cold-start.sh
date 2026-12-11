#!/bin/sh
# Cold start, measured: starts the window on a scratch home N times, each from nothing (the window and its brain
# stopped), and prints, per run and as medians, the milliseconds from the launch to each step the kernel marks in
# SPACES_START_LOG (`src/log.rs`): "brain ready", "first frame", "app mounted", "app ready", "usable frame". The last
# is the first frame drawn after the app said it is ready (sidebar and last space drawn): the start's end.
#
#   scripts/cold-start.sh <home> <binary> [runs=10] [repo=.]
#
# Never on the person's home: the home must hold a `pid` file of its own or none, and is a scratch one.
set -u
H=${1:?home}; B=${2:?binary}; N=${3:-10}; R=${4:-$PWD}
case "$H" in /*) ;; *) H=$PWD/$H ;; esac
case "$R" in /*) ;; *) R=$PWD/$R ;; esac
case "$H" in *"Application Support/Spaces"*) echo "not the person's home" >&2; exit 2 ;; esac
OUT=$H/cold-start; mkdir -p "$OUT"
stop() {
  P=$(cat "$H/pid" 2>/dev/null) || return 0
  if ps eww -p "$P" 2>/dev/null | rg -qF "SPACES_HOME=$H"; then
    kill "$P"; i=0; while kill -0 "$P" 2>/dev/null && [ $i -lt 40 ]; do sleep 0.25; i=$((i+1)); done
  fi
  rm -f "$H/pid"
  # The brain ends with the window; wait for its socket to go.
  i=0; while [ -S "$H/brain.sock" ] && pgrep -f "SPACES_HOME=$H" >/dev/null 2>&1 && [ $i -lt 20 ]; do sleep 0.25; i=$((i+1)); done
}
now() { python3 -c 'import time; print(int(time.time()*1000))'; }
stop
for n in $(seq 1 "$N"); do
  L=$OUT/run-$n.log; rm -f "$L"
  sleep 1
  T=$(now)
  nohup sh -c "cd '$R' && exec env SPACES_START_LOG='$L' SPACES_HOME='$H' PI_CODING_AGENT_DIR='$H/pi' SPACES_BRAIN_DIR='$R/brain' '$B'" > "$H/run.log" 2>&1 &
  echo $! > "$H/pid"
  echo "$T launch" > "$L.t0"
  i=0; until rg -q 'usable frame' "$L" 2>/dev/null; do i=$((i+1)); [ $i -gt 300 ] && { echo "run $n: no usable frame in 30 s" >&2; break; }; sleep 0.1; done
  sleep 0.5
  stop
done
python3 - "$OUT" "$N" <<'PY'
import sys, statistics, os
out, n = sys.argv[1], int(sys.argv[2])
steps = ["process", "brain ready", "first frame", "app mounted", "app ready", "usable frame"]
rows = []
for k in range(1, n + 1):
    t0 = int(open(f"{out}/run-{k}.log.t0").read().split()[0])
    seen = {}
    for line in open(f"{out}/run-{k}.log"):
        ms, what = line.rstrip("\n").split(" ", 1)
        seen.setdefault(what, int(ms) - t0)
    rows.append(seen)
    print(f"run {k:2}: " + "  ".join(f"{s}={seen.get(s, '-')}" for s in steps))
print("median : " + "  ".join(f"{s}={statistics.median([r[s] for r in rows if s in r]):.0f}" for s in steps if any(s in r for r in rows)))
PY
