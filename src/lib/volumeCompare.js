// How a period's volume compares with your best one. A week or month that's still
// running is compared with where the best one stood at the same point ("by Tuesday"),
// because 4% of a finished week on a Monday says nothing.
//   current    this period so far
//   best       the best period's full total
//   bestByNow  what the best period had at this point (only while running)
//   running    the period isn't over yet
// Returns null (nothing to compare with) or
//   { kind: 'best' }            this period is the best ever
//   { kind: 'pace', pct }       running: % of where the best one stood by now
//   { kind: 'ahead' }           running: the best one had nothing yet by now
//   { kind: 'full', pct }       finished: % of the best one's total
export function compareWithBest({ current, best, bestByNow, running }) {
  if (!(best > 0)) return null
  if (current > 0 && current >= best) return { kind: 'best' }
  if (running) {
    if (!(bestByNow > 0)) return current > 0 ? { kind: 'ahead' } : null
    return { kind: 'pace', pct: Math.round((current / bestByNow) * 100) }
  }
  return { kind: 'full', pct: Math.round((current / best) * 100) }
}
