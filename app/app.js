import { Pool } from './pool.js';
import { DayMap, clockText } from './map.js';
import { guideHTML, checkHTML } from './pages.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n0 = (x) => Math.round(x).toLocaleString('en-US');
const pct = (x) => `${Math.round(100 * x)}%`;
const signed = (x) => (x > 0 ? `${x} more` : `${-x} fewer`);
const money = (x) => `$${(Math.abs(x) >= 1e4 ? Math.round(x / 1e3) * 1e3 : Math.round(x / 100) * 100).toLocaleString('en-US')}`;
const wait = (m) => { if (!isFinite(m)) return 'none'; if (m < 1) return 'under 1 min'; if (m < 90) return `${Math.round(m)} min`; const t = Math.round(m); return `${Math.floor(t / 60)} hr ${t % 60} min`; };
// Seeds come in pairs, so the first result already averages a busy week and a quiet one.
const RUNS = [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16]], TOTAL_RUNS = 16;

const LEVERS = [
  { k: 'agents', name: 'People scheduled each weekday', min: 20, max: 260, step: 1, show: (v) => v, say: (v, b) => (v === b ? 'Estimated for last season.' : `${signed(v - b)} than last season.`) },
  { k: 'out', name: 'Share of them out that day', min: 0, max: 0.35, step: 0.01, show: pct, say: () => 'Sick, on leave or in training.' },
  { k: 'volume', name: 'Calls vs. last season', min: 0.6, max: 1.6, step: 0.05, show: (v) => (Math.abs(v - 1) < 0.001 ? 'same' : `${v > 1 ? '+' : '−'}${Math.round(Math.abs(v - 1) * 100)}%`), say: (v) => `${n0(week().calls * v)} calls this week.` },
  { k: 'aht', name: 'Time per call', min: 8, max: 26, step: 0.1, show: (v) => `${v.toFixed(1)} min`, say: () => 'Talking, holding and wrap up.' },
  { k: 'menu', name: 'Calls finished in the phone menu', min: 0, max: 0.3, step: 0.01, show: pct, say: () => 'Callers who get what they need without a person.' },
];
const MORE = [
  { k: 'cb_after', name: 'Offer a callback once the wait passes', min: 2, max: 45, step: 1, show: (v) => `${v} min`, say: () => '' },
  { k: 'cb_rule', name: 'Callbacks are returned', options: [['place', 'In the caller’s place in line'], ['last', 'Only when nobody is holding']] },
  { k: 'new_share', name: 'Share of the team that is new', min: 0, max: 0.6, step: 0.05, show: pct, say: () => '' },
  { k: 'new_extra', name: 'Extra time a new person needs per call', min: 0, max: 0.8, step: 0.05, show: (v) => `+${pct(v)}`, say: () => '' },
  { k: 'meetings', name: 'Meetings and coaching, per person per day', min: 0, max: 60, step: 5, show: (v) => `${v} min`, say: () => '' },
  { k: 'rate', name: 'Hourly cost per person, with benefits', min: 20, max: 75, step: 1, show: (v) => `$${v}`, say: () => 'An assumption. Use your own.' },
];
const PRESETS = [
  ['Last season as it was', {}],
  ['20 more people', { more: 20 }],
  ['65 more people, many new', { more: 65, new_share: 0.4 }],
  ['Callbacks turned off', { callback: false }],
  ['1 in 10 calls finished in the menu', { menu: 0.1 }],
  ['A quarter more calls', { volume: 1.25 }],
  ['40 more, menu 10%, no meetings', { more: 40, menu: 0.1, meetings: 0 }],
];
const OUTCOMES = [
  ['soon', 'Reach a person within 5 minutes', (t) => t.live5], ['later', 'Reach a person after a longer hold', (t) => t.live - t.live5],
  ['back', 'Get a callback', (t) => t.callbacks], ['menu', 'Finish in the phone menu', (t) => t.menu],
  ['owed', 'Still owed a call when the week ends', (t) => Math.max(0, t.calls - t.menu - t.live - t.callbacks - t.gone - t.missed)], ['hung', 'Hang up without help', (t) => t.gone + t.missed],
];

