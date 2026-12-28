import {
  format,
  startOfYear,
  endOfYear,
  eachDayOfInterval,
  startOfWeek,
  endOfWeek,
  startOfMonth,
  endOfMonth,
  addDays,
  addWeeks,
  addMonths,
} from 'date-fns'

export function toDateStr(date) {
  return format(date, 'yyyy-MM-dd')
}

// A 'yyyy-MM-dd' string is a calendar day, not a moment: read it as local midnight.
// (new Date('2026-03-01') would be UTC midnight, which is the day before in the Americas.)
export function toLocalDate(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number)
    return new Date(y, m - 1, d)
  }
  return new Date(value)
}

// ── DATES AND DURATIONS FOR DISPLAY ───────────────────────────────────────────
// One style everywhere: "28 Dec", with the year only when it isn't this year
// ("28 Dec 2025"), and the weekday in front where it helps ("Mon 28 Dec").
export function formatDay(value, { weekday = false } = {}) {
  if (!value) return ''
  const d = value instanceof Date ? value : toLocalDate(value)
  if (Number.isNaN(d.getTime())) return ''
  const thisYear = d.getFullYear() === new Date().getFullYear()
  return format(d, `${weekday ? 'EEE ' : ''}d MMM${thisYear ? '' : ' yyyy'}`)
}

// 5527 minutes -> "92 h 07 min"; under an hour -> "45 min"
export function formatHoursMinutes(totalMinutes) {
  const mins = Math.max(0, Math.round(totalMinutes ?? 0))
  if (mins < 60) return `${mins} min`
  return `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, '0')} min`
}

// Ids are made on the phone, so a new set can show at once and be saved in the background
export function newId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

// Tidy a typed exercise name: no stray spaces, and the spelling you already use if the
// name only differs by capitals ("long cycle " -> "Long Cycle").
export function cleanExerciseName(name, known = []) {
  const cleaned = (name ?? '').replace(/\s+/g, ' ').trim()
  if (!cleaned) return ''
  const lower = cleaned.toLowerCase()
  return known.find(k => k.toLowerCase() === lower) ?? cleaned
}

// The weight vest is its own weight_type ('vest'), distinct from kettlebell/dumbbell
// work. Reps are plain totals (never per-side "X/X") and there is no 1×/2× option.
// Load counts as reps × VEST_WEIGHT_KG × 1.
// NOTE: 10kg on its own is a normal weight (dumbbells) and keeps the 1×/2× toggle.
export const VEST_WEIGHT_KG = 10
export function isVestType(weightType) {
  return weightType === 'vest'
}
// ── WORKOUT DIFFICULTY ─────────────────────────────────────────────────────────
// Rated at the end of a workout. Heat gradient: lighter = easier.
// Class names are written out in full so Tailwind keeps them in the build.
export const DIFFICULTIES = [
  { value: 1, label: 'Easy',     bg: 'bg-yellow-200', onBg: 'text-gray-900' },
  { value: 2, label: 'Moderate', bg: 'bg-orange-400', onBg: 'text-gray-900' },
  { value: 3, label: 'Hard',     bg: 'bg-red-500',    onBg: 'text-white' },
  { value: 4, label: 'Brutal',   bg: 'bg-red-800',    onBg: 'text-white' },
]
// Colour for a submitted workout nobody has rated yet
export const UNRATED_BG = 'bg-green-500'

export function difficultyFor(value) {
  return DIFFICULTIES.find(d => d.value === value) ?? null
}

// Active Rest was retired; any day still stored as 'active_rest' is an Easy workout.
export function isWorkoutDay(day) {
  return day?.day_type === 'workout' || day?.day_type === 'active_rest'
}
export function dayDifficulty(day) {
  if (day?.difficulty) return day.difficulty
  return day?.day_type === 'active_rest' ? 1 : null
}

// Exercises that default to bodyweight when named. Matching ignores case, spaces,
// hyphens and a trailing plural "s", so "Pull-ups", "push ups" and "Crunch" all match.
const BW_DEFAULT_EXERCISES = new Set(['pullup', 'pushup', 'crunch'])
const exerciseKey = (exerciseName) =>
  (exerciseName ?? '').toLowerCase().replace(/[^a-z]/g, '').replace(/e?s$/, '')
