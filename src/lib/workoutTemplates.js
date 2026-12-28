// Pure helpers for saved workouts ("templates"): normalizing past sessions,
// deriving the grey target reps shown while logging, and the saved structure
// (which exercises, how many sets, main or auxiliary).

import { effectiveSetWeight, weightKey, orderedDayItems } from './utils.js'

const nameKey = (name) => (name ?? '').trim().toLowerCase()

// Structure key for a complex: its exercise names in order (reps/weights ignored)
export function complexSignature(names) {
  return names.map(nameKey).join('>')
}

// Target key for a complex: structure plus each exercise's load, so "best rounds"
// only shows when today's weights match the session it came from.
// parts: [{ name, weightType, weightKg }]
export function complexGhostKey(parts) {
  return parts.map(p => `${nameKey(p.name)}@${weightKey(p.weightType, p.weightKg)}`).join('>')
}

// Raw workout_days row (with embedded exercises/sets/complexes) → session shape.
// Every set carries its effective weight (own override, else the exercise's).
export function normalizeTemplateSession(day) {
  const rawExercises = day.workout_exercises ?? []
  const byOrder = (a, b) =>
    (a.is_auxiliary ? 1 : 0) - (b.is_auxiliary ? 1 : 0) || (a.display_order ?? 0) - (b.display_order ?? 0)
  const bySetNumber = (a, b) => (a.set_number ?? 0) - (b.set_number ?? 0)

  const exercises = rawExercises
    .filter(ex => !ex.complex_id && ex.exercise_name)
    .sort(byOrder)
    .map(ex => {
      // For a timed exercise (plank, carry) a set's `reps` here is its seconds, so
      // targets, totals and comparisons work the same for both kinds
      const timed = !!ex.is_timed
      const amount = (s) => (timed ? s.duration_seconds : s.reps) ?? null
      return {
        name: ex.exercise_name,
        displayOrder: ex.display_order ?? 0,
        aux: !!ex.is_auxiliary,
        timed,
        sets: (ex.exercise_sets ?? [])
          .filter(s => amount(s) != null)
          .sort(bySetNumber)
          .map(s => {
            const w = effectiveSetWeight(ex.weight_type, ex.weight_kg, s.weight_type, s.weight_kg)
            return { reps: amount(s), weightKg: w.kg ?? null, weightType: w.type, rounds: s.rounds ?? 1 }
          }),
      }
    })
    .filter(ex => ex.sets.length > 0)

  const complexes = (day.workout_complexes ?? [])
    .slice()
    .sort(byOrder)
    .map(cx => ({
      rounds: cx.rounds ?? 0,
      displayOrder: cx.display_order ?? 0,
      aux: !!cx.is_auxiliary,
      exercises: rawExercises
        .filter(ex => ex.complex_id === cx.id && ex.exercise_name)
        .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0))
        .map(ex => {
          const s = (ex.exercise_sets ?? []).slice().sort(bySetNumber)[0]
          const w = effectiveSetWeight(ex.weight_type, ex.weight_kg, s?.weight_type, s?.weight_kg)
          return { name: ex.exercise_name, weightKg: w.kg ?? null, weightType: w.type, reps: s?.reps ?? null }
        })
        .filter(e => e.reps != null),
    }))
    .filter(cx => cx.exercises.length > 0)

  const session = {
    dayId: day.id,
    date: day.date,
    durationMinutes: day.duration_minutes ?? null,
    exercises,
    complexes,
  }
  session.totalReps = [...exerciseTotalsForSession(session).values()].reduce((a, t) => a + t.reps, 0)
  return session
}

// ── TOTALS ────────────────────────────────────────────────────────────────────
// Total reps per exercise AND weight ("pushups|bw", "long cycle|double|24"), so a
// session at 24kg is never measured against one at 28kg.

function addTotal(totals, name, weightType, weightKg, reps, timed = false) {
  if (!name || !reps) return
  const k = `${nameKey(name)}|${weightKey(weightType, weightKg)}`
  if (!totals.has(k)) totals.set(k, { name, weightType, weightKg: weightKg ?? null, reps: 0, timed })
  totals.get(k).reps += reps
}

export function exerciseTotalsForSession(session) {
  const totals = new Map()
  for (const ex of session.exercises) {
    for (const s of ex.sets) addTotal(totals, ex.name, s.weightType, s.weightKg, (s.reps ?? 0) * (s.rounds ?? 1), ex.timed)
  }
  for (const cx of session.complexes) {
    for (const e of cx.exercises) addTotal(totals, e.name, e.weightType, e.weightKg, (e.reps ?? 0) * cx.rounds)
  }
  return totals
}

