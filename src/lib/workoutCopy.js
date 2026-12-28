// Pure helper for "Copy to today": what to recreate from a past day's raw rows.

import { effectiveSetWeight } from './utils.js'

const bySetNumber = (a, b) => (a.set_number ?? 0) - (b.set_number ?? 0)
const byOrder = (a, b) => (a.display_order ?? 0) - (b.display_order ?? 0)
const amountOf = (ex, set) => (ex.is_timed ? set.duration_seconds : set.reps) ?? null

// exercises: workout_exercises rows with their exercise_sets; complexes: workout_complexes rows.
// Returns the top-level items in the order they were shown (main first, then auxiliary):
//   { kind: 'exercise', name, aux, timed, sets: [{ type, kg }] }      one entry per logged set
//   { kind: 'complex', aux, exercises: [{ name, weight: { type, kg }, reps }] }
// Weights are each set's real weight (its own, else the exercise's). Exercises with no
// name or nothing logged, and complexes left with no exercises, are skipped.
export function planWorkoutCopy(exercises, complexes) {
  const loggedWeights = (ex) => (ex.exercise_sets ?? [])
    .filter(set => amountOf(ex, set) != null)
    .sort(bySetNumber)
    .map(set => {
      const w = effectiveSetWeight(ex.weight_type, ex.weight_kg, set.weight_type, set.weight_kg)
      return { type: w.type, kg: w.kg ?? null }
    })

  const items = []
  for (const ex of exercises) {
    if (ex.complex_id || !ex.exercise_name) continue
    const sets = loggedWeights(ex)
    if (sets.length === 0) continue
    items.push({
      kind: 'exercise', name: ex.exercise_name, aux: !!ex.is_auxiliary, timed: !!ex.is_timed,
      order: ex.display_order ?? 0, sets,
    })
  }
  for (const cx of complexes) {
    const inside = exercises
      .filter(ex => ex.complex_id === cx.id && ex.exercise_name)
      .sort(byOrder)
      .map(ex => {
        // Inside a complex an exercise has one set: the reps of a round
        const set = (ex.exercise_sets ?? []).filter(s => s.reps != null).sort(bySetNumber)[0]
        if (!set) return null
        const w = effectiveSetWeight(ex.weight_type, ex.weight_kg, set.weight_type, set.weight_kg)
        return { name: ex.exercise_name, weight: { type: w.type, kg: w.kg ?? null }, reps: set.reps }
      })
      .filter(Boolean)
    if (inside.length === 0) continue
    items.push({ kind: 'complex', aux: !!cx.is_auxiliary, order: cx.display_order ?? 0, exercises: inside })
  }
  return items
    .sort((a, b) => (a.aux ? 1 : 0) - (b.aux ? 1 : 0) || a.order - b.order)
    .map(({ order, ...item }) => item)
}
