// The user guide and the page that shows how the model was checked.
const month = (m) => { const [y, n] = m.split('-').map(Number); return new Date(y, n - 1, 1).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }).replace(' ', ' ’'); };

export function guideHTML() {
  const settings = [
    ['People scheduled each weekday', 'Everyone on the schedule, including people who end up out. The starting number is an estimate of last season.'],
    ['Share of them out that day', 'Sick, on leave or in training. 12% means 12 of every 100 scheduled people are not on the phones.'],
    ['Calls vs. last season', 'Use this for a forecast change, a mailing, a new rule or a system problem that sends more people to the phone.'],
    ['Time per call', 'Talking, holding and wrap up together. New topics and new staff push it up.'],
    ['Calls finished in the phone menu', 'Callers who get what they need from the menu, such as a status check, and never reach the line.'],
    ['Offer callers a callback', 'When the expected wait passes the limit you set, callers can hang up and be called back.'],
    ['More settings', 'When the callback is offered, how callbacks are ordered, how much of the team is new, meeting time, and hourly cost.'],
  ];
  const results = [
    ['Answered within 5 minutes', 'Of the calls a person answered from the line, the share that waited 5 minutes or less.', 'Service level X, with X set to 300 seconds'],
    ['Average hold before an answer', 'How long callers held before a person picked up. Callbacks are counted separately.', 'Average queue answer time'],
    ['Average wait for a callback', 'Time from asking for the callback to getting it. Nights count when a callback rolls to the next day.', 'Average queue answer time, for callback contacts'],
    ['Hang up without help', 'Callers who left before anyone answered, plus callbacks that did not reach the caller.', 'Contacts abandoned, abandonment rate'],
    ['Time per call', 'Talking, holding and wrap up.', 'Average handle time'],
    ['Share of phone time spent on calls', 'Share of their time on the phones that people are busy with a call.', 'Occupancy'],
  ];
  const row = (c) => `<tr>${c.map((x, i) => (i ? `<td>${x}</td>` : `<th scope="row">${x}</th>`)).join('')}</tr>`;
  return `
<h1 id="guide-title">User guide for supervisors</h1>
<p>Use this planner when someone asks “what if?”. What if five people are out on Monday? What if callbacks were turned off? What if one in ten calls never needed a person? You get an answer in seconds, before anyone changes a schedule or a phone setting.</p>
<div class="row noprint"><button type="button" class="main" id="print-guide">Print this guide</button></div>

<h2>Your first plan, in five minutes</h2>
<ol>
<li>Open <b>Plan</b> and pick a week from the bars at the top. Weeks with a dotted marker hold a deadline.</li>
<li>Read the first sentence. It tells you how many of every 100 callers hung up in that week last season.</li>
<li>Move one setting. The small line on each slider marks last season, so you can always see how far you have gone.</li>
<li>Watch the sentence and the 100 dots change. The page simulates the week 16 times and shows the average.</li>
<li>Press <b>Play the day</b> to see when the line builds up and when the team catches up.</li>
<li>Name the plan and press <b>Save plan</b>. Then try another and open <b>Compare</b>.</li>
<li>Open <b>Recommendation</b> for a one page write up of the plan you have on screen.</li>
</ol>

<h2>What each setting means</h2>
<table><thead><tr><th scope="col">Setting</th><th scope="col">What it covers</th></tr></thead><tbody>${settings.map(row).join('')}</tbody></table>

<h2>What each result means</h2>
<table><thead><tr><th scope="col">Result</th><th scope="col">Meaning</th><th scope="col">Closest name in Amazon Connect</th></tr></thead><tbody>${results.map(row).join('')}</tbody></table>

<h2>Practice</h2>
<p>Three questions to try with your team. Start each one from <b>Last season as it was</b>.</p>
<details><summary>1. In the week of December 7, how many people would it take to answer 80% of calls within 5 minutes?</summary><p>About 172 each weekday, against about 99 last season. Pick the week, scroll to “How many people would it take?” and press Work it out.</p></details>
<details><summary>2. Same week, but one in ten calls is finished in the phone menu. How many people now?</summary><p>About 154. Set “Calls finished in the phone menu” to 10% and press Work it out again. In that week, a better menu does the work of about 18 people.</p></details>
<details><summary>3. In the week of November 16, what happens if callbacks are turned off?</summary><p>Hang ups rise from about 21 to about 25 of every 100 callers, and around 500 fewer people get help. The average hold looks shorter, but only because the people facing the longest waits gave up. Always read hang ups and hold time together.</p></details>

<h2>Good habits</h2>
<ul>
<li>Change one thing at a time, then combine the changes that helped.</li>
<li>Ask what happens if calls run 10% over your forecast. A plan that only works on a perfect week is not finished.</li>
<li>Replace the hourly cost and the number of people with your real figures before you share a result.</li>
</ul>

<h2>What it can’t tell you</h2>
<p>It does not know your real schedules, skills or systems. It treats every call and every person alike, apart from new staff. Use it to compare plans and to find the size of a change. Use your workforce system to build the actual schedule.</p>`;
}