let season, start, check, pool, map, token = 0, timer = 0, acc = null, result = null, day = 0, seasonNow = [], found = null, running = false;
const state = { week: 0, plan: null, saved: [], target: 0.8, custom: false };
const week = () => season.weeks[state.week];
const baseFor = (i) => ({ agents: season.weeks[i].agents, out: 0.12, volume: 1, aht: season.weeks[i].aht, menu: 0, callback: true, cb_after: 12, cb_rule: 'place', new_share: 0, new_extra: 0.3, meetings: 20, rate: 35 });
const same = (a, b) => Object.keys(b).every((k) => (k === 'rate' ? true : a[k] === b[k]));
const isBase = () => same(state.plan, baseFor(state.week));
const planFor = (i) => { const b = baseFor(i), h = baseFor(state.week), p = { ...state.plan }; p.agents = Math.max(10, b.agents + p.agents - h.agents); if (p.aht === h.aht) p.aht = b.aht; return p; };
const totals = (r) => { const t = {}; for (const d of r.days) for (const k in d) t[k] = (t[k] || 0) + d[k] / r.runs; t.cost = r.cost / r.runs; return t; };
const last = () => { const t = totals(start.weeks[state.week]); t.cost = t.cost * state.plan.rate / 35; return t; };

/* ---------- running plans ---------- */
function merge(a, r) {
  if (!a) return r;
  a.runs += r.runs; a.cost += r.cost; a.each.push(...r.each);
  a.days.forEach((d, i) => { for (const k in d) d[k] += r.days[i][k]; });
  for (const key of ['hold', 'back', 'on']) a[key].forEach((row, i) => row.forEach((_, j) => { row[j] += r[key][i][j]; }));
  return a;
}
function changed() {
  found = null; token += 1; clearTimeout(timer); showLevers(); remember();
  if (isBase()) { result = start.weeks[state.week]; seasonNow = []; running = false; show(); if (pool?.live) requestDay(token); else if (state.week === start.pick && day === 0) map.set(start.watch); return; }
  if (!pool?.live) { status(); return; }
  running = true; status();
  timer = setTimeout(() => runPlan(token), 60);
}
async function runPlan(mine) {
  pool.drop('plan'); pool.drop('season'); pool.drop('watch'); acc = null; const plan = { ...state.plan }, w = state.week;
  await Promise.all(RUNS.map(async (seeds) => {
    const r = JSON.parse(await pool.run('planner.run', [w, plan, seeds], { tag: 'plan' }));
    if (mine !== token) return;
    acc = merge(acc, r); result = acc; show(acc.runs < TOTAL_RUNS);
  }));
  if (mine !== token) return;
  running = false; status(); requestDay(mine); runSeason(mine);
}
async function requestDay(mine) {
  pool.drop('watch');
  const d = JSON.parse(await pool.run('planner.watch', [state.week, state.plan, 1, day], { tag: 'watch' }));
  if (mine === token) map.set(d); dayNote(d);
}
function runSeason(mine) {
  seasonNow = [];
  season.weeks.forEach(async (_, i) => {
    if (i === state.week) { seasonNow[i] = totals(result); showWeeks(); return; }
    const r = JSON.parse(await pool.run('planner.run', [i, planFor(i), [1, 2, 3, 4]], { tag: 'season', low: true }));
    if (mine === token) { seasonNow[i] = totals(r); showWeeks(); }
  });
}
const service = async (agents, seeds) => { const r = JSON.parse(await pool.run('planner.service', [state.week, { ...state.plan, agents }, seeds], { tag: 'find' })); return r.live5 / r.live; };
async function peopleNeeded(target, mine) {
  let lo = 5, hi = 420; const seeds = [1, 2, 3, 4];
  if (await service(hi, [1]) < target) return null;
  while (hi - lo > 1 && mine === token) {
    const k = Math.min(3, hi - lo - 1), tries = Array.from({ length: k }, (_, i) => Math.round(lo + ((i + 1) * (hi - lo)) / (k + 1)));
    const got = await Promise.all(tries.map((a) => service(a, seeds)));
    for (let i = 0; i < k; i++) { if (got[i] >= target) { hi = tries[i]; break; } lo = tries[i]; }
  }
  return hi;
}

