/* A second, separate version of the call simulation, written in C.
 *
 * Its only job is to catch mistakes in the Python version (py/engine.py). Both follow the same rules
 * with different code and different random numbers, so their averages should match.
 * compare_engines.py builds this file, runs both, and prints the results side by side.
 *
 * Times are minutes after midnight.
 */
#include <math.h>
#include <stdint.h>
#include <string.h>

#define MAX_PEOPLE 600
#define MAX_CALLS 20000

typedef struct {
    double open, close;        /* opening hours */
    double calls;              /* calls expected that day */
    double day_noise;          /* day to day surprise in volume */
    double handle, handle_cv;  /* average handle time and its spread */
    double people;             /* people working that day */
    double until_6, until_8;   /* share of people on late shifts */
    double cb_after;           /* offer a callback when the expected wait passes this */
    double cb_accept;          /* share of callers who take it */
    double cb_connect;         /* share of callbacks that reach the caller */
    double patience;           /* average minutes a caller will hold */
    double balk;               /* share of the rest who hang up when told the wait is long */
    double meetings;           /* minutes of meetings per person */
    double stay;               /* minutes people stay after closing */
    double nights;             /* days until the next open day */
} Day;

enum { CALLS, LIVE, CALLBACKS, GONE, LIVE_5, WAIT_LIVE, WAIT_BACK, ASKED, MISSED, TALK, RESULTS };

/* ---- random numbers ---- */
static uint64_t seed_state;
static double uniform(void) {
    uint64_t z = (seed_state += 0x9E3779B97F4A7C15ULL);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
    z ^= z >> 31;
    return ((z >> 11) + 0.5) / 9007199254740992.0;
}
static double exponential(void) { return -log(uniform()); }
static double normal(void) {
    double r = sqrt(-2 * log(uniform()));
    return r * cos(6.283185307179586 * uniform());
}

/* ---- the list of coming events, soonest first ---- */
typedef struct { double time; int id, version; } Event;
typedef struct { Event *item; int count; } Heap;

static void push(Heap *h, double time, int id, int version) {
    int i = h->count++;
    while (i > 0 && h->item[(i - 1) / 2].time > time) {
        h->item[i] = h->item[(i - 1) / 2];
        i = (i - 1) / 2;
    }
    h->item[i] = (Event){time, id, version};
}
static Event pop(Heap *h) {
    Event first = h->item[0], last = h->item[--h->count];
    int i = 0;
    for (;;) {
        int child = 2 * i + 1;
        if (child >= h->count) break;
        if (child + 1 < h->count && h->item[child + 1].time < h->item[child].time) child++;
        if (h->item[child].time >= last.time) break;
        h->item[i] = h->item[child];
        i = child;
    }
    h->item[i] = last;
    return first;
}

/* ---- people ---- */
typedef enum { AWAY, FREE, BUSY } State;
typedef struct {
    double start, end, off_at[4], off_for[4];
    int offs, next_off, version, on_break;
    State state;
} Person;

static void add_break(Person *p, double at, double minutes) {
    int i = p->offs++;
    while (i > 0 && p->off_at[i - 1] > at) {
        p->off_at[i] = p->off_at[i - 1];
        p->off_for[i] = p->off_for[i - 1];
        i--;
    }
    p->off_at[i] = at;
    p->off_for[i] = minutes;
}

static void plan_shift(Person *p, int number, const Day *d, int until_8, int until_6) {
    double length = d->close - d->open;
    memset(p, 0, sizeof *p);
    p->state = AWAY;
    if (length <= 330) { /* short weekend day: one break */
        p->start = d->open;
        p->end = d->close + 15;
        add_break(p, d->open + 60 + uniform() * (length - 120), 15);
        return;
    }
    p->start = number < until_8 ? 1200 - 480 : number < until_8 + until_6 ? 1080 - 480 : d->open;
    p->end = p->start + 495;
    double spread = number * 0.6180339 - floor(number * 0.6180339);
    double lunch = p->start + (0.31 + 0.38 * spread) * 480;
    add_break(p, p->start + 75 + uniform() * 60, 15);
    add_break(p, lunch, 30);
    add_break(p, lunch + 90 + uniform() * 50, 15);
    if (d->meetings > 0) add_break(p, p->start + 20 + uniform() * 400, d->meetings);
}

/* ---- callbacks that roll to the next open day ---- */
static double carried[MAX_CALLS];
static int carried_count;