// Same totals, computed from the live WorkoutDay state
export function exerciseTotalsForState(exercises, complexes) {
  const totals = new Map()
  const add = (ex, mult) => {
    for (const s of ex.sets) {
      const w = effectiveSetWeight(ex.weightType, ex.weightKg, s.weightType, s.weightKg)
      const amount = (ex.isTimed ? s.durationSeconds : s.reps) ?? 0
      addTotal(totals, ex.exerciseName, w.type, w.kg, amount * (s.rounds ?? 1) * mult, !!ex.isTimed)
    }
  }
  for (const ex of exercises ?? []) add(ex, 1)
  for (const cx of complexes ?? []) {
    for (const ex of cx.exercises) add(ex, cx.rounds ?? 0)
  }
  return totals
}

// Per exercise + weight, the most total reps it ever got in one session of this workout
export function bestExerciseTotals(sessions) {
  const best = new Map()
  for (const session of sessions ?? []) {
    for (const [k, t] of exerciseTotalsForSession(session)) {
      if (!best.has(k) || t.reps > best.get(k).reps) best.set(k, t)
    }
  }
  return best
}

export function pickBestSession(sessions) {
  if (!sessions || sessions.length === 0) return null
  return sessions.reduce((best, s) => (s.totalReps > best.totalReps ? s : best), sessions[0])
}

// ── GREY TARGETS ──────────────────────────────────────────────────────────────

// Walks every exercise block of every session, keyed by slot ("pushups#0" = the
// first pushups block of the day). Sessions arrive newest first.
function forEachSlot(sessions, fn) {
  for (const session of sessions ?? []) {
    const seen = new Map()
    for (const ex of session.exercises) {
      const base = nameKey(ex.name)
      const n = seen.get(base) ?? 0
      seen.set(base, n + 1)
      fn(`${base}#${n}`, ex, session)
    }
  }
}

const volumeOf = (sets) => sets.reduce((a, s) => a + (s.reps ?? 0) * (s.rounds ?? 1), 0)

// Per slot, the sets from whichever session had the most reps in that slot
// (ties keep the most recent). Used for how many sets a loaded workout starts with.
export function bestExerciseSets(sessions) {
  const best = new Map()  // slot -> { volume, sets }
  forEachSlot(sessions, (slot, ex) => {
    const volume = volumeOf(ex.sets)
    if (!best.has(slot) || volume > best.get(slot).volume) best.set(slot, { volume, sets: ex.sets })
  })
  return new Map([...best].map(([k, v]) => [k, v.sets]))
}

// Grey targets, per slot and per weight: the reps of that slot's sets at that weight,
// taken from the session with the most reps at that weight. A weight you've never
// used in this workout has no entry, so its sets get no target.
// Complexes: most rounds, only for the same structure at the same weights.
export function buildGhosts(sessions) {
  const best = new Map()  // slot -> Map(weightKey -> { volume, reps: [20, 18, 15] })
  forEachSlot(sessions, (slot, ex) => {
    const byWeight = new Map()
    for (const s of ex.sets) {
      const k = weightKey(s.weightType, s.weightKg)
      if (!byWeight.has(k)) byWeight.set(k, [])
      byWeight.get(k).push(s)
    }
    if (!best.has(slot)) best.set(slot, new Map())
    const slotBest = best.get(slot)
    for (const [k, sets] of byWeight) {
      const volume = volumeOf(sets)
      if (!slotBest.has(k) || volume > slotBest.get(k).volume) {
        slotBest.set(k, { volume, reps: sets.map(s => s.reps) })
      }
    }
  })
  const exerciseSets = new Map()  // slot -> Map(weightKey -> [20, 18, 15])
  for (const [slot, byWeight] of best) {
    exerciseSets.set(slot, new Map([...byWeight].map(([k, v]) => [k, v.reps])))
  }

  const complexRounds = new Map()  // "pushups@bw>long cycle@double|24#0" -> 5
  for (const session of sessions ?? []) {
    const seenCx = new Map()
    for (const cx of session.complexes) {
      const sig = complexGhostKey(cx.exercises)
      const n = seenCx.get(sig) ?? 0
      seenCx.set(sig, n + 1)
      const key = `${sig}#${n}`
      complexRounds.set(key, Math.max(complexRounds.get(key) ?? 0, cx.rounds))
    }
  }
  return { exerciseSets, complexRounds }
}

