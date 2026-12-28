// What the Log shows about an exercise's past: its personal best at the weight being
// used. It leaves out the day being logged, so it stays "the number to beat" while
// you work.
//
// sessions: from getExerciseSessions — [{ dayId, date, timed, sets: [{ amount,
// multiplier, weightType, weightKg }] }], one entry per block of the exercise.

import { weightKey } from './utils.js'

// Best day total and best single set at one weight.
// Returns { maxTotal, maxSingle } or null if it was never done at that weight.
export function personalBest(sessions, { excludeDayId = null, timed = false, weightType, weightKg }) {
  const key = weightKey(weightType, weightKg)
  const dayTotals = new Map()
  let maxSingle = 0
  for (const session of sessions ?? []) {
    if (session.dayId === excludeDayId || session.timed !== timed) continue
    for (const set of session.sets) {
      if (weightKey(set.weightType, set.weightKg) !== key) continue
      dayTotals.set(session.dayId, (dayTotals.get(session.dayId) ?? 0) + set.amount * set.multiplier)
      if (set.amount > maxSingle) maxSingle = set.amount
    }
  }
  if (dayTotals.size === 0) return null
  return { maxTotal: Math.max(...dayTotals.values()), maxSingle }
}