function plot(rows, a, b, max, label) {
  const w = 560, left = 74, right = 14, rh = 29, top = 8, h = top + rows.length * rh + 26, X = (v) => left + ((w - left - right) * v) / max;
  const ticks = max > 50 ? [0, 25, 50, 75, 100] : [0, 5, 10, 15, 20, 25];
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${label}">${ticks.map((t) => `<line x1="${X(t)}" x2="${X(t)}" y1="${top}" y2="${h - 24}" stroke="#2A3472"/><text x="${X(t)}" y="${h - 6}" text-anchor="middle">${t}${t === ticks.at(-1) ? '%' : ''}</text>`).join('')}${rows.map((r, i) => { const y = top + i * rh + rh / 2; return `<text x="0" y="${y + 5}">${month(r.month)}</text><line x1="${X(r[a])}" x2="${X(r[b])}" y1="${y}" y2="${y}" stroke="#5D6BB5" stroke-width="3"/><circle cx="${X(r[a])}" cy="${y}" r="6.5" fill="#1A2150" stroke="#fff" stroke-width="2.6"/><circle cx="${X(r[b])}" cy="${y}" r="6.5" fill="${r.used_for === 'checking' ? '#FFB81C' : '#8FA0D8'}"/>`; }).join('')}</svg>`;
}

export function checkHTML(c) {
  const rows = c.months;
  return `
<h1 id="check-title">On nine months it had never seen, the model came close to the published results</h1>
<p class="lead">A state health insurance marketplace publishes how many calls it gets, how long callers wait, how many are answered within 5 minutes and how many hang up. The model was tuned on three open enrollment months. Then it was checked on the nine other months.</p>
<div class="keys"><span class="ring" style="--c:#fff">Published</span><span style="--c:#FFB81C">Model, checking month</span><span style="--c:#8FA0D8">Model, tuning month</span></div>
<div class="model">
<figure><figcaption>Answered within 5 minutes<small>Off by ${c.miss_within5} points on average in the nine checking months.</small></figcaption>${plot(rows, 'published_within5', 'model_within5', 100, 'Published and modeled share of calls answered within 5 minutes, by month')}</figure>
<figure><figcaption>Callers who hung up<small>Off by ${c.miss_hangups} points on average in the nine checking months.</small></figcaption>${plot(rows, 'published_hangups', 'model_hangups', 25, 'Published and modeled share of callers who hung up, by month')}</figure>
</div>
<details class="numbers" style="margin-top:22px"><summary>The same numbers in a table</summary><div class="scroll"><table class="plans"><thead><tr><th scope="col">Month</th><th scope="col">Within 5 minutes, published</th><th scope="col">Model</th><th scope="col">Hung up, published</th><th scope="col">Model</th><th scope="col">Used for</th></tr></thead><tbody>${rows.map((r) => `<tr><th scope="row">${month(r.month)}</th><td>${r.published_within5}%</td><td>${r.model_within5}%</td><td>${r.published_hangups}%</td><td>${r.model_hangups}%</td><td>${r.used_for}</td></tr>`).join('')}</tbody></table></div></details>
<div class="two">
<div><h2>What comes from published reports</h2><ul>
<li>Calls, average wait and handle time for each week, read off published charts. The weekly totals add up to within 1% of the published season total.</li>
<li>Share answered within 5 minutes and share who hung up, for each month.</li>
<li>Opening hours, extended hours, holidays and deadlines.</li>
<li>About 98% of callbacks reach the caller, and about half of callers ask for one in open enrollment.</li>
</ul></div>
<div><h2>What is estimated or assumed</h2><ul>
<li>Team size is not published. For each week it was set so that the simulated wait matches the published wait. That is why the wait itself is not used as a check.</li>
<li>How long callers hold (2 hours on average before giving up), how many leave at once when told the wait is long (4 in 10) and how many accept a callback (6 in 10) were set in tuning.</li>
<li>Lunches, breaks, 20 minutes of meetings a day and 12% of people out are common planning assumptions.</li>
<li>Pay and benefits of $35 an hour is an assumption.</li>
</ul></div>
<div><h2>How it works</h2><ul>
<li>Every call is followed one by one: phone menu, line, callback offer, callback, answer or hang up.</li>
<li>Every person has a shift, a lunch, breaks and a different length for each call.</li>
<li>Two plans are always run on the same simulated callers, so a difference comes from the plan and not from luck.</li>
<li>The Python version was checked against a second version written in C, and the two agree.</li>
</ul></div>
<div><h2>Where it is weakest</h2><ul>
<li>On calls answered within 5 minutes, its worst month is March, where it is 10 points too high. In November it is 8 points too low.</li>
<li>In quiet months it is a little pessimistic. It shows 90% to 96% answered within 5 minutes when the real figure was 95% to 100%.</li>
<li>It treats all calls alike. A real center has several lines and skills.</li>
</ul></div>
</div>`;
}