// Quickest past session of this workout (minutes), or null if none were timed
export function fastestDuration(sessions) {
  const times = (sessions ?? []).map(s => s.durationMinutes).filter(m => m > 0)
  return times.length > 0 ? Math.min(...times) : null
}

// ── SAVED STRUCTURE ───────────────────────────────────────────────────────────
// { v: 1, items: [
//     { kind: 'exercise', name, sets, aux, timed? },   (timed: logged in seconds)
//     { kind: 'complex', aux, exercises: [{ name, reps }] } ] }
// Main items come first, auxiliary ones after. Weights are never stored: a loaded
// workout takes them from the most recent session.

const mainFirst = (items) => [...items.filter(i => !i.aux), ...items.filter(i => i.aux)]

// What the saved workout looks like from the Log as it is right now.
// Unnamed exercises are skipped; an exercise with no sets yet still counts as one set.
export function structureFromState(exercises, complexes, { includeAux = true } = {}) {
  const items = []
  for (const { kind, item } of orderedDayItems(exercises, complexes)) {
    const aux = !!item.isAux
    if (aux && !includeAux) continue
    if (kind === 'exercise') {
      const name = item.exerciseName?.trim()
      if (name) {
        items.push({
          kind: 'exercise', name, sets: Math.max(1, item.sets.length), aux,
          ...(item.isTimed ? { timed: true } : {}),
        })
      }
    } else {
      const exs = item.exercises
        .filter(e => e.exerciseName?.trim())
        .map(e => ({ name: e.exerciseName.trim(), reps: e.sets[0]?.reps ?? null }))
      if (exs.length > 0) items.push({ kind: 'complex', aux, exercises: exs })
    }
  }
  return { v: 1, items }
}

// For saved workouts from before structures were stored: order from the best
// session, each exercise's set count from its own best session.
export function structureFromSessions(sessions) {
  const best = pickBestSession(sessions)
  if (!best) return null
  const bestSets = bestExerciseSets(sessions)
  const seen = new Map()
  const items = [
    ...best.exercises.map(ex => ({ kind: 'exercise', src: ex })),
    ...best.complexes.map(cx => ({ kind: 'complex', src: cx })),
  ]
    .sort((a, b) => (a.src.aux ? 1 : 0) - (b.src.aux ? 1 : 0) || a.src.displayOrder - b.src.displayOrder)
    .map(({ kind, src }) => {
      if (kind === 'complex') {
        return { kind, aux: src.aux, exercises: src.exercises.map(e => ({ name: e.name, reps: e.reps })) }
      }
      const base = nameKey(src.name)
      const n = seen.get(base) ?? 0
      seen.set(base, n + 1)
      return {
        kind, name: src.name, sets: (bestSets.get(`${base}#${n}`) ?? src.sets).length || 1, aux: src.aux,
        ...(src.timed ? { timed: true } : {}),
      }
    })
  return { v: 1, items }
}

// Whatever came back from the database → a valid structure, or null
export function sanitizeStructure(raw) {
  if (!raw || !Array.isArray(raw.items)) return null
  const items = []
  for (const it of raw.items) {
    if (it?.kind === 'exercise' && typeof it.name === 'string' && it.name.trim()) {
      const sets = Math.max(1, Math.min(50, parseInt(it.sets, 10) || 1))
      items.push({ kind: 'exercise', name: it.name.trim(), sets, aux: !!it.aux, ...(it.timed ? { timed: true } : {}) })
    } else if (it?.kind === 'complex' && Array.isArray(it.exercises)) {
      const exs = it.exercises
        .filter(e => typeof e?.name === 'string' && e.name.trim())
        .map(e => ({ name: e.name.trim(), reps: Number.isFinite(e.reps) ? e.reps : null }))
      if (exs.length > 0) items.push({ kind: 'complex', aux: !!it.aux, exercises: exs })
    }
  }
  return items.length > 0 ? { v: 1, items: mainFirst(items) } : null
}

// Which main exercises and complexes a structure holds, ignoring order, set counts,
// reps and anything auxiliary. Two structures with the same fingerprint are "the same
// workout" as far as the update-the-saved-workout question goes.
export function mainFingerprint(structure) {
  return (structure?.items ?? [])
    .filter(i => !i.aux)
    .map(i => i.kind === 'exercise'
      ? `e:${nameKey(i.name)}`
      : `c:${complexSignature(i.exercises.map(e => e.name))}`)
    .sort()
    .join('\n')
}

export function hasAux(structure) {
  return (structure?.items ?? []).some(i => i.aux)
}

export { nameKey }
