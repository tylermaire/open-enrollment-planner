"""Everything the planner page shows is worked out here.

The page sends a plan as JSON and gets JSON back. Each function can run the same
random callers through two different plans, so a difference between plans comes
from the plan and not from luck.
"""
import json

from engine import DAY_START, DEFAULTS, SLOT, SLOTS, simulate_week

SEASON = {"weeks": []}
COUNTS = ("calls", "menu", "live", "live5", "callbacks", "gone", "missed", "asked", "nextday",
          "wait_live", "wait_back", "talk", "overtime", "people", "onphones", "left")
PLAN_KEYS = ("agents", "out", "new_share", "new_extra", "meetings", "aht", "volume", "menu",
             "callback", "cb_after", "cb_accept", "cb_rule")


def load(text):
    global SEASON
    SEASON = json.loads(text)
    return len(SEASON["weeks"])


def settings_for(plan):
    s = {k: plan[k] for k in PLAN_KEYS if k in plan}
    return s


def cost_of(week, plan, overtime_minutes):
    """Scheduled hours are paid whether or not someone is out. Weekends and staying late cost half as much again."""
    rate = plan.get("rate", 35)
    hours = 0.0
    for d in week["days"]:
        if d.get("weekend"):
            hours += plan["agents"] * DEFAULTS["weekend_share"] * (d["close"] - d["open"]) / 60 * 1.5
        else:
            hours += plan["agents"] * 8
    return (hours + overtime_minutes / 60 * 1.5) * rate


def run(week_index, plan, seeds):
    """Simulate a week once per seed. Returns sums, so results from several workers can be added together."""
    week = SEASON["weeks"][week_index]
    s = settings_for(plan)
    nd = len(week["days"])
    days = [dict.fromkeys(COUNTS, 0.0) for _ in range(nd)]
    hold = [[0] * SLOTS for _ in range(nd)]
    back = [[0] * SLOTS for _ in range(nd)]
    on = [[0] * SLOTS for _ in range(nd)]
    each, waits = [], []
    cost = 0.0
    for seed in seeds:
        tot = dict.fromkeys(COUNTS, 0.0)
        for d, (t, sl, w) in enumerate(simulate_week(week["days"], s, seed)):
            row = days[d]
            for k in COUNTS:
                row[k] += t[k]
                tot[k] += t[k]
            h, b, o = hold[d], back[d], on[d]
            sh, sb, so = sl["hold"], sl["back"], sl["on"]
            for i in range(SLOTS):
                h[i] += sh[i]
                b[i] += sb[i]
                o[i] += so[i]
        cost += cost_of(week, plan, tot["overtime"])
        each.append([tot["calls"], tot["live5"], tot["live"], tot["gone"] + tot["missed"], tot["callbacks"]])
    return json.dumps({"runs": len(seeds), "days": days, "hold": hold, "back": back, "on": on,
                       "each": each, "cost": cost})


def service(week_index, plan, seeds):
    """Share of calls answered within 5 minutes, for the staffing search."""
    week = SEASON["weeks"][week_index]
    s = settings_for(plan)
    a = b = 0.0
    for seed in seeds:
        for t, _, _ in simulate_week(week["days"], s, seed):
            a += t["live5"]
            b += t["live"]
    return json.dumps({"live5": a, "live": b})


def watch(week_index, plan, seed, day_index):
    """One simulated day, minute by minute, for the moving picture."""
    week = SEASON["weeks"][week_index]
    s = settings_for(plan)
    log = {"calls": []}
    on = simulate_week(week["days"][: day_index + 1], s, seed, log)[-1][1]["on"]
    day = week["days"][day_index]
    today, op, end = day["date"], day["open"], day["close"] + 60
    rows = [r for r in log["calls"] if r[0] == today]
    # callbacks still owed from the day before are waiting when the lines open
    early = [[r[0], op - 1, *r[2:]] for r in log["calls"] if r[0] < today and r[6] and (r[3] is None or r[7] == today)]
    n = end - op + 1
    hold, owed, helped, gone, menu, talking, calls = ([0] * (n + 1) for _ in range(7))

    def mark(series, t, by):
        i = int(t - op) + 1
        if i <= n:
            series[max(i, 0)] += by

    for r in early + rows:
        _, t, outcome, ans, who, talk, asked, _ = r
        if t >= op:
            mark(calls, t, 1)
        if outcome == 1:
            mark(menu, t, 1)
        elif outcome == 2:
            if ans > t:
                mark(hold, t, 1)
                mark(hold, ans, -1)
            mark(talking, ans, 1)
            mark(talking, ans + talk, -1)
            mark(helped, ans + talk, 1)
        elif outcome == 4:
            if ans > t:
                mark(hold, t, 1)
                mark(hold, ans, -1)
            mark(gone, ans, 1)
        elif outcome in (3, 5) or asked:
            mark(owed, t, 1)
            if ans is not None:
                mark(owed, ans, -1)
                mark(talking, ans, 1)
                mark(talking, ans + talk, -1)
                mark(helped if outcome == 3 else gone, ans + talk, 1)
    for series in (hold, owed, helped, gone, menu, talking, calls):
        run_total = 0
        for i in range(len(series)):
            run_total += series[i]
            series[i] = run_total
    # calls per dot: few enough dots to fit the picture at the busiest moment
    step = max(1, -(-max(owed) // 205), -(-max(hold) // 120), -(-len(rows) // 1500))
    dots = []
    for r in (early + rows)[step // 2::step]:
        _, t, outcome, ans, who, talk, asked, _ = r
        dots.append([round(t, 1), 3 if asked and outcome in (0, 3) else outcome, None if ans is None else round(ans, 1),
                     None if talk is None else round(ans + talk, 1)])
    return json.dumps({"open": op, "close": day["close"], "end": end, "name": day["name"], "date": day["date"],
                       "each": step, "dots": dots, "hold": hold, "owed": owed, "helped": helped, "gone": gone,
                       "menu": menu, "talking": talking, "calls": calls, "on": on})
