"""Contact center week simulator.

Follows every call through the phone menu, the waiting line, callbacks and the
people answering. Uses only the Python standard library, so the same file runs
in a web browser (Pyodide), on a server, or from the command line.

Times are minutes after midnight. Waits are clock minutes, so a callback that
rolls to the next morning counts the night as well.
"""
from heapq import heappop, heappush
from math import exp, log, sqrt
from random import Random

SLOT = 15                      # minutes per reporting slot
DAY_START = 480                # 8:00 a.m., the first slot
SLOTS = 56                     # 8:00 a.m. to 10:00 p.m.

# Share of a day's calls that arrive in each half hour from 8:00 a.m.
# Busiest from 11:30 to 1:30, as the marketplace itself tells callers.
WEEKDAY_SHAPE = [.052, .060, .064, .067, .069, .070, .071, .074, .076, .074,
                 .070, .066, .062, .056, .046, .036,
                 .030, .026, .020, .016, .012, .009, .007, .005]
WEEKEND_SHAPE = [.090, .105, .110, .115, .115, .110, .105, .100, .085, .065]

DEFAULTS = {
    "agents": 100,             # people scheduled on a weekday
    "out": 0.12,               # share of them out (sick, leave, training)
    "new_share": 0.0,          # share of the people working who are new
    "new_extra": 0.30,         # extra time a new person needs per call
    "meetings": 20,            # minutes of coaching and meetings per person per day
    "weekend_share": 0.5,      # share of the weekday team that works a weekend day
    "aht": 16.3,               # average handle time in minutes
    "aht_cv": 0.8,             # spread of handle times (standard deviation / average)
    "volume": 1.0,             # calls compared with the base week
    "menu": 0.0,               # share of calls the phone menu finishes on its own
    "callback": True,          # offer a callback instead of holding
    "cb_after": 12,            # offer it when the expected wait passes this many minutes
    "cb_accept": 0.60,         # share of callers who take the offer
    "cb_rule": "place",        # "place" keeps the caller's place, "last" waits for a quiet moment
    "cb_connect": 0.98,        # share of callbacks that reach the caller
    "patience": 120,           # scale of how long callers will hold, in minutes
    "patience_shape": 1.0,     # below 1 means more people give up early
    "balk": 0.40,              # share of the rest who hang up at once when told the wait is long
    "stay": 30,                # minutes people stay after closing to finish callers still holding
    "day_noise": 0.08,         # day to day surprise in call volume
}


