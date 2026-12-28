"""Runs the Python simulation and the separate C version on the same weeks and compares them.

Usage: python check/compare_engines.py      (needs gcc, takes about a minute)
"""
import ctypes
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "py"))
from calendar_days import open_days                                       # noqa: E402
from engine import DEFAULTS, shape_for, simulate_week                      # noqa: E402

FIELDS = ["open", "close", "calls", "day_noise", "handle", "handle_cv", "people", "until_6", "until_8", "cb_after", "cb_accept",
          "cb_connect", "patience", "balk", "meetings", "stay", "nights"]
NAMES = ["calls", "live", "callbacks", "gone", "live5", "wait_live", "wait_back", "asked", "missed", "talk"]
WEEKS = [("2025-12-07", 18018, 120, 15.1), ("2025-11-16", 11700, 70, 16.1), ("2026-01-04", 12530, 90, 16.7), ("2026-03-01", 6736, 62, 15.5), ("2026-01-11", 15528, 115, 16.4)]


class Day(ctypes.Structure):
    _fields_ = [(f, ctypes.c_double) for f in FIELDS]


def build():
    path = os.path.join(tempfile.mkdtemp(), "second_engine.so")
    subprocess.run(["gcc", "-O2", "-shared", "-fPIC", "-o", path, os.path.join(HERE, "second_engine.c"), "-lm"], check=True)
    return ctypes.CDLL(path)


def in_c(lib, days, people, handle, runs):
    s, rows, shapes, slots = DEFAULTS, [], [], []
    for d in days:
        length = d["close"] - d["open"]
        late = (0.20, 0.25) if length >= 720 else (0.35, 0) if length >= 600 else (0, 0)
        rows.append(Day(d["open"], d["close"], d["calls"], s["day_noise"], handle, s["aht_cv"], people * (s["weekend_share"] if d["weekend"] else 1), *late,
                        s["cb_after"], s["cb_accept"], s["cb_connect"], s["patience"], s["balk"], s["meetings"], s["stay"], d["gap"]))
        shape = list(shape_for(d))
        slots.append(len(shape))
        shapes += shape + [0] * (30 - len(shape))
    out = (ctypes.c_double * len(NAMES))()
    lib.run_week((Day * len(rows))(*rows), len(rows), (ctypes.c_double * len(shapes))(*shapes), (ctypes.c_int * len(slots))(*slots), 30, ctypes.c_uint64(7), runs, out)
    return dict(zip(NAMES, out))


def in_python(days, people, handle, runs):
    total = dict.fromkeys(NAMES, 0.0)
    for r in range(runs):
        for t, _, _ in simulate_week(days, {"agents": people, "out": 0, "aht": handle}, 1 + r):
            for k in NAMES:
                total[k] += t[k] / runs
    return total


def main():
    lib, worst = build(), 0
    hours = json.load(open(os.path.join(HERE, "..", "data", "hours.json")))
    print("week        version  within 5 min  hung up  callbacks  average wait")
    for start, calls, people, handle in WEEKS:
        days = open_days(start, calls, hours["hours"], hours["busier_days"])
        seen = []
        for name, t in (("Python", in_python(days, people, handle, 60)), ("C", in_c(lib, days, people, handle, 400))):
            v = (100 * t["live5"] / t["live"], 100 * t["gone"] / t["calls"], 100 * t["asked"] / t["calls"], (t["wait_live"] + t["wait_back"]) / (t["live"] + t["callbacks"]))
            seen.append(v)
            print(f"{start}  {name:7}  {v[0]:10.1f}%  {v[1]:6.1f}%  {v[2]:8.1f}%  {v[3]:9.1f} min")
        worst = max(worst, abs(seen[0][0] - seen[1][0]), abs(seen[0][1] - seen[1][1]), abs(seen[0][2] - seen[1][2]))
    print(f"Largest difference: {worst:.1f} points. {'PASS' if worst < 3 else 'FAIL'}")
    return worst < 3


if __name__ == "__main__":
    sys.exit(not main())
