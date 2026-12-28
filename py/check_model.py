"""Sets each week's team size from the published average wait, then checks the
model against two published numbers it was not given: the share of calls answered
within 5 minutes and the share of callers who hung up.

Usage: python check_model.py        (about a minute on two cores)
"""
import csv
import json
import os
from multiprocessing import Pool

from calendar_days import open_days
from engine import simulate_week

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "..", "data")


def rows(name):
    with open(os.path.join(DATA, name), newline="") as f:
        return list(csv.DictReader(f))


HOURS = json.load(open(os.path.join(DATA, "hours.json")))


def average_wait(days, team, aht, reps, seed0):
    wait = answered = 0.0
    for r in range(reps):
        for t, _, _ in simulate_week(days, {"agents": team, "out": 0, "aht": aht}, seed0 + r):
            wait += t["wait_live"] + t["wait_back"]
            answered += t["live"] + t["callbacks"]
    return wait / max(answered, 1)


def fit_week(row):
    """Find the team size whose simulated wait matches the published one."""
    days = open_days(row["week_start"], float(row["calls"]), HOURS["hours"], HOURS["busier_days"])
    aht, target = float(row["handle_min"]), max(float(row["avg_wait_min"]), 0.35)
    lo, hi = 12.0, 260.0
    for _ in range(9):
        mid = (lo + hi) / 2
        if average_wait(days, mid, aht, 8, 1) > target:
            lo = mid
        else:
            hi = mid
    team = (lo + hi) / 2
    by_day = {}
    for r in range(24):
        for day, (t, _, _) in zip(days, simulate_week(days, {"agents": team, "out": 0, "aht": aht}, 501 + r)):
            b = by_day.setdefault(day["date"], {})
            for k, v in t.items():
                b[k] = b.get(k, 0.0) + v / 24
    return row["week_start"], round(team, 1), by_day


def main():
    with Pool() as pool:
        fitted = pool.map(fit_week, rows("history_weeks.csv"), chunksize=1)
    months, weeks = {}, []
    for start, team, by_day in fitted:
        tot = {}
        for date, t in by_day.items():
            m = months.setdefault(date[:7], {})
            for k, v in t.items():
                m[k] = m.get(k, 0.0) + v
                tot[k] = tot.get(k, 0.0) + v
        weeks.append({"week_start": start, "team": team,
                      "within5": round(100 * tot["live5"] / tot["live"], 1),
                      "hangups": round(100 * tot["gone"] / tot["calls"], 1),
                      "callback": round(100 * tot["asked"] / tot["calls"], 1),
                      "wait": round((tot["wait_live"] + tot["wait_back"]) / (tot["live"] + tot["callbacks"]), 1)})
    table = []
    for r in rows("history_months.csv"):
        m = months[r["month"]]
        table.append({"month": r["month"], "used_for": r["used_for"],
                      "published_within5": float(r["within5_pct"]), "model_within5": round(100 * m["live5"] / m["live"], 1),
                      "published_hangups": float(r["hangup_pct"]), "model_hangups": round(100 * m["gone"] / m["calls"], 1)})
    test = [r for r in table if r["used_for"] == "checking"]
    miss5 = sum(abs(r["published_within5"] - r["model_within5"]) for r in test) / len(test)
    misshu = sum(abs(r["published_hangups"] - r["model_hangups"]) for r in test) / len(test)
    json.dump({"months": table, "weeks": weeks, "miss_within5": round(miss5, 1), "miss_hangups": round(misshu, 1)},
              open(os.path.join(DATA, "model_check.json"), "w"), indent=1)
    for r in table:
        print(r["month"], r["used_for"].ljust(8), "within 5 min: published %5.1f model %5.1f   hang ups: published %4.1f model %4.1f" % (
            r["published_within5"], r["model_within5"], r["published_hangups"], r["model_hangups"]))
    print("Average miss on the %d checking months: %.1f points within 5 min, %.1f points hang ups" % (len(test), miss5, misshu))


if __name__ == "__main__":
    main()