def shape_for(day):
    if day.get("weekend"):
        return WEEKEND_SHAPE
    return WEEKDAY_SHAPE[: int((day["close"] - day["open"]) // 30)]


def _roster(day, present, s, rng):
    """One list per person: [shift start, shift end, breaks, next break, slow factor]."""
    op, cl = day["open"], day["close"]
    length = cl - op
    if length >= 720:
        late6, late8 = 0.20, 0.25
    elif length >= 600:
        late6, late8 = 0.35, 0.0
    else:
        late6, late8 = 0.0, 0.0
    n6, n8 = int(present * late6 + .5), int(present * late8 + .5)
    people = []
    for i in range(present):
        u1, u2, u3, u4 = rng.random(), rng.random(), rng.random(), rng.random()
        slow = 1 + s["new_extra"] if u4 < s["new_share"] else 1.0
        if length <= 330:
            people.append([op, cl + 15, [(op + 60 + u1 * (length - 120), 15)], 0, slow])
            continue
        if i < n8:
            start = 1200 - 480
        elif i < n8 + n6:
            start = 1080 - 480
        else:
            start = op
        lunch = start + (0.31 + 0.38 * ((i * 0.6180339887) % 1.0)) * 480
        offs = [(start + 75 + u1 * 60, 15), (lunch, 30), (lunch + 90 + u2 * 50, 15)]
        if s["meetings"] > 0:
            offs.append((start + 20 + u3 * 400, s["meetings"]))
        offs.sort()
        people.append([start, start + 495, offs, 0, slow])
    return people


def simulate_day(day, s, seed, carried=(), calls_log=None, surprise=0.0):
    """Run one day. Returns (totals, slots, callbacks left for the next open day, waits)."""
    op, cl = day["open"], day["close"]
    noise = s["day_noise"]
    expected = day["calls"] * s["volume"] * exp(surprise * noise - noise * noise / 2)
    shape = shape_for(day)
    total = sum(shape)

    # arrivals: a rate that changes each half hour
    ra = Random(seed * 1000003 + 29)
    arrivals = []
    acc, k, edge = 0.0, 0, 0.0
    need = -log(1.0 - ra.random())
    for k, w in enumerate(shape):
        lam = expected * w / total
        if lam <= 0:
            continue
        while need <= edge + lam:
            arrivals.append(op + 30 * k + 30 * (need - edge) / lam)
            need -= log(1.0 - ra.random())
        edge += lam

    rp = Random(seed * 1000003 + 41)
    scheduled = s["agents"] * (s["weekend_share"] if day.get("weekend") else 1.0)
    present_f = scheduled * (1 - s["out"])
    present = int(present_f)
    if rp.random() < present_f - present:
        present += 1
    people = _roster(day, present, s, Random(seed * 1000003 + 53))
    if calls_log is not None and "people" in calls_log:
        people = calls_log["people"](day, people)
    present = len(people)

    rc = Random(seed * 1000003 + 67)
    rnd, gauss = rc.random, rc.gauss
    cv2 = s["aht_cv"] ** 2
    sig = sqrt(log(1 + cv2))
    mu = log(s["aht"]) - sig * sig / 2
    aht = s["aht"]
    menu, cb_on, cb_after = s["menu"], s["callback"], s["cb_after"]
    cb_accept, keep_place, connect = s["cb_accept"], s["cb_rule"] == "place", s["cb_connect"]
    pat, ishape, balk, stay = s["patience"], 1 / s["patience_shape"], s["balk"], s["stay"]

    events = []                                     # (time, person, version)
    version = [0] * present
    state = [0] * present                           # 0 away, 1 free, 2 on a call or a break
    for i, p in enumerate(people):
        heappush(events, (p[0], i, 0))
    free, free_at = [], 0                           # people free, longest waiting first
    line, line_at, holding = [], 0, 0               # callers on hold: [arrived, gives up at, status, call]
    limits = []                                     # (gives up at, index in line)
    backs = [t if isinstance(t, tuple) else (t, None) for t in carried]    # callbacks owed: (asked at, call)
    back_at = 0

    on_phones = busy_now = 0
    slot_calls = [0] * SLOTS
    slot_wait_n, slot_wait = [0] * SLOTS, [0.0] * SLOTS
    slot_hold, slot_back, slot_on, slot_busy = [0] * SLOTS, [0] * SLOTS, [0] * SLOTS, [0] * SLOTS
    next_slot, slot_i = DAY_START + SLOT / 2, 0     # snapshots at the middle of each slot

    calls = finished = live = live5 = backs_done = backs5 = asked = missed = gone = nextday = 0
    wait_live = wait_back = talk = overtime = 0.0
    waits = []
    n = len(arrivals)
    i = 0
    INF = 1e18
    log_call = calls_log["calls"].append if calls_log is not None else None

    while True:
        ta = arrivals[i] if i < n else INF
        te = events[0][0] if events else INF
        t = ta if ta <= te else te
        while next_slot <= t and slot_i < SLOTS:
            while limits and limits[0][0] <= next_slot:
                w = line[heappop(limits)[1]]
                if not w[2]:
                    w[2] = 2
                    holding -= 1
                    gone += 1
            slot_hold[slot_i] = holding
            slot_back[slot_i] = len(backs) - back_at
            slot_on[slot_i] = on_phones
            slot_busy[slot_i] = busy_now
            slot_i += 1
            next_slot += SLOT
        if t == INF:
            break
        while limits and limits[0][0] <= t:
            w = line[heappop(limits)[1]]
            if not w[2]:
                w[2] = 2
                holding -= 1
                gone += 1

        if ta <= te:                                # a caller arrives
            u_menu, u_cb, u_balk, u_pat, z = rnd(), rnd(), rnd(), rnd(), gauss(0, 1)
            calls += 1
            sl = int((t - DAY_START) // SLOT)
            slot_calls[sl] += 1
            i += 1
            rec = None
            if log_call:
                # date, arrived, outcome, answered, person, talk, asked for a callback, date answered
                rec = [day["date"], t, 0, None, None, None, 0, day["date"]]
                log_call(rec)
            if u_menu < menu:
                finished += 1
                if rec:
                    rec[2] = 1
                continue
            who = -1
            while free_at < len(free):
                a, v = free[free_at]
                free_at += 1
                if state[a] == 1 and version[a] == v:
                    who = a
                    break
            if who >= 0:
                h = exp(mu + sig * z) * people[who][4]
                talk += h
                live += 1
                live5 += 1
                waits.append(0.0)
                slot_wait_n[sl] += 1
                version[who] += 1
                state[who] = 2
                busy_now += 1
                heappush(events, (t + h, who, version[who]))
                if rec:
                    rec[2], rec[3], rec[4], rec[5] = 2, t, who, h
                continue
            ahead = holding + (len(backs) - back_at if keep_place else 0)
            expect = ahead * aht / on_phones if on_phones else 1e6
            if expect > cb_after:
                if cb_on and u_cb < cb_accept:
                    asked += 1
                    backs.append((t, (rec, z)))
                    if rec:
                        rec[6] = 1
                    continue
                if u_balk < balk:
                    gone += 1
                    if rec:
                        rec[2], rec[3] = 4, t
                    continue
            limit = t + pat * (-log(1.0 - u_pat)) ** ishape
            heappush(limits, (limit, len(line)))
            line.append([t, limit, 0, rec, z])
            holding += 1
            continue

        _, a, v = heappop(events)                   # a person becomes available
        if v != version[a]:
            continue
        p = people[a]
        st = state[a]
        if v == 0:
            on_phones += 1
        elif st == 2 and p[3] >= 0:
            busy_now -= 1
        if p[3] < 0:                                # back from a break
            p[3] = -p[3]
            on_phones += 1
        offs, nb = p[2], p[3]
        if nb < len(offs) and offs[nb][0] <= t + 1e-9:
            p[3] = -(nb + 1)
            version[a] += 1
            state[a] = 2
            on_phones -= 1
            heappush(events, (t + offs[nb][1], a, version[a]))
            continue
        owed = back_at < len(backs)
        if t >= p[1] and (holding == 0 or t >= p[1] + stay):
            state[a] = 0
            version[a] += 1
            on_phones -= 1
            if t > p[1]:
                overtime += t - p[1]
            continue
        if holding or owed:
            while line_at < len(line) and line[line_at][2]:
                line_at += 1
            has_line = line_at < len(line)
            if has_line and (not owed or not keep_place or line[line_at][0] <= backs[back_at][0]):
                c = line[line_at]
                line_at += 1
                c[2] = 1
                holding -= 1
                w = t - c[0]
                live += 1
                wait_live += w
                if w <= 5:
                    live5 += 1
                waits.append(w)
                sl = int((c[0] - DAY_START) // SLOT)
                slot_wait[sl] += w
                slot_wait_n[sl] += 1
                h = exp(mu + sig * c[4]) * p[4]
                rec = c[3]
                if rec:
                    rec[2], rec[3], rec[4], rec[5] = 2, t, a, h
            else:
                asked_at, extra = backs[back_at]
                back_at += 1
                w = t - asked_at
                rec, z = extra if extra else (None, gauss(0, 1))
                if rnd() < connect:
                    backs_done += 1
                    wait_back += w
                    if w <= 5:
                        backs5 += 1
                    if asked_at < 0:
                        nextday += 1
                    waits.append(w)
                    if asked_at >= DAY_START:
                        sl = int((asked_at - DAY_START) // SLOT)
                        slot_wait[sl] += w
                        slot_wait_n[sl] += 1
                    h = 0.3 + exp(mu + sig * z) * p[4]
                    if rec:
                        rec[2], rec[3], rec[4], rec[5], rec[7] = 3, t, a, h, day["date"]
                else:
                    missed += 1
                    h = 1.0
                    if rec:
                        rec[2], rec[3], rec[4], rec[5], rec[7] = 5, t, a, h, day["date"]
            talk += h
            version[a] += 1
            state[a] = 2
            busy_now += 1
            heappush(events, (t + h, a, version[a]))
        else:                                       # nobody waiting: free until a call, a break or the end of the shift
            state[a] = 1
            version[a] += 1
            free.append((a, version[a]))
            nxt = offs[nb][0] if nb < len(offs) and offs[nb][0] < p[1] else p[1]
            heappush(events, (nxt if nxt > t else t, a, version[a]))

    for c in line[line_at:]:
        if not c[2]:
            c[2] = 2
            gone += 1
    if calls_log is not None:
        for c in line:
            if c[2] == 2 and c[3]:
                c[3][2], c[3][3] = 4, min(c[1], cl + stay + 15)
    left = backs[back_at:] if calls_log is not None else [x[0] for x in backs[back_at:]]
    paid = sum(p[1] - p[0] - 15 for p in people) / 60 if present else 0.0
    totals = {
        "calls": calls, "menu": finished, "live": live, "live5": live5,
        "callbacks": backs_done, "callbacks5": backs5, "asked": asked, "missed": missed,
        "gone": gone, "nextday": nextday, "wait_live": wait_live, "wait_back": wait_back,
        "talk": talk, "overtime": overtime, "people": present, "paid": paid,
        "onphones": sum((p[1] - 15 - p[0]) - sum(b[1] for b in p[2]) for p in people),
    }
    slots = {"calls": slot_calls, "hold": slot_hold, "back": slot_back, "on": slot_on,
             "busy": slot_busy, "wait": slot_wait, "wait_n": slot_wait_n}
    return totals, slots, left, waits


def simulate_week(days, settings=None, seed=1, calls_log=None):
    """Run a week in order, handing unfinished callbacks to the next open day.

    Seeds work in pairs: if seed 1 draws a busier Monday than expected, seed 2 draws
    one that is quieter by the same amount. Averages settle in fewer runs that way.
    """
    s = dict(DEFAULTS)
    if settings:
        s.update(settings)
    owed, out = [], []
    pair, side = (seed + 1) // 2, 1 if seed % 2 else -1
    for d, day in enumerate(days):
        surprise = side * Random(pair * 7919 + d * 104729 + 17).gauss(0, 1)
        totals, slots, left, waits = simulate_day(day, s, seed * 101 + d, owed, calls_log, surprise)
        gap = 1440 * day.get("gap", 1)
        owed = [(x[0] - gap, x[1]) if isinstance(x, tuple) else x - gap for x in left]
        totals["left"] = len(left)
        out.append((totals, slots, waits))
    return out
