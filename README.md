# Open Enrollment Planner

A what if planner for a contact center's busiest weeks. Change the staffing, the number of calls or the phone menu, and see how long callers wait, how many hang up and what it costs.

**Open the app: https://tylermaire.github.io/open-enrollment-planner/**

![The planner, showing a plan for the week of December 7](docs/plan.png)

## What you can do with it

* **Plan a week.** Move the sliders for people, absences, calls, time per call, callbacks and phone menu self service. Results come back in about a second.
* **Watch a day.** Follow callers from the phone menu to hold, callback, answer or hang up, minute by minute.
* **Find a team size.** Ask how many people it would take to answer 80% of calls within 5 minutes.
* **Compare plans.** Save up to four and see them side by side.
* **Hand over a recommendation.** The app writes one page you can edit, print or open in Word.

There is a short user guide with practice questions inside the app.

## How it works

The simulation is plain Python with no added packages. It follows every call one at a time, and every person has a shift, a lunch, breaks and a different length for each call. Each result is the average of 16 simulated weeks. Two plans always face the same simulated callers, so a difference comes from the plan and not from luck.

The same Python files run inside the visitor's browser through [Pyodide](https://pyodide.org). There is no server, and nothing you enter leaves your computer.

## How close is it?

I tuned the model on three open enrollment months, then checked it on nine other months it had not seen.

| Measure | Average miss on the nine months |
|---|---|
| Calls answered within 5 minutes | 4.9 points |
| Callers who hung up | 1.2 points |

It is weakest in March, where it says 74% of calls were answered within 5 minutes and the published figure was 64%. A separate version written in C follows the same rules and agrees with the Python version within 2 points.

Team size is not published, so it is an estimate. For each week I set it so that the simulated wait matched the published wait. The app lists every other assumption on its "How it was checked" page.

## Run it yourself

```
python -m http.server 8000 --directory app
```

Then open http://localhost:8000. To repeat the checks:

```
python py/check_model.py          # model against published results, about a minute
python check/compare_engines.py   # Python against C, needs gcc
python py/build_data.py           # rebuilds the numbers the app opens with
```

## What is in here

| Folder | What it holds |
|---|---|
| `app` | The web page, a copy of the Python files it runs, and the libraries it needs |
| `py` | The simulation (`engine.py`), the planning steps (`planner.py`), the one page writer (`brief.py`) and the model check |
| `check` | The second version in C and the script that compares the two |
| `data` | Weekly and monthly history, opening hours and the check results |
| `.github/workflows` | Puts the `app` folder online each time it changes |

## About the data

Call volume, waits, handle time and opening hours come from the public reports of a state health insurance marketplace. I read the weekly values off published charts, and they add up to within 1% of the published season total. Every caller, call and person in the app is simulated.

This is my own project. It is not a product of that marketplace, and the marketplace did not review it.

Built by [Tyler Maire](https://www.tyleramaire.com). Libraries and fonts by others are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
