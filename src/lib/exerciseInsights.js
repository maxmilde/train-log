// What the Log shows about an exercise's past: its personal best at the weight being
// used, and what was done the last time. Both leave out the day being logged, so they
// stay "the numbers to beat" while you work.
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

// The most recent earlier day it was done on, its sets grouped by weight in the order
// they were done: { date, groups: [{ weightType, weightKg, sets: [{ amount, multiplier }] }] }
export function lastSession(sessions, { beforeDate, excludeDayId = null, timed = false }) {
  const earlier = (sessions ?? []).filter(s =>
    s.dayId !== excludeDayId && s.timed === timed && s.date < beforeDate)
  if (earlier.length === 0) return null
  const date = earlier.reduce((latest, s) => (s.date > latest ? s.date : latest), earlier[0].date)

  const groups = []
  for (const session of earlier.filter(s => s.date === date)) {
    for (const set of session.sets) {
      const key = weightKey(set.weightType, set.weightKg)
      let group = groups.find(g => g.key === key)
      if (!group) {
        group = { key, weightType: set.weightType, weightKg: set.weightKg, sets: [] }
        groups.push(group)
      }
      group.sets.push({ amount: set.amount, multiplier: set.multiplier })
    }
  }
  return { date, groups: groups.map(({ key, ...g }) => g) }
}