// Holds done with your own body: "Side plank", "Dead hang", "L-sit", "Wall sit"
const BW_HOLDS = /\b(planks?|wall sit|l[- ]sit)\b|\bhangs?\s*$/i
export function defaultsToBodyweight(exerciseName) {
  return BW_DEFAULT_EXERCISES.has(exerciseKey(exerciseName)) || BW_HOLDS.test(exerciseName ?? '')
}

// Exercises whose weight never counts toward total load (their reps still count in
// total reps). Matched like defaultsToBodyweight.
const EXCLUDED_FROM_LOAD = new Set(['crunch'])
export function excludedFromLoad(exerciseName) {
  return EXCLUDED_FROM_LOAD.has(exerciseKey(exerciseName))
}

// ── TIMED EXERCISES ────────────────────────────────────────────────────────────
// Planks, hangs and carries are logged in seconds instead of reps. Naming an exercise
// one of these switches it to time; any exercise can be switched by hand.
// ("hang" only at the end of the name: a dead hang is timed, a hang clean is not)
const TIMED_WORDS = /\b(planks?|holds?|carry|carries|wall sit|l[- ]sit)\b|\bhangs?\s*$/i
export function defaultsToTimed(exerciseName) {
  return TIMED_WORDS.test(exerciseName ?? '')
}

// What a set counts: seconds for a timed exercise, reps otherwise
export function setAmount(isTimed, set) {
  return isTimed ? (set.durationSeconds ?? null) : (set.reps ?? null)
}

// 45 -> "45s", 90 -> "1:30"
export function formatSeconds(total) {
  if (total == null) return ''
  const s = Math.max(0, Math.round(total))
  if (s < 60) return `${s}s`
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// An amount of work for display: time, per-side reps ("12/12") or plain reps
export function formatAmount(amount, { timed = false, weightType = null, weightKg = null } = {}) {
  if (timed) return formatSeconds(amount)
  return repsAreParSide(weightType) && weightKg != null ? `${amount}/${amount}` : `${amount}`
}

// A set's real weight: its own override, else the exercise's default. A set is
// bodyweight if its type says so, or if it belongs to a bodyweight exercise and has no weight.
export function effectiveSetWeight(exType, exKg, setType, setKg) {
  const type = setType ?? exType ?? 'single'
  if (type === 'bodyweight' || (exType === 'bodyweight' && setKg == null)) {
    return { type: 'bodyweight', kg: null, isBW: true }
  }
  return { type, kg: setKg ?? exKg, isBW: false }
}

// One key per distinct load ("bw", "single|24", "double|28"), for grouping and
// comparing sets that were done at the same weight.
export function weightKey(weightType, weightKg) {
  return weightType === 'bodyweight' || weightKg == null ? 'bw' : `${weightType}|${weightKg}`
}

// The Log's top-level items in display order: main first, then auxiliary,
// each group by its own display order.
export function orderedDayItems(exercises, complexes) {
  return [
    ...(exercises ?? []).map(item => ({ kind: 'exercise', item })),
    ...(complexes ?? []).map(item => ({ kind: 'complex', item })),
  ].sort((a, b) =>
    (a.item.isAux ? 1 : 0) - (b.item.isAux ? 1 : 0) ||
    (a.item.displayOrder ?? 0) - (b.item.displayOrder ?? 0))
}

// Label for any (weight_type, weight_kg) pair.
export function weightLabelFor(weightType, weightKg) {
  if (weightType === 'bodyweight' || weightKg == null) return 'BW'
  if (weightType === 'vest') return `Vest ${weightKg}kg`
  if (weightType === 'double') return `2×${weightKg}kg`
  return `${weightKg}kg`
}
// Reps read per-side ("20/20") only for single kettlebell work — not vest, not double, not BW.
export function repsAreParSide(weightType) {
  return weightType === 'single'
}

export function parseDateStr(dateStr) {
  return new Date(dateStr + 'T00:00:00')
}

export function buildHeatmapGrid(year) {
  const jan1  = new Date(year, 0, 1)
  const dec31 = new Date(year, 11, 31)
  const gridStart = startOfWeek(jan1, { weekStartsOn: 1 })
  const gridEnd   = endOfWeek(dec31, { weekStartsOn: 1 })
  const days = eachDayOfInterval({ start: gridStart, end: gridEnd })

  const weeks = []
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(
      days.slice(i, i + 7).map(d => ({
        dateStr: toDateStr(d),
        isCurrentYear: d.getFullYear() === year,
      }))
    )
  }
  return weeks
}

