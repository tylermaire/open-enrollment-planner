"""Turns a week of calls into open days with hours and an expected share of calls."""
import datetime as dt

from engine import WEEKDAY_SHAPE

# Relative size of a weekday, Monday to Sunday. Mondays run heavy and midweek runs light.
WEEKDAY_SIZE = [1.22, 1.04, 0.95, 0.95, 0.86, 0.30, 0.22]
SHAPE_TOTAL_8H = sum(WEEKDAY_SHAPE[:16])    # calls that fall between 8:00 and 4:00
EVENING = WEEKDAY_SHAPE[16:]


def minutes(text):
    h, m = text.split(":")
    return int(h) * 60 + int(m)


def open_days(week_start, calls, hours, boosts=None):
    """hours: {ISO date: [open, close] or None}. Weekdays not listed are 8:00 to 16:00."""
    boosts = boosts or {}
    start = dt.date.fromisoformat(week_start)
    days = []
    for i in range(7):
        d = start + dt.timedelta(i)
        key = d.isoformat()
        span = hours.get(key, "default")
        if span == "default":
            span = None if d.weekday() > 4 else ["8:00", "16:00"]
        if span is None:
            continue
        op, cl = minutes(span[0]), minutes(span[1])
        weekend = d.weekday() > 4
        size = WEEKDAY_SIZE[d.weekday()]
        if not weekend and cl > 960:
            size *= (SHAPE_TOTAL_8H + sum(EVENING[: (cl - 960) // 30])) / SHAPE_TOTAL_8H
        size *= boosts.get(key, 1.0)
        days.append({"date": key, "name": d.strftime("%a"), "open": op, "close": cl,
                     "weekend": weekend, "size": size})
    total = sum(x["size"] for x in days)
    for j, x in enumerate(days):
        x["calls"] = calls * x.pop("size") / total
        x["gap"] = ((dt.date.fromisoformat(days[j + 1]["date"]) - dt.date.fromisoformat(x["date"])).days
                    if j + 1 < len(days) else 3)
    return days