/* ---------- drawing the results ---------- */
function headline() {
  const now = totals(result), was = last(), a = Math.round((100 * (now.gone + now.missed)) / now.calls), b = Math.round((100 * (was.gone + was.missed)) / was.calls), w = `the week of ${week().long.replace(' ', ' ')}`;
  if (isBase()) return `In ${w}, about ${b} of every 100 callers hung up before getting help.`;
  if (a === b) return `With this plan, hang ups in ${w} stay near ${b} of every 100 callers.`;
  return `With this plan, hang ups in ${w} ${a < b ? 'fall' : 'rise'} from ${b} to ${a} of every 100 callers.`;
}
function split(t) {
  const raw = OUTCOMES.map(([, , f]) => (100 * f(t)) / t.calls), low = raw.map(Math.floor); let left = 100 - low.reduce((x, y) => x + y, 0);
  raw.map((v, i) => [v - low[i], i]).sort((x, y) => y[0] - x[0]).forEach(([, i]) => { if (left > 0) { low[i] += 1; left -= 1; } });
  return low;
}
function showDots(el, counts, who) {
  el.innerHTML = counts.map((n, i) => `<i class="${OUTCOMES[i][0] === 'owed' ? 'o' : ''}" style="--c:var(--${OUTCOMES[i][0] === 'owed' ? 'back' : OUTCOMES[i][0]})"></i>`.repeat(n)).join('');
  el.setAttribute('aria-label', `${who}: ${counts.map((n, i) => `${n} ${OUTCOMES[i][1].toLowerCase()}`).join(', ')}`);
}
function show(partial) {
  const now = totals(result), was = last(), a = split(now), b = split(was), base = isBase();
  $('#headline').textContent = headline();
  const open = week().days.length;
  $('#subhead').textContent = base ? `About ${n0(week().calls)} calls over ${open} open days, with about ${week().agents} people scheduled each weekday. That was last season. Change the plan to see what would have helped.`
    : `About ${n0(week().calls * state.plan.volume)} calls over ${open} open days, with ${state.plan.agents} people scheduled each weekday.`;
  $('#dots-now-label').textContent = base ? 'As it was' : 'This plan';
  showDots($('#dots-now'), a, 'This plan'); showDots($('#dots-last'), b, 'Last season');
  $('.dots-row.last').hidden = base; $('.outcome').classList.toggle('base', base); $('#plan-name').placeholder = suggestName();
  $('#legend tbody').innerHTML = OUTCOMES.map(([c, name], i) => (a[i] || b[i] ? `<tr class="${c === 'owed' ? 'o' : ''}" style="--c:var(--${c === 'owed' ? 'back' : c})"><th scope="row">${name}</th><td>${a[i]}</td><td>${b[i]}</td></tr>` : '')).join('');
  const rows = [
    ['Answered within 5 minutes', (t) => pct(t.live5 / Math.max(t.live, 1))],
    ['Average hold before an answer', (t) => wait(t.wait_live / Math.max(t.live, 1))],
    ['Average wait for a callback', (t) => (t.callbacks < 1 ? 'none' : wait(t.wait_back / t.callbacks))],
    ['Callers helped', (t) => n0(Math.round((t.live + t.callbacks + t.menu) / 10) * 10)],
    ['Share of phone time spent on calls', (t) => pct(Math.min(1, t.talk / (t.onphones + t.overtime)))],
    ['Cost of the week, pay and benefits', (t) => money(t.cost)],
  ];
  $('#figures tbody').innerHTML = rows.map(([name, f]) => `<tr><th scope="row">${name}</th><td>${f(now)}</td><td>${f(was)}</td></tr>`).join('');
  const last5 = $('#by-day'); last5.innerHTML = `<thead><tr><th scope="col">Day</th><th scope="col">Calls</th><th scope="col">Answered within 5 min</th><th scope="col">Average hold</th><th scope="col">Callbacks made</th><th scope="col">Hung up</th><th scope="col">Left for the next day</th></tr></thead><tbody>${week().days.map((d, i) => { const x = result.days[i], r = result.runs; return `<tr><th scope="row">${dayName(d, true)}</th><td>${n0(x.calls / r)}</td><td>${pct(x.live5 / Math.max(x.live, 1))}</td><td>${wait(x.wait_live / Math.max(x.live, 1))}</td><td>${n0(x.callbacks / r)}</td><td>${n0((x.gone + x.missed) / r)}</td><td>${n0(x.left / r)}</td></tr>`; }).join('')}</tbody>`;
  const hu = (t) => Math.round((100 * (t.gone + t.missed)) / t.calls); $('#mini').innerHTML = base ? `<span>Hung up last season</span><b>${hu(was)} of 100</b>` : `<span>Hang ups, ${hu(was)} last season</span><b>${hu(now)} of 100</b>`;
  if (!partial) showWeeks(); status();
  $('#found').textContent = found || ''; if (!found) $('#use-found').hidden = true;
}
const dayName = (d, long) => { const [y, m, n] = d.date.split('-').map(Number), x = new Date(y, m - 1, n); return long ? x.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }) : `${x.toLocaleDateString('en-US', { weekday: 'short' })} ${n}`; };
function showWeeks() {
  const most = Math.max(...season.weeks.map((w) => w.calls)), base = isBase();
  const html = season.weeks.map((w, i) => {
    const t = totals(start.weeks[i]), was = Math.round((100 * (t.gone + t.missed)) / t.calls), s = seasonNow[i], now = s && !base ? Math.round((100 * (s.gone + s.missed)) / s.calls) : null;
    const height = (100 * w.calls * (base ? 1 : state.plan.volume)) / Math.max(most, most * (base ? 1 : state.plan.volume));
    return `<button type="button" class="week" role="radio" aria-checked="${i === state.week}" tabindex="${i === state.week ? 0 : -1}" data-i="${i}" title="${esc(w.flag || '')}" aria-label="Week of ${w.long}, ${n0(w.calls)} calls, ${now === null ? `${was} of 100 hung up` : `${now} of 100 hang up with this plan, ${was} last season`}${w.flag ? `. ${esc(w.flag)}` : ''}">${w.flag ? '<span class="flag"></span>' : ''}<span class="bar"><i style="height:${height.toFixed(1)}%"></i></span><b>${w.label}</b><span class="hung"><em>${now === null ? was : `${was} to ${now}`}</em></span></button>`;
  }).join('');
  const box = $('#weeks'), had = box.contains(document.activeElement); box.innerHTML = html; const on = box.querySelector('[aria-checked=true]'); if (had) on.focus();
  if (box.scrollWidth > box.clientWidth && box.dataset.at !== String(state.week)) { box.dataset.at = state.week; box.scrollLeft = on.offsetLeft - box.clientWidth / 2 + on.offsetWidth / 2; }
}
function showChips() {
  $('#day-chips').innerHTML = week().days.map((d, i) => `<button type="button" data-i="${i}" aria-pressed="${i === day}">${dayName(d)}</button>`).join('');
}
function dayNote(d) {
  $('#day-note').textContent = `One simulated ${new Date(2026, 0, 4 + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(d.name)).toLocaleDateString('en-US', { weekday: 'long' })}. Each dot is ${d.each === 1 ? '1 call' : `${d.each} calls`} and each square is one person. Drag along the chart to any time.`;
  $('#map').setAttribute('aria-label', `The day at its busiest, ${clockText(map.peak)}: ${n0(map.at(d.hold, map.peak))} callers on hold, ${n0(map.at(d.owed, map.peak))} owed a callback, ${n0(d.gone[d.gone.length - 1])} hang ups by the end of the day.`);
}
function status() {
  const el = $('#status'); el.classList.remove('bad');
  if (pool?.broken) { el.classList.add('bad'); el.textContent = 'Python could not start in this browser, so plans can’t be run. Last season is still here to look through. A current version of Chrome, Edge, Firefox or Safari should work.'; return; }
  if (!pool?.live) { el.textContent = isBase() ? 'Starting Python. This takes a few seconds the first time.' : 'Starting Python. Your plan will run as soon as it is ready.'; return; }
  if (isBase()) { el.textContent = `Average of ${TOTAL_RUNS} simulated weeks.`; return; }
  el.textContent = running ? `Simulating: ${result && acc ? acc.runs : 0} of ${TOTAL_RUNS} weeks done` : `Average of ${TOTAL_RUNS} simulated weeks.`;
}

