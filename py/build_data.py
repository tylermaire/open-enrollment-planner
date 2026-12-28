"""Builds app/data/season.json and the results the page shows before Python has started."""
import csv
import datetime as dt
import json
import os

import planner
from calendar_days import open_days

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "..", "data")
APP = os.path.join(HERE, "..", "app", "data")
FIRST, LAST = "2025-11-02", "2026-01-11"
FLAGS = {"2025-11-02": "Open enrollment begins", "2025-12-14": "December 15: last day for January 1 coverage",
         "2026-01-11": "January 15: last day to enroll"}


def main():
    hours = json.load(open(os.path.join(DATA, "hours.json")))
    check = json.load(open(os.path.join(DATA, "model_check.json")))
    team = {w["week_start"]: w["team"] for w in check["weeks"]}
    weeks = []
    for r in csv.DictReader(open(os.path.join(DATA, "history_weeks.csv"), newline="")):
        if not FIRST <= r["week_start"] <= LAST:
            continue
        d = dt.date.fromisoformat(r["week_start"])
        days = open_days(r["week_start"], float(r["calls"]), hours["hours"], hours["busier_days"])
        for x in days:
            x["calls"] = round(x["calls"], 1)
        weeks.append({"id": r["week_start"], "label": d.strftime("%b ") + str(d.day),
                      "long": d.strftime("%B ") + str(d.day), "calls": int(r["calls"]),
                      "aht": float(r["handle_min"]), "wait": float(r["avg_wait_min"]),
                      "agents": round(team[r["week_start"]] / 0.88), "flag": FLAGS.get(r["week_start"]), "days": days})
    season = {"weeks": weeks}
    os.makedirs(APP, exist_ok=True)
    text = json.dumps(season, separators=(",", ":"))
    open(os.path.join(APP, "season.json"), "w").write(text)
    planner.load(text)
    pick = [w["id"] for w in weeks].index("2025-12-07")
    plans = [{"agents": w["agents"], "aht": w["aht"], "rate": 35} for w in weeks]
    start = {"pick": pick, "weeks": [json.loads(planner.run(i, plans[i], list(range(1, 17)))) for i in range(len(weeks))],
             "watch": json.loads(planner.watch(pick, plans[pick], 1, 0))}
    for w in start["weeks"]:
        w.pop("each")
    open(os.path.join(APP, "start.json"), "w").write(json.dumps(start, separators=(",", ":")))
    json.dump(check, open(os.path.join(APP, "check.json"), "w"), separators=(",", ":"))
    for w, res in zip(weeks, start["weeks"]):
        t = {k: sum(d[k] for d in res["days"]) / res["runs"] for k in res["days"][0]}
        print(w["label"], w["calls"], "people", w["agents"], "within5 %.0f%% hang ups %.0f%% callbacks %.0f%% hold wait %.0f cb wait %.0f cost $%d" % (
            100 * t["live5"] / t["live"], 100 * (t["gone"] + t["missed"]) / t["calls"], 100 * t["callbacks"] / t["calls"],
            t["wait_live"] / t["live"], t["wait_back"] / max(t["callbacks"], 1), res["cost"] / res["runs"]))
    for f in os.listdir(APP):
        print(f, os.path.getsize(os.path.join(APP, f)))


if __name__ == "__main__":
    main()