static void run_day(const Day *d, const double *shape, int slots, double *out) {
    static double arrives[MAX_CALLS], asked[2 * MAX_CALLS], hold_from[MAX_CALLS];
    static char hold_state[MAX_CALLS]; /* 0 holding, 1 answered, 2 hung up */
    static Event event_space[2 * MAX_CALLS + 12 * MAX_PEOPLE], limit_space[MAX_CALLS];
    static int free_id[4 * MAX_CALLS], free_version[4 * MAX_CALLS];
    static Person person[MAX_PEOPLE];
    Heap events = {event_space, 0}, limits = {limit_space, 0};

    /* calls for the day, half hour by half hour */
    double total = 0, busy_day = exp(d->day_noise * normal() - d->day_noise * d->day_noise / 2);
    int calls = 0;
    for (int i = 0; i < slots; i++) total += shape[i];
    for (int i = 0; i < slots; i++) {
        double expected = d->calls * busy_day * shape[i] / total, t = 0;
        while ((t += exponential() / expected * 30) < 30 && calls < MAX_CALLS) arrives[calls++] = d->open + 30 * i + t;
    }

    /* people */
    int people = (int)d->people;
    if (uniform() < d->people - people) people++;
    int until_6 = (int)(people * d->until_6 + .5), until_8 = (int)(people * d->until_8 + .5);
    for (int i = 0; i < people; i++) {
        plan_shift(&person[i], i, d, until_8, until_6);
        push(&events, person[i].start, i, 0);
    }

    double sigma = sqrt(log(1 + d->handle_cv * d->handle_cv)), mu = log(d->handle) - sigma * sigma / 2;
    int next_call = 0, on_phones = 0, holding = 0;
    int hold_first = 0, hold_last = 0, back_first = 0, back_last = 0, free_first = 0, free_last = 0;
    for (int i = 0; i < carried_count; i++) asked[back_last++] = carried[i];

    for (;;) {
        double call_time = next_call < calls ? arrives[next_call] : 1e18;
        double event_time = events.count ? events.item[0].time : 1e18;
        double t = call_time <= event_time ? call_time : event_time;
        if (t >= 1e18) break;
        while (limits.count && limits.item[0].time <= t) { /* callers who run out of patience */
            int c = pop(&limits).id;
            if (hold_state[c] == 0) { hold_state[c] = 2; holding--; out[GONE]++; }
        }

        if (call_time <= event_time) { /* a call comes in */
            next_call++;
            out[CALLS]++;
            int who = -1;
            while (free_first < free_last && who < 0) {
                int i = free_id[free_first], v = free_version[free_first++];
                if (person[i].state == FREE && person[i].version == v) who = i;
            }
            if (who >= 0) {
                double talk = exp(mu + sigma * normal());
                person[who].state = BUSY;
                push(&events, t + talk, who, ++person[who].version);
                out[LIVE]++; out[LIVE_5]++; out[TALK] += talk;
                continue;
            }
            double wait = on_phones ? (holding + back_last - back_first) * d->handle / on_phones : 1e6;
            if (wait > d->cb_after && uniform() < d->cb_accept) { out[ASKED]++; asked[back_last++] = t; continue; }
            if (wait > d->cb_after && uniform() < d->balk) { out[GONE]++; continue; }
            hold_from[hold_last] = t;
            hold_state[hold_last] = 0;
            push(&limits, t + d->patience * exponential(), hold_last++, 0);
            holding++;
            continue;
        }

        Event e = pop(&events); /* a person starts, finishes a call, or reaches a break or the end */
        Person *p = &person[e.id];
        if (e.version != p->version) continue;
        if (p->state == AWAY || p->on_break) { on_phones++; p->on_break = 0; }
        p->version++;
        p->state = BUSY;
        if (p->next_off < p->offs && p->off_at[p->next_off] <= t + 1e-9) {
            on_phones--;
            p->on_break = 1;
            push(&events, t + p->off_for[p->next_off++], e.id, p->version);
            continue;
        }
        int waiting = holding > 0 || back_last > back_first;
        if (t >= p->end && (!holding || t >= p->end + d->stay)) { on_phones--; p->state = AWAY; p->version = -1; continue; }
        if (!waiting) {
            double until = p->next_off < p->offs && p->off_at[p->next_off] < p->end ? p->off_at[p->next_off] : p->end;
            p->state = FREE;
            free_id[free_last] = e.id;
            free_version[free_last++] = p->version;
            push(&events, until > t ? until : t, e.id, p->version);
            continue;
        }
        while (hold_first < hold_last && hold_state[hold_first]) hold_first++;
        int line = hold_first < hold_last, back = back_first < back_last;
        double talk;
        if (line && (!back || hold_from[hold_first] <= asked[back_first])) { /* whoever called first goes first */
            double w = t - hold_from[hold_first];
            hold_state[hold_first++] = 1;
            holding--;
            talk = exp(mu + sigma * normal());
            out[LIVE]++; out[WAIT_LIVE] += w; out[LIVE_5] += w <= 5;
        } else {
            double w = t - asked[back_first++];
            if (uniform() < d->cb_connect) { talk = 0.3 + exp(mu + sigma * normal()); out[CALLBACKS]++; out[WAIT_BACK] += w; }
            else { talk = 1; out[MISSED]++; }
        }
        out[TALK] += talk;
        push(&events, t + talk, e.id, p->version);
    }
    for (int i = hold_first; i < hold_last; i++) out[GONE] += hold_state[i] == 0;
    carried_count = 0;
    for (int i = back_first; i < back_last && carried_count < MAX_CALLS; i++) carried[carried_count++] = asked[i] - 1440 * d->nights;
}

/* Runs a week many times and returns the average of each result. */
void run_week(const Day *days, int count, const double *shapes, const int *slots, int width, uint64_t seed, int runs, double *out) {
    memset(out, 0, RESULTS * sizeof *out);
    for (int r = 0; r < runs; r++) {
        seed_state = seed + r * 1000003ULL;
        carried_count = 0;
        for (int d = 0; d < count; d++) run_day(&days[d], shapes + d * width, slots[d], out);
    }
    for (int i = 0; i < RESULTS; i++) out[i] /= runs;
}