/* ---------- settings ---------- */
function leverRow(l) {
  if (l.options) return `<label class="pick">${l.name}<select id="lever-${l.k}" data-k="${l.k}">${l.options.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>`;
  return `<div class="lever" id="row-${l.k}"><div class="lab"><label for="lever-${l.k}">${l.name}</label><output for="lever-${l.k}"></output></div><div class="track"><input type="range" id="lever-${l.k}" data-k="${l.k}" min="${l.min}" max="${l.max}" step="${l.step}"></div><small></small></div>`;
}
function showLevers() {
  const p = state.plan, b = baseFor(state.week);
  for (const l of [...LEVERS, ...MORE]) {
    const input = $(`#lever-${l.k}`); if (l.options) { input.value = p[l.k]; continue; }
    const row = $(`#row-${l.k}`), at = (v) => (v - l.min) / (l.max - l.min);
    input.value = p[l.k]; row.querySelector('output').textContent = l.show(p[l.k]); input.setAttribute('aria-valuetext', l.show(p[l.k])); row.querySelector('small').textContent = l.say(p[l.k], b[l.k]);
    row.style.setProperty('--v', at(p[l.k])); row.style.setProperty('--b', at(b[l.k])); row.classList.toggle('changed', Math.abs(p[l.k] - b[l.k]) > 1e-9);
  }
  $('#lever-callback').checked = p.callback; for (const k of ['cb_after', 'cb_rule']) { $(`#lever-${k}`).disabled = !p.callback; }
  const own = $('#preset option[value=own]'); if (state.custom && !own) $('#preset').insertAdjacentHTML('beforeend', '<option value="own">Your own settings</option>'); if (!state.custom && own) own.remove(); if (state.custom) $('#preset').value = 'own';
}
function pickWeek(i) { const extra = state.plan ? state.plan.agents - baseFor(state.week).agents : 0, keepAht = state.plan && state.plan.aht !== week().aht; state.week = i; const b = baseFor(i); state.plan = { ...b, ...state.plan, agents: Math.max(20, b.agents + extra), aht: keepAht ? state.plan.aht : b.aht }; day = 0; map.keep = false; showChips(); changed(); }
function preset(i) { const { more = 0, ...rest } = PRESETS[i][1], b = baseFor(state.week); state.plan = { ...b, ...rest, agents: b.agents + more, rate: state.plan.rate }; state.custom = false; changed(); }

