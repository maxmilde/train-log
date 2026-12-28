// An exercise's history turned into what the Library shows: personal bests per weight
// and a point per training day for the progress chart. Pure helpers.
// `history` is what getExerciseHistory returns: one entry per logged block, oldest
// first, each set with reps (seconds for a timed exercise), rounds and complex_rounds.

import { effectiveSetWeight, weightKey, weightLabelFor } from './utils.js'

const setWeight = (entry, set) =>
  effectiveSetWeight(entry.weight_type, entry.weight_kg, set.weight_type, set.weight_kg)
const setTotal = (set) => (set.reps ?? 0) * (set.rounds ?? 1) * (set.complex_rounds ?? 1)

// The weights this exercise has been done at, lightest first:
// [{ key, type, kg, label }]
export function weightsUsed(history) {
  const seen = new Map()
  for (const entry of history) {
    for (const set of entry.sets) {
      const w = setWeight(entry, set)
      const key = weightKey(w.type, w.kg)
      if (!seen.has(key)) seen.set(key, { key, type: w.type, kg: w.kg ?? null, label: weightLabelFor(w.type, w.kg) })
    }
  }
  return [...seen.values()].sort((a, b) =>
    (a.kg ?? 0) - (b.kg ?? 0) || String(a.type).localeCompare(String(b.type)))
}

// One point per day: the day's total and its best single set, counting only sets at
// `onlyKey` (a weight key) when given. Days with nothing at that weight are left out.
export function progressPoints(history, onlyKey = null) {
  const byDate = new Map()
  for (const entry of history) {
    for (const set of entry.sets) {
      const w = setWeight(entry, set)
      if (onlyKey && weightKey(w.type, w.kg) !== onlyKey) continue
      if (!byDate.has(entry.date)) byDate.set(entry.date, { date: entry.date, total: 0, best: 0 })
      const point = byDate.get(entry.date)
      point.total += setTotal(set)
      point.best = Math.max(point.best, set.reps ?? 0)
    }
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
}

// Personal bests per weight (and per reps/time): the most in one day and the best
// single set, heaviest first.
export function personalBests(history) {
  const buckets = new Map()   // weight key|timed -> { perDay: Map(date -> total), ... }
  for (const entry of history) {
    for (const set of entry.sets) {
      const w = setWeight(entry, set)
      const key = `${weightKey(w.type, w.kg)}|${!!entry.timed}`
      if (!buckets.has(key)) {
        buckets.set(key, {
          weight_type: w.type, weight_kg: w.kg ?? null, timed: !!entry.timed,
          perDay: new Map(), maxSet: 0, setDate: null,
        })
      }
      const bucket = buckets.get(key)
      bucket.perDay.set(entry.date, (bucket.perDay.get(entry.date) ?? 0) + setTotal(set))
      if ((set.reps ?? 0) > bucket.maxSet) { bucket.maxSet = set.reps; bucket.setDate = entry.date }
    }
  }
  return [...buckets.values()]
    .map(({ perDay, ...bucket }) => {
      let maxTotal = 0
      let totalDate = null
      for (const [date, total] of perDay) if (total > maxTotal) { maxTotal = total; totalDate = date }
      return { ...bucket, maxTotal, totalDate }
    })
    .sort((a, b) => (b.weight_kg ?? 0) - (a.weight_kg ?? 0))
}