export function buildMonthLabels(year) {
  const weeks = buildHeatmapGrid(year)
  const labels = []
  let lastMonth = -1
  weeks.forEach((week, wi) => {
    const firstDayOfYear = week.find(d => d.isCurrentYear)
    if (!firstDayOfYear) return
    const month = parseDateStr(firstDayOfYear.dateStr).getMonth()
    if (month !== lastMonth) {
      labels.push({ label: format(parseDateStr(firstDayOfYear.dateStr), 'MMM'), weekIndex: wi })
      lastMonth = month
    }
  })
  return labels
}

/**
 * Calculate goal stats for the dashboard.
 * Only submitted workouts count toward goals.
 */
export function calcGoalStats(days, weeklyGoal, now = new Date()) {
  // Only submitted workouts count for the goal. Legacy active-rest days count too:
  // they are Easy workouts now (the migration converts them).
  const workoutDays = new Map(
    days.filter(d => isWorkoutDay(d) && d.submitted).map(d => [d.date, d])
  )

  // THIS WEEK
  const weekStart = startOfWeek(now, { weekStartsOn: 1 })
  const weekEnd   = endOfWeek(now, { weekStartsOn: 1 })
  const weekDays  = eachDayOfInterval({ start: weekStart, end: weekEnd })
  const weekDone  = weekDays.filter(d => workoutDays.has(toDateStr(d))).length
  const weekLabels = weekDays.map(d => {
    const ds = toDateStr(d)
    const day = workoutDays.get(ds)
    return {
      label: format(d, 'EEE'),
      done: !!day,
      difficulty: day ? dayDifficulty(day) : null,
      isFuture: d > now,
      dateStr: ds,
    }
  })

  // THIS MONTH
  const monthStart = startOfMonth(now)
  const monthEnd   = endOfMonth(now)
  const monthDays  = eachDayOfInterval({ start: monthStart, end: monthEnd })
  const monthGoal  = Math.round((monthDays.length / 7) * weeklyGoal)
  const monthDone  = monthDays.filter(d => workoutDays.has(toDateStr(d))).length

  // THIS YEAR
  const yearStart  = startOfYear(now)
  const yearEnd    = endOfYear(now)
  const yearAllDays = eachDayOfInterval({ start: yearStart, end: yearEnd })
  const weeksInYear = Math.ceil(yearAllDays.length / 7)
  const yearGoal   = weeksInYear * weeklyGoal
  const yearDone   = yearAllDays.filter(d => workoutDays.has(toDateStr(d))).length

  // ON TRACK? — proportional to how far we are through the year
  const dayOfYear = Math.floor((now - yearStart) / 86400000) + 1
  const expected  = Math.round((dayOfYear / yearAllDays.length) * yearGoal)
  const track     = yearDone > expected ? 'ahead' : yearDone < expected ? 'behind' : 'on-track'

  return {
    week:  { done: weekDone, goal: weeklyGoal, labels: weekLabels },
    month: { done: monthDone, goal: monthGoal },
    year:  { done: yearDone, goal: yearGoal, expected, track },
  }
}

export function pct(done, goal) {
  if (!goal) return 0
  return Math.min(100, Math.round((done / goal) * 100))
}

// ── PERIOD HELPERS (Day / Week / Month) ────────────────────────────────────────
// Week starts Monday. Used by Volume analytics.

export function getPeriodStart(granularity, refDate) {
  const d = toLocalDate(refDate)
  if (granularity === 'day') {
    d.setHours(0, 0, 0, 0)
    return d
  }
  if (granularity === 'week') {
    return startOfWeek(d, { weekStartsOn: 1 })
  }
  return startOfMonth(d)
}