/* ---------- saved plans ---------- */
const KEY = 'open-enrollment-planner';
function remember() { try { localStorage.setItem(KEY, JSON.stringify({ saved: state.saved })); } catch { /* storage is optional */ } }
function recall() { try { const s = JSON.parse(localStorage.getItem(KEY)); if (Array.isArray(s?.saved)) state.saved = s.saved.filter((x) => x.week < season.weeks.length && x.now && x.plan).slice(0, 4); } catch { /* start fresh */ } }
function suggestName() { const p = state.plan, b = baseFor(state.week), parts = []; if (p.agents !== b.agents) parts.push(`${p.agents > b.agents ? '+' : '−'}${Math.abs(p.agents - b.agents)} people`); if (p.menu) parts.push(`${pct(p.menu)} in menu`); if (!p.callback) parts.push('no callbacks'); if (p.volume !== 1) parts.push(`calls ${LEVERS[2].show(p.volume)}`); if (p.new_share) parts.push(`${pct(p.new_share)} new`); if (p.meetings !== b.meetings) parts.push(p.meetings ? `${p.meetings} min meetings` : 'no meetings'); if (p.out !== b.out) parts.push(`${pct(p.out)} out`); if (p.aht !== b.aht) parts.push(`${p.aht.toFixed(1)} min calls`); return parts.slice(0, 3).join(', ') || 'Last season'; }
function count() { const el = $('#saved-count'); el.hidden = !state.saved.length; el.textContent = state.saved.length; el.title = 'Saved plans'; }
function showCompare() {
  const list = state.saved.filter((s) => s.week === state.week), other = state.saved.length - list.length;
  $('#compare-lead').textContent = `Week of ${week().long}. The best result in each row is in gold.${other ? ` ${other} saved plan${other > 1 ? 's are' : ' is'} for another week.` : ''}`;
  if (!state.saved.length) { $('#compare-table').innerHTML = '<div class="empty"><p>No plans saved yet. Load three ready made plans to see how a comparison looks, or make your own and press Save plan.</p><div class="row"><button type="button" class="main" id="examples">Load three plans</button><a class="second" href="#plan" style="text-decoration:none">Make a plan</a></div></div>'; return; }
  const cols = [{ name: 'Last season', plan: baseFor(state.week), now: last(), base: true }, ...list], cost = (c) => c.now.cost, helped = (t) => t.live + t.callbacks + t.menu;
  const rows = [
    ['People scheduled each weekday', (c) => c.plan.agents, (v) => v, 0],
    ['Answered within 5 minutes', (c) => c.now.live5 / Math.max(c.now.live, 1), pct, 1],
    ['Average hold', (c) => c.now.wait_live / Math.max(c.now.live, 1), wait, -1],
    ['Average wait for a callback', (c) => (c.now.callbacks < 1 ? NaN : c.now.wait_back / c.now.callbacks), wait, -1],
    ['Hung up, of every 100 callers', (c) => (100 * (c.now.gone + c.now.missed)) / c.now.calls, (v) => Math.round(v), -1],
    ['Callers helped', (c) => helped(c.now), (v) => n0(Math.round(v / 10) * 10), 1],
    ['Cost of the week', cost, money, -1],
    ['Extra cost for each extra caller helped', (c) => (c.base || helped(c.now) - helped(cols[0].now) < 30 ? NaN : (cost(c) - cost(cols[0])) / (helped(c.now) - helped(cols[0].now))), (v) => (isFinite(v) ? (v <= 0 ? 'saves money' : `$${Math.round(v)}`) : 'n/a'), -1],
  ];
  $('#compare-table').innerHTML = `<table class="plans fixed" style="max-width:${290 + 235 * cols.length}px;min-width:${190 + 140 * cols.length}px"><thead><tr><th scope="col"><span class="sr">Measure</span></th>${cols.map((c) => `<th scope="col">${esc(c.name)}${c.base ? '<small>As it was</small>' : `<small><button type="button" class="quiet" data-load="${state.saved.indexOf(c)}">Open</button> &nbsp; <button type="button" class="quiet" data-drop="${state.saved.indexOf(c)}">Remove</button></small>`}</th>`).join('')}</tr></thead><tbody><tr><th scope="row">What happens to 100 callers</th>${cols.map((c) => `<td><span class="stack">${split(c.now).map((n, i) => (n ? `<i style="flex:${n};--c:var(--${OUTCOMES[i][0]})" title="${OUTCOMES[i][1]}: ${n}"></i>` : '')).join('')}</span></td>`).join('')}</tr>${rows.map(([name, f, show_, way]) => { const v = cols.map(f), ok = v.filter(isFinite), top = way && ok.length > 1 ? (way > 0 ? Math.max(...ok) : Math.min(...ok)) : null, tie = v.filter((x) => show_(x) === (top === null ? null : show_(top))).length === v.length; return `<tr><th scope="row">${name}</th>${v.map((x) => `<td class="${top !== null && !tie && isFinite(x) && show_(x) === show_(top) ? 'best' : ''}">${show_(x)}</td>`).join('')}</tr>`; }).join('')}</tbody></table><div class="keys">${OUTCOMES.map(([c, name]) => `<span style="--c:var(--${c})">${name}</span>`).join('')}</div>`;
}
async function examples() {
  const btn = $('#examples'); btn.disabled = true; btn.textContent = pool?.live ? 'Running three plans' : 'Waiting for Python'; const w = state.week, b = baseFor(w);
  const three = [['40 more people', { agents: b.agents + 40 }], ['10% finish in the menu', { menu: 0.1 }], ['Both, and no meetings', { agents: b.agents + 40, menu: 0.1, meetings: 0 }]];
  try {
    const got = await Promise.all(three.map(async ([name, x]) => { const plan = { ...b, ...x }, parts = await Promise.all([[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16]].map(async (s) => JSON.parse(await pool.run('planner.run', [w, plan, s])))); return { name, week: w, plan, now: totals(parts.reduce(merge, null)) }; }));
    state.saved = got; remember(); count(); showCompare();
  } catch { btn.disabled = false; btn.textContent = 'Try again'; }
}

