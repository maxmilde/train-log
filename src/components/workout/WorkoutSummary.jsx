import { useState } from 'react'
import { Trophy, Clock, TrendingUp, TrendingDown, Minus, ChevronDown, ChevronUp } from 'lucide-react'
import {
  weightLabelFor, repsAreParSide, effectiveSetWeight, formatSeconds, setAmount, formatHoursMinutes,
} from '../../lib/utils'
import { exerciseTotalsForState } from '../../lib/workoutTemplates'
import DayMuscles from '../muscles/DayMuscles'

export default function WorkoutSummary({ exercises, complexes = [], durationMinutes, templateInfo }) {
  const [showMuscles, setShowMuscles] = useState(false)
  const hasWork = (exercises && exercises.length > 0) || (complexes && complexes.length > 0)
  if (!hasWork) return null

  // Group by (name, set's effective type, set's effective weight). Mixed sessions split into rows:
  // "1×24kg Long Cycle: 10" + "2×24kg Long Cycle: 5" + "2×28kg Long Cycle: 4".
  // Empty sets (reps null/0) are ignored.
  // Complex-linked exercises get a complex.rounds multiplier applied.
  const groups = []
  const groupMap = new Map()

  // Timed exercises (planks, carries) add up seconds instead of reps
  const addSet = (ex, set, extraMultiplier = 1) => {
    const timed = !!ex.isTimed
    const amount = setAmount(timed, set)
    if (amount == null || amount === 0) return
    const { type, kg } = effectiveSetWeight(ex.weightType, ex.weightKg, set.weightType, set.weightKg)
    const key = `${ex.exerciseName}|${type}|${kg ?? 'bw'}|${timed}`
    if (!groupMap.has(key)) {
      const group = { exerciseName: ex.exerciseName, weightType: type, weightKg: kg, totalReps: 0, timed }
      groupMap.set(key, group)
      groups.push(group)
    }
    groupMap.get(key).totalReps += amount * (set.rounds ?? 1) * extraMultiplier
  }

  // Top-level exercises
  for (const ex of exercises ?? []) {
    if (!ex.exerciseName) continue
    for (const set of ex.sets) addSet(ex, set, 1)
  }
  // Complex-linked exercises: multiply each contribution by complex.rounds
  for (const cx of complexes ?? []) {
    const mult = cx.rounds ?? 1
    for (const ex of cx.exercises ?? []) {
      if (!ex.exerciseName) continue
      for (const set of ex.sets) addSet(ex, set, mult)
    }
  }

  if (groups.length === 0) return null

  function formatGroupLabel(g) {
    if (g.weightType === 'bodyweight' || !g.weightKg) {
      return g.exerciseName
    }
    return `${weightLabelFor(g.weightType, g.weightKg)} ${g.exerciseName}`
  }

  function formatReps(g) {
    if (g.totalReps === 0) return '0'
    if (g.timed) return formatSeconds(g.totalReps)
    // Per-side "X/X" only for kettlebell singles — not for the 10kg vest.
    if (repsAreParSide(g.weightType)) {
      return `${g.totalReps}/${g.totalReps}`
    }
    return `${g.totalReps}`
  }

  const formatDuration = (mins) => (mins ? formatHoursMinutes(mins) : null)

  return (
    <div className="bg-gray-800 rounded-2xl p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Trophy size={14} className="text-yellow-500" />
        <span className="text-xs text-yellow-500 uppercase tracking-wider font-semibold">
          Session Summary
        </span>
      </div>

      <div className="space-y-2">
        {groups.map((g, i) => (
          <div key={i} className="flex items-center justify-between gap-3">
            <span className="text-sm text-gray-300 truncate">{formatGroupLabel(g)}</span>
            <span className="text-sm text-gray-100 font-medium tabular-nums whitespace-nowrap">
              {formatReps(g)}
            </span>
          </div>
        ))}
      </div>

      {durationMinutes != null && durationMinutes > 0 && (
        <div className="pt-2 border-t border-gray-700 flex items-center gap-1.5">
          <Clock size={12} className="text-gray-500" />
          <span className="text-sm text-gray-400">
            Total time: {formatDuration(durationMinutes)}
          </span>
        </div>
      )}

      {/* Folded by default: it's a screen and a half tall */}
      <div className="pt-2 border-t border-gray-700">
        <button
          type="button"
          onClick={() => setShowMuscles(v => !v)}
          aria-expanded={showMuscles}
          className="w-full flex items-center justify-between py-1.5"
        >
          <span className="text-[10px] text-gray-500 uppercase tracking-wider">Muscles trained</span>
          {showMuscles
            ? <ChevronUp size={16} className="text-gray-500" />
            : <ChevronDown size={16} className="text-gray-500" />}
        </button>
        {showMuscles && (
          <div className="pt-1">
            <DayMuscles exercises={exercises} complexes={complexes} />
          </div>
        )}
      </div>

      {templateInfo?.sessions > 0 && (
        <BestComparison
          name={templateInfo.name}
          bestTotals={templateInfo.bestTotals}
          fastest={templateInfo.fastest}
          durationMinutes={durationMinutes}
          exercises={exercises}
          complexes={complexes}
          formatDuration={formatDuration}
        />
      )}
    </div>
  )
}