export function getPeriodEnd(granularity, refDate) {
  const d = toLocalDate(refDate)
  if (granularity === 'day') {
    d.setHours(23, 59, 59, 999)
    return d
  }
  if (granularity === 'week') {
    return endOfWeek(d, { weekStartsOn: 1 })
  }
  return endOfMonth(d)
}

// Stable key per period for grouping. Same date in same period returns same key.
export function getPeriodKey(granularity, date) {
  const d = toLocalDate(date)
  if (granularity === 'day') return toDateStr(d)
  if (granularity === 'week') return toDateStr(startOfWeek(d, { weekStartsOn: 1 }))
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export function shiftPeriod(granularity, refDate, delta) {
  if (granularity === 'day')   return addDays(refDate, delta)
  if (granularity === 'week')  return addWeeks(refDate, delta)
  return addMonths(refDate, delta)
}

export function formatPeriodLabel(granularity, refDate) {
  const start = getPeriodStart(granularity, refDate)
  const end   = getPeriodEnd(granularity, refDate)
  if (granularity === 'day') return formatDay(start, { weekday: true })
  if (granularity === 'week') {
    // "14 – 20 Dec", or "28 Dec – 3 Jan 2027" across a month
    const from = start.getMonth() === end.getMonth() ? format(start, 'd') : format(start, 'd MMM')
    return `${from} – ${formatDay(end)}`
  }
  return format(start, 'MMMM yyyy')
}

// Short label for chart axes — e.g. 'Nov 4', 'W44', 'Nov'
export function formatPeriodShort(granularity, refDate) {
  const start = getPeriodStart(granularity, refDate)
  if (granularity === 'month') return format(start, 'MMM')
  return format(start, 'd MMM')
}

export function formatTime(totalSeconds) {
  const m = Math.floor(totalSeconds / 60)
  const s = totalSeconds % 60
  return `${m}:${s.toString().padStart(2, '0')}`
}

export function formatPB(pb) {
  if (!pb) return null
  const isSingle = repsAreParSide(pb.weight_type)
  const weightStr = ` @${weightLabelFor(pb.weight_type, pb.weight_kg)}`

  // New format: max volume + max set + weight
  if (pb.maxTotalReps !== undefined) {
    // Singles are per side, so both volume and best set read "32/32"; doubles stay "32"
    const perSide = (n) => (isSingle ? `${n}/${n}` : `${n}`)
    return `Vol: ${perSide(pb.maxTotalReps)} reps \u00b7 Best set: ${perSide(pb.maxSingleSetReps)}${weightStr}`
  }

  // Legacy fallback
  const repsStr = isSingle ? `${pb.reps}/${pb.reps}` : `${pb.reps}`
  const legacyWeightStr = pb.weight_type === 'bodyweight' || !pb.weight_kg
    ? ' @BW'
    : pb.weight_type === 'double'
      ? ` @2\u00d7${pb.weight_kg}kg`
      : ` @${pb.weight_kg}kg`
  return `${pb.sets} sets \u00d7 ${repsStr} reps${legacyWeightStr}`
}

export function buildWeeklyDuration(days) {
  const workoutDays = days.filter(d => isWorkoutDay(d) && d.submitted && d.duration_minutes)
  const weekMap = {}
  workoutDays.forEach(d => {
    const date = parseDateStr(d.date)
    const weekStart = startOfWeek(date, { weekStartsOn: 1 })
    const key = format(weekStart, 'd MMM')
    weekMap[key] = (weekMap[key] ?? 0) + d.duration_minutes
  })
  return { labels: Object.keys(weekMap), values: Object.values(weekMap) }
}

export function buildMonthlyCount(days, year) {
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
  const counts = Array(12).fill(0)
  days.filter(d => isWorkoutDay(d) && d.submitted).forEach(d => {
    const month = parseInt(d.date.split('-')[1], 10) - 1
    counts[month]++
  })
  return { labels: MONTHS, values: counts }
}