/* ---------- recommendation ---------- */
let briefKey = '';
async function briefData(withStress) {
  const w = week(), now = totals(result), p = state.plan;
  const data = { week: { long: w.long }, plan: p, base: { ...baseFor(state.week), rate: p.rate }, now, last: last(), cost_now: now.cost, cost_last: last().cost, target: state.target, others: state.saved.filter((s) => s.week === state.week && !same(s.plan, p) && !same(s.plan, baseFor(state.week))).slice(0, 2).map((s) => ({ name: s.name, plan: s.plan, now: s.now, cost: s.now.cost })), stress: [], needed: null };
  if (withStress && pool?.live && !isBase()) {
    const more = async (x) => { const parts = await Promise.all([[1, 2, 3, 4], [5, 6, 7, 8]].map(async (s) => JSON.parse(await pool.run('planner.run', [state.week, { ...p, ...x }, s])))); return totals(parts.reduce(merge, null)); };
    const [a, b, need] = await Promise.all([more({ volume: p.volume * 1.1 }), more({ out: Math.min(0.9, p.out + 0.05) }), peopleNeeded(state.target, token)]);
    data.stress = [{ name: 'Calls come in 10% higher', now: a }, { name: '5 more people in every 100 are out', now: b }]; data.needed = need;
  }
  return data;
}
function sheetHTML(c) {
  const [head, ...rows] = c.table;
  return `<h1>${esc(c.title)}</h1><p class="ask-line">${esc(c.ask)}</p><h2>Why</h2>${c.why.map((t) => `<p>${esc(t)}</p>`).join('')}<h2>What changes</h2><table class="nums"><thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr><th scope="row">${esc(r[0])}</th>${r.slice(1).map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>${c.risks.length ? `<h2>If things turn out differently</h2><ul>${c.risks.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}<h2>Next steps</h2><table><thead><tr><th scope="col">Step</th><th scope="col" class="blank">Owner</th><th scope="col" class="blank">Due</th></tr></thead><tbody>${c.steps.map((s) => `<tr><td>${esc(s)}</td><td></td><td></td></tr>`).join('')}</tbody></table><p class="basis">${esc(c.basis)}</p>`;
}
let briefNow = null;
async function showBrief() {
  const key = JSON.stringify([state.week, state.plan, state.target, state.saved.length]); if (key === briefKey) return;
  const sheet = $('#sheet'), note = $('#rec-note');
  if (!pool?.live) { sheet.innerHTML = '<h1>Recommendation</h1><p>Python is still starting. This page fills in as soon as it is ready.</p>'; return; }
  if (isBase()) { briefKey = key; briefNow = null; sheet.innerHTML = '<h1>No plan to recommend yet</h1><p>This page turns a plan into a one page recommendation. Go to Plan, change a setting or pick one from the list, then come back.</p>'; for (const id of ['print', 'word', 'copy']) $(`#${id}`).disabled = true; note.textContent = ''; return; }
  for (const id of ['print', 'word', 'copy']) $(`#${id}`).disabled = true; note.textContent = 'Testing the plan against more calls and more people out.'; briefKey = key;
  try {
    briefNow = await briefData(true); if (key !== briefKey) return;
    sheet.innerHTML = sheetHTML(JSON.parse(await pool.run('brief.brief', [JSON.stringify(briefNow)]))); note.textContent = ''; for (const id of ['print', 'word', 'copy']) $(`#${id}`).disabled = false;
  } catch (e) { briefKey = ''; note.textContent = 'The recommendation could not be written. Open Plan, change a setting, and try again.'; }
}

