# Train Log

**Train Log is a mobile-first workout tracking app** built for kettlebell, bodyweight, and weight-vest training. It's a Progressive Web App (PWA) — you add it to your iPhone home screen and it behaves like a native app, with your data syncing across devices. It needs a connection to load and save; if the signal drops mid-workout, your edits are kept and retried until they're saved.

It's designed around how people actually train: logging sets and reps as you go, tracking single vs. double kettlebell work, grouping exercises into repeating "complexes," greasing the groove throughout the day, and — most importantly — seeing whether you're actually progressing week over week and month over month.

## What it's for

- **Log workouts fast** on your phone, mid-session
- **Track real progress** — not just "did I train?" but "am I doing more total work, and am I moving heavier weight?"
- **Keep a searchable history** of every exercise, weight configuration, and personal best you've ever hit.
- **Plan the next session** with data-driven exercise suggestions based on what you've been neglecting.

## Features

### Logging
- **Flexible exercise entry** — name autocomplete that remembers every exercise you've logged. Add an exercise and a first set appears instantly, ready to fill in.
- **Per-set weight & type** — each set carries its own weight (10–32 kg) and type (1× single / 2× double kettlebell). Mix weights within a single exercise — e.g. 5 sets at 2×24 kg, then bump to 2×28 kg mid-exercise, and it's all tracked separately.
- **Bodyweight & weight vest** — bodyweight exercises (pushups, pullups) log as reps only. The weight vest is its own option in the weight picker: plain rep counts, no 1×/2× toggle, load counted as `reps × 10`. Plain 10 kg stays a normal weight (dumbbells) and keeps the 1×/2× choice.
- **Rounds multiplier** — instead of logging "10 pushups" five times, log 10 reps and bump the round counter as you complete each round. Great for greasing the groove. Switch it on per exercise from its ⋯ menu.
- **Repeat last** — one tap adds another set with the same reps and weight.
- **Complexes** — group several exercises that repeat together as a unit (e.g. 10 pushups → 10 long cycle → 6 hindu squats → 10 pushups = 1 round), then count rounds of the whole block. "Add Complex" opens a searchable list of every complex you've done, so you can start from one instead of rebuilding it.
- **Saved workouts** — save a day under a name and load it again later. Grey target reps (and a grey best time) come from your best session of that workout at the weight you're using, so a set at a weight you've never used there has no target. Sets turn green when you match them, and the session summary shows your gain or drop per exercise and weight. A saved workout can be edited directly (exercises, sets, order); if you submit a loaded workout with different exercises, you choose whether to update it, save a new one, or change nothing.
- **Bodyweight defaults** — pullups, pushups and crunches start as bodyweight automatically.
- **Copy a previous workout** to today with one tap — the same exercises and complexes in the same order, with as many empty sets as you did, at the weights you used.
- **Workout notes & duration** — free-text notes and an optional session duration, both auto-saved as you type. Skip the duration on greasing-the-groove days and it won't skew your averages.
- **Session stopwatch** — start it when you begin; it keeps counting through tab switches and a locked screen, can be paused and resumed (paused time isn't counted), and fills in the duration when you stop it or submit.
- **Timed exercises** — planks, hangs and carries are logged in seconds instead of reps (switch any exercise from its ⋯ menu). Each set can be timed with its own start/stop button.
- **Difficulty rating** — rate each workout Easy, Moderate, Hard or Brutal at the end. The rating colours the heatmap, the week dots and the feed.
- **Reorderable** — drag exercises and complexes by their six-dot handle to match your session order.
- **Auxiliary exercises** — extras go below an "Auxiliary" line (add them there, drag across it, or use the exercise's ⋯ menu). They count like any other exercise, and can be saved with a workout or left out.
- **Running totals** — each exercise shows the reps done so far at the current weight.
- **Only what you use** — a bodyweight exercise is just a column of reps; weight and rounds controls appear when a set uses them.
- **Nothing lost on a bad connection** — edits appear instantly and save in the background. Failed saves stay queued on every screen and retry on their own; deleting a day or an exercise with logged sets asks first.

### Timer
- **Interval timer** with configurable work / rest / rounds, a 5-second countdown before you start, and spoken "Work" / "Rest" cues. It runs on the clock and keeps the screen awake, so it stays right even if the phone was locked for a moment. Shows the session's total time, remembers your last settings and keeps up to four presets.
- **EMOM mode** — every-minute-on-the-minute style: work-only rounds with an audio + visual cue at each round boundary.
- **Adjust mid-session** — change work or rest length while the timer is running and it applies to the current phase.
- **Floating timer bar** — keeps the running timer visible while you navigate the rest of the app.

### Analytics
- **Volume tracking (Day / Week / Month)** — total reps and total *load* (reps × weight) per exercise and per weight bucket, so lifting heavier for fewer reps still reads as progress. Compared against your best period, with sparklines and a 12-period bar chart. A week or month that's still running is compared with where the best one stood at the same point ("62% of your best week by Tuesday").
- **Personal bests** — tracked per (exercise, weight type, weight) so 1×24 kg and 2×24 kg keep separate records. Shown inline while logging, as the numbers to beat (today's sets aren't counted in them).
- **Exercises** — every exercise you've logged, searchable and sortable. Tap one for its page: a progress chart (day totals and best set, per weight), personal bests and every session set by set, plus rename/merge, muscles and delete. A Complexes view lists each complex's sessions and best result, along with chains that were logged as a single exercise.
- **Workout feed** — reverse-chronological log of every submitted session, each card showing what was done; open one to see it set by set, jump to it in the Log, or copy it to today.
- **Workout suggestions** — a "Suggest" tab picks your next session from a pool you choose (your selection is remembered), prioritizing exercises you've done least in the last 30 days. Re-roll for a different combination.

### Dashboard
- **Year heatmap** — GitHub-style grid ending at the current week, with arrows to look back at earlier years. Each workout is coloured by how hard it was, from pale yellow (Easy) through orange and red to dark red (Brutal); grey is rest.
- **This week at a glance** — the days you trained, the week's reps and load, and how that compares with your best week at the same point.
- **Goal tracking** — weekly target with week / month / year progress and an on-track indicator.
- **Trends** — duration per week and workouts per month for the year shown.
- **Settings** (gear icon) — export of everything you've logged as a CSV spreadsheet (one row per set), and sign out.

### Platform
- **Cross-device sync** via Supabase — log in on any phone and see all your data.
- **PWA** — installable and full-screen on iOS. New versions download in the background and are applied at launch, or behind an "Update" button if you're mid-session.
- **Private by design** — every table is protected by row-level security, so your data is only ever visible to you. The site is served with a strict Content-Security-Policy (it can only run its own code and only talk to Supabase) and can't be framed by other sites.

---

## Setup

### 1. Install Node.js
Download from https://nodejs.org (LTS version), then restart your terminal.

### 2. Install dependencies
```bash
cd "workout-log"
npm install
```

### 3. Set up Supabase
1. Go to https://supabase.com and create a free account.
2. Create a new project (note your project URL and anon key).
3. In the dashboard → **SQL Editor** → paste the contents of `supabase-schema.sql` and click **Run**. This creates all tables, indexes, and row-level-security policies (safe to re-run).
4. Go to **Authentication → Providers → Email** and enable email sign-in.
5. For a public deployment, turn **off** "Allow new users to sign up" once you've created your own account (Authentication → Providers → Email) so strangers can't register.

### 3b. Lock down sign-in (2 minutes, in the Supabase dashboard)
- **Authentication → Sign In / Providers**: turn on **Confirm email**, set the minimum password length to 8 or more, and turn off **Allow new users to sign up** once everyone who should have an account has one (the app then hides its Sign Up tab).
- **Account → Security**: turn on multi-factor authentication for your own Supabase login.

### 4. Configure environment
```bash
cp .env.local.example .env.local
# Edit .env.local with your Supabase URL and anon key
```
> The anon key is safe to expose in the client — row-level security is what protects your data. Never put the **service_role** key in this file.

### 5. Run locally
```bash
npm run dev
# Open http://localhost:5173
```

### 6. Deploy to Netlify
1. Push this folder to a GitHub repository.
2. Go to https://netlify.com → **Add new site → Import from GitHub**.
3. Build command: `npm run build` · Publish directory: `dist`.
4. Add environment variables: `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
5. Deploy.

### 7. Install on iPhone
Open your Netlify URL in Safari, tap **Share → Add to Home Screen**.

---

## Tech stack

- **React 18 + Vite** — UI and build tooling
- **Tailwind CSS** — dark-mode styling
- **Supabase** — Postgres database + authentication (with row-level security)
- **Chart.js** (via react-chartjs-2) — analytics charts
- **date-fns** — date/period math
- **react-router-dom** — routing
- Deployed on **Netlify** (SPA redirects via `netlify.toml`)

## App structure

```
src/
  lib/         — Supabase client, DB queries (db.js), background save queue, utilities, speech, chart setup
  context/     — Auth state and interval-timer state (React context)
  hooks/       — useInterval (timer), useStopwatch, usePendingSaves
  components/  — UI grouped by feature (workout, progress, dashboard, calendar, layout, auth)
  pages/       — Dashboard, WorkoutDay, Timer, Library, Login
supabase-schema.sql  — full database schema; run in the Supabase SQL editor
```

### Data model

- `workout_days` — one row per calendar day (type, duration, notes, submitted flag, optional saved workout)
- `workout_templates` — named saved workouts with their structure; their sessions are the days linked to them
- `workout_exercises` — exercises within a day; may belong to a complex, be auxiliary, or be timed
- `workout_complexes` — a group of exercises with a shared rounds multiplier
- `exercise_sets` — individual sets (reps or seconds, per-set weight/type, rounds)
- `user_settings` — per-user preferences (weekly goal)

All tables enforce row-level security so each user can only read and write their own rows.