// Per exercise and weight: total reps today vs the most that exercise ever got at that
// same weight in one session of this saved workout (the same rule as the grey targets).
// A weight used for the first time has nothing to be compared with. Plus time vs the
// quickest session. No workout-wide total: exercises are compared one by one.
function BestComparison({ name, bestTotals, fastest, durationMinutes, exercises, complexes, formatDuration }) {
  const today = exerciseTotalsForState(exercises, complexes)
  const label = (t) => (t.weightType === 'bodyweight' || t.weightKg == null
    ? t.name
    : `${weightLabelFor(t.weightType, t.weightKg)} ${t.name}`)
  const nameOf = (t) => t.name.trim().toLowerCase()
  const doneToday = new Set([...today.values()].map(nameOf))

  const rows = [
    ...[...today].map(([k, t]) => ({ label: label(t), now: t.reps, before: bestTotals.get(k)?.reps ?? null, timed: t.timed })),
    // Exercises of the saved workout that weren't done today at any weight
    ...[...bestTotals.values()]
      .filter(t => !doneToday.has(nameOf(t)))
      .map(t => ({ label: label(t), now: 0, before: t.reps, timed: t.timed })),
  ]

  return (
    <div className="pt-3 border-t border-gray-700 space-y-2">
      <p className="text-[10px] text-gray-500 uppercase tracking-wider">
        vs best “{name}”
      </p>
      {rows.map((r, i) => (r.before == null ? (
        <div key={i} className="flex items-center justify-between gap-3">
          <span className="text-sm text-gray-300 truncate">{r.label}</span>
          <span className="flex items-center gap-2 whitespace-nowrap tabular-nums">
            <span className="text-sm text-gray-100">{r.timed ? formatSeconds(r.now) : r.now}</span>
            <span className="text-[11px] text-gray-500">first time at this weight</span>
          </span>
        </div>
      ) : (
        <DeltaRow key={i} label={r.label} now={r.now} before={r.before} format={r.timed ? formatSeconds : undefined} />
      )))}
      {fastest != null && durationMinutes > 0 && (
        <div className="pt-2 border-t border-gray-700/60">
          <DeltaRow
            label="Time"
            now={durationMinutes}
            before={fastest}
            lowerIsBetter
            format={formatDuration}
          />
        </div>
      )}
    </div>
  )
}

// lowerIsBetter flips the colours and arrows (less time = progress)
function DeltaRow({ label, now, before, bold = false, lowerIsBetter = false, format = (n) => n }) {
  const diff = now - before
  const pct = before > 0 ? Math.round((diff / before) * 100) : null
  const better = lowerIsBetter ? diff < 0 : diff > 0
  const worse = lowerIsBetter ? diff > 0 : diff < 0
  const Icon = better ? TrendingUp : worse ? TrendingDown : Minus
  const tone = better ? 'text-green-400' : worse ? 'text-red-400' : 'text-gray-500'
  const diffStr = `${diff > 0 ? '+' : diff < 0 ? '−' : ''}${format(Math.abs(diff)) ?? 0}`
  return (
    <div className="flex items-center justify-between gap-3">
      <span className={`text-sm truncate ${bold ? 'text-gray-100 font-semibold' : 'text-gray-300'}`}>{label}</span>
      <span className="flex items-center gap-2 whitespace-nowrap tabular-nums">
        <span className={`text-sm ${bold ? 'text-gray-100 font-semibold' : 'text-gray-100'}`}>{format(now)}</span>
        <span className="text-[11px] text-gray-500">/ {format(before)}</span>
        <span className={`text-[11px] flex items-center gap-0.5 min-w-[4.5rem] justify-end ${tone}`}>
          <Icon size={11} />
          {diffStr}{pct != null ? ` (${pct > 0 ? '+' : ''}${pct}%)` : ''}
        </span>
      </span>
    </div>
  )
}