/* ---------- pages ---------- */
const VIEWS = ['plan', 'compare', 'recommendation', 'guide', 'check'];
function route() {
  const id = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'plan';
  for (const v of VIEWS) $(`#view-${v}`).hidden = v !== id;
  document.querySelectorAll('nav [data-view]').forEach((a) => (a.dataset.view === id ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  if (id === 'compare') showCompare(); if (id === 'recommendation') showBrief(); if (id !== 'plan') { map?.pause(); playLabel(false); }
  document.title = id === 'plan' ? 'Open Enrollment Planner' : `${{ compare: 'Compare plans', recommendation: 'Recommendation', guide: 'User guide', check: 'How it was checked' }[id]} · Open Enrollment Planner`; scrollTo(0, 0);
}
function playLabel(on) { $('#play-text').textContent = on ? 'Pause' : 'Play the day'; $('#play-icon').setAttribute('d', on ? 'M2 1.5h4.2v13H2zM9.8 1.5H14v13H9.8z' : 'M3 1.5v13l11-6.5z'); }

function wire() {
  $('#main-levers').innerHTML = LEVERS.map(leverRow).join(''); $('#more-levers').innerHTML = MORE.map(leverRow).join('');
  $('#preset').innerHTML = PRESETS.map(([name], i) => `<option value="${i}">${name}</option>`).join('');
  $('#target').innerHTML = [60, 70, 75, 80, 85, 90, 95].map((v) => `<option value="${v / 100}"${v === 80 ? ' selected' : ''}>${v}%</option>`).join('');
  $('#levers').addEventListener('input', (e) => { const k = e.target.dataset.k; if (k) { state.plan[k] = e.target.type === 'range' ? Number(e.target.value) : e.target.value; state.custom = true; changed(); } if (e.target.id === 'lever-callback') { state.plan.callback = e.target.checked; state.custom = true; changed(); } });
  $('#levers').addEventListener('submit', (e) => e.preventDefault());
  $('#preset').addEventListener('change', (e) => { if (e.target.value !== 'own') preset(Number(e.target.value)); });
  $('#reset').addEventListener('click', () => { $('#preset').value = '0'; preset(0); });
  $('#weeks').addEventListener('click', (e) => { const b = e.target.closest('.week'); if (b) pickWeek(Number(b.dataset.i)); });
  $('#weeks').addEventListener('keydown', (e) => { const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (step) { e.preventDefault(); pickWeek((state.week + step + season.weeks.length) % season.weeks.length); $('#weeks [aria-checked=true]').focus(); } });
  $('#day-chips').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; day = Number(b.dataset.i); map.pause(); map.keep = false; playLabel(false); showChips(); if (pool?.live) requestDay(token); });
  $('#play').addEventListener('click', () => { if (map.playing) { map.pause(); playLabel(false); } else { map.play(); playLabel(map.playing); } });
  $('#clock').addEventListener('input', (e) => { map.pause(); playLabel(false); map.seek(map.d.open + ((map.d.end - map.d.open) * e.target.value) / 100); });
  $('#target').addEventListener('change', (e) => { state.target = Number(e.target.value); $('#found').textContent = ''; $('#use-found').hidden = true; });
  $('#find').addEventListener('click', async () => {
    const b = $('#find'), mine = token; if (!pool?.live) { $('#found').textContent = 'Python is still starting. Try again in a few seconds.'; return; } b.disabled = true; b.textContent = 'Working';
    const need = await peopleNeeded(state.target, mine); b.disabled = false; b.textContent = 'Work it out'; if (mine !== token) return;
    const base = baseFor(state.week), at = state.plan.agents, open = week().days.filter((d) => !d.weekend).length, sat = week().days.filter((d) => d.weekend).reduce((s, d) => s + (0.5 * 1.5 * (d.close - d.open)) / 60, 0);
    if (need === null) { $('#found').textContent = `Even 420 people would not reach ${pct(state.target)} with these settings.`; return; }
    const extra = (need - at) * (open * 8 + sat) * state.plan.rate;
    found = `About ${need} people each weekday. ${need === at ? 'That is what you have.' : `That is ${signed(need - at)} than this plan, roughly ${money(Math.abs(extra))} ${extra > 0 ? 'more' : 'less'} for the week.`}`; $('#found').textContent = found;
    const u = $('#use-found'); u.hidden = need === at || need > 260; u.textContent = `Set the plan to ${need}`; u.onclick = () => { state.plan.agents = need; state.custom = true; const keep = found; changed(); found = keep; $('#found').textContent = keep; u.hidden = true; };
    if (base.agents !== at) $('#found').textContent += ` Last season had about ${base.agents}.`;
  });
  $('#save').addEventListener('click', () => {
    const note = $('#saved-note'); if (running || !result) { note.textContent = 'Wait for the simulation to finish, then save.'; return; }
    if (state.saved.length >= 4) { note.textContent = 'You have four plans saved. Remove one under Compare first.'; return; }
    const name = $('#plan-name').value.trim() || suggestName(); state.saved.push({ name, week: state.week, plan: { ...state.plan }, now: totals(result) }); $('#plan-name').value = ''; remember(); count(); note.innerHTML = `Saved as “${esc(name)}”. <a href="#compare">Compare plans</a>`;
  });
  $('#compare-table').addEventListener('click', (e) => { const x = e.target.closest('button'); if (!x) return; if (x.id === 'examples') examples(); if (x.dataset.drop) { state.saved.splice(Number(x.dataset.drop), 1); remember(); count(); showCompare(); } if (x.dataset.load) { const s = state.saved[Number(x.dataset.load)]; state.plan = { ...s.plan }; state.custom = true; changed(); location.hash = 'plan'; } });
  $('#print').addEventListener('click', () => { try { print(); } catch { $('#rec-note').textContent = 'Printing is blocked here. Use Copy text.'; } });
  $('#word').addEventListener('click', async () => { const note = $('#rec-note'); try { const b64 = await pool.run('brief.word', [JSON.stringify(briefNow)]), bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })); a.download = `Staffing recommendation ${week().long}.docx`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); note.textContent = 'Word file saved to your downloads. Edits made on this page are not in it.'; } catch { note.textContent = 'The Word file could not be made. Use Print or Copy text.'; } });
  $('#copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('#sheet').innerText); $('#rec-note').textContent = 'Copied.'; } catch { $('#rec-note').textContent = 'Copying is blocked here. Select the text and copy it.'; } });
  addEventListener('hashchange', route);
}

async function main() {
  const get = async (f) => (await fetch(`data/${f}.json`)).json();
  [season, start, check] = await Promise.all(['season', 'start', 'check'].map(get));
  state.week = start.pick; state.plan = baseFor(start.pick); result = start.weeks[start.pick]; recall();
  map = new DayMap($('#map'), (t, ended) => { $('#clock').value = (100 * (t - map.d.open)) / (map.d.end - map.d.open); $('#clock').setAttribute('aria-valuetext', clockText(t)); if (ended) playLabel(false); });
  wire(); showLevers(); showChips(); count(); show(); $('#guide').innerHTML = guideHTML(check); $('#check').innerHTML = checkHTML(check); route();
  $('#guide').addEventListener('click', (e) => { if (e.target.id === 'print-guide') { try { print(); } catch { /* printing is blocked in some frames */ } } });
  addEventListener('beforeprint', () => document.querySelectorAll('#guide details').forEach((d) => { d.open = true; }));
  await document.fonts.ready; map.set(start.watch); dayNote(start.watch);
  pool = new Pool(Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1)), () => { status(); if (!isBase()) changed(); if (!$('#view-recommendation').hidden) showBrief(); }, () => { pool.broken = true; status(); });
}
main();
