import { useState, useEffect } from 'react'
import { Trash2 } from 'lucide-react'
import { format } from 'date-fns'
import ExerciseAutocomplete from './ExerciseAutocomplete'
import SetRow from './SetRow'
import {
  formatPB, effectiveSetWeight, weightKey, weightLabelFor, formatAmount, formatSeconds,
  setAmount, parseDateStr,
} from '../../lib/utils'
import { personalBest, lastSession } from '../../lib/exerciseInsights'
import { getExerciseSessions } from '../../lib/db'
import { useAuth } from '../../context/AuthContext'

// Each exercise's past sessions, as looked up this visit, so coming back to the Log shows
// the PB and Last lines at once instead of popping in (which would also shift the
// restored scroll position). Refreshed in the background every time a row appears.
const sessionCache = new Map()

export default function ExerciseRow({
  exercise,
  exerciseNames,
  dayId,                // the day being logged: left out of "PB" and "Last"
  date,
  ghostByWeight,        // Map(weight key -> grey target reps per set) from a saved workout
  dragHandle = null,    // six-dot handle from the sortable list
  onUpdate,
  onDelete,
  onAddSet,
  onUpdateSet,
  onDeleteSet,
}) {
  const { user } = useAuth()
  const name = exercise.exerciseName
  const timed = !!exercise.isTimed

  const [sessions, setSessions] = useState(() => sessionCache.get(name) ?? null)
  useEffect(() => {
    if (!user || !name) { setSessions(null); return }
    let cancelled = false
    setSessions(sessionCache.get(name) ?? null)
    getExerciseSessions(user.id, name)
      .then(result => {
        sessionCache.set(name, result)
        if (!cancelled) setSessions(result)
      })
      .catch(console.error)
    return () => { cancelled = true }
  }, [name, user?.id])

  // The PB is for the LAST set's (type, weight), so the header reflects what you're
  // actually working at — not the exercise's own default (always 1×24kg from when it was
  // created). Falls back to the exercise's defaults if there are no sets yet.
  const lastSet = exercise.sets[exercise.sets.length - 1]
  const current = effectiveSetWeight(exercise.weightType, exercise.weightKg, lastSet?.weightType, lastSet?.weightKg)
  const pb = personalBest(sessions, {
    excludeDayId: dayId, timed, weightType: current.type, weightKg: current.kg,
  })
  const pbStr = !pb ? null
    : timed
      ? `Total: ${formatSeconds(pb.maxTotal)} \u00b7 Longest: ${formatSeconds(pb.maxSingle)} @${weightLabelFor(current.type, current.kg)}`
      : formatPB({
          maxTotalReps: pb.maxTotal, maxSingleSetReps: pb.maxSingle,
          weight_type: current.type, weight_kg: current.kg,
        })

  // What was done the last time, set by set
  const last = lastSession(sessions, { beforeDate: date, excludeDayId: dayId, timed })
  const lastStr = last && last.groups
    .map(g => {
      const sets = g.sets
        .map(s => `${timed ? formatSeconds(s.amount) : s.amount}${s.multiplier > 1 ? `\u00d7${s.multiplier}` : ''}`)
        .join(', ')
      return `${sets} @${weightLabelFor(g.weightType, g.weightKg)}`
    })
    .join(' \u00b7 ')
  const lastDate = last && (() => {
    const d = parseDateStr(last.date)
    return format(d, d.getFullYear() === new Date().getFullYear() ? 'd MMM' : 'd MMM yyyy')
  })()

  // Per set: its weight, and the grey target for it. Targets are matched per weight, in
  // order (the 2nd set at 24kg gets the 2nd 24kg target), so a set at a weight this
  // saved workout has never seen gets none.
  // Running totals per weight too, so you can see how far you are without submitting.
  const seenAtWeight = new Map()
  const totals = new Map()   // weight key -> { type, kg, amount }
  const setInfo = exercise.sets.map(set => {
    const w = effectiveSetWeight(exercise.weightType, exercise.weightKg, set.weightType, set.weightKg)
    const key = weightKey(w.type, w.kg)
    const i = seenAtWeight.get(key) ?? 0
    seenAtWeight.set(key, i + 1)
    const amount = setAmount(timed, set)
    if (amount) {
      if (!totals.has(key)) totals.set(key, { key, type: w.type, kg: w.kg, amount: 0 })
      totals.get(key).amount += amount * (set.rounds ?? 1)
    }
    return { key, ghost: ghostByWeight?.get(key)?.[i] }
  })
  // The weight of the last set is the one being worked at; any others are listed smaller
  // (if that weight has nothing logged yet, the most recent weight that does takes its place)
  const allTotals = [...totals.values()]
  const currentTotal = totals.get(setInfo[setInfo.length - 1]?.key) ?? allTotals[allTotals.length - 1]
  const otherTotals = allTotals.filter(t => t !== currentTotal)
  const formatTotal = (t) =>
    `${formatAmount(t.amount, { timed, weightType: t.type, weightKg: t.kg })} @${weightLabelFor(t.type, t.kg)}`

  // Deleting an exercise that already has numbers in it asks first
  const loggedSets = exercise.sets.filter(s => setAmount(timed, s) != null).length
  function handleDelete() {
    if (loggedSets > 0 &&
        !window.confirm(`Delete ${name || 'this exercise'} and its ${loggedSets} logged set${loggedSets !== 1 ? 's' : ''}?`)) return
    onDelete()
  }

  return (
    <div className="bg-gray-800 rounded-2xl p-4 space-y-3">
      {/* Exercise name row */}
      <div className="flex gap-2 items-start">
        {dragHandle}
        <ExerciseAutocomplete
          value={exercise.exerciseName}
          options={exerciseNames}
          onChange={newName => onUpdate({ exerciseName: newName })}
          className="flex-1"
        />
        <button
          type="button"
          onClick={handleDelete}
          className="mt-1 p-2.5 text-gray-600 hover:text-red-400 active:text-red-500
                     min-h-[44px] min-w-[44px] flex items-center justify-center
                     transition-colors"
          aria-label="Delete exercise"
        >
          <Trash2 size={18} />
        </button>
      </div>

      {/* Personal best, and what you did last time */}
      {(pbStr || lastStr) && (
        <div className="space-y-1">
          {pbStr && (
            <div className="flex items-baseline gap-1.5">
              <span className="text-[10px] text-blue-500 uppercase tracking-wider font-semibold flex-shrink-0">PB</span>
              <span className="text-xs text-blue-400">{pbStr}</span>
            </div>
          )}
          {lastStr && (
            <div className="flex items-baseline gap-1.5">
              <span className="text-[10px] text-gray-500 uppercase tracking-wider font-semibold flex-shrink-0">Last</span>
              <span className="text-xs text-gray-400 tabular-nums">
                {lastStr} <span className="text-gray-600">· {lastDate}</span>
              </span>
            </div>
          )}
        </div>
      )}

      {/* Sets list */}
      {exercise.sets.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <div className="flex gap-1.5 mb-1 items-center">
            <span className="w-5" />
            {/* Reps or time: planks, hangs and carries are logged in seconds */}
            <div className="flex-1 flex justify-center">
              <div className="flex rounded-md overflow-hidden border border-gray-700">
                {[{ timed: false, label: 'Reps' }, { timed: true, label: 'Time' }].map(option => (
                  <button
                    key={option.label}
                    type="button"
                    onClick={() => { if (option.timed !== timed) onUpdate({ isTimed: option.timed }) }}
                    aria-pressed={option.timed === timed}
                    className={`px-2.5 py-1 text-[10px] uppercase tracking-wider font-semibold transition-colors
                      ${option.timed === timed ? 'bg-gray-700 text-gray-200' : 'text-gray-600 active:text-gray-400'}`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            <span className="w-[46px] text-center text-[10px] text-gray-600 uppercase tracking-wider">Type</span>
            <span className="w-[52px] text-center text-[10px] text-gray-600 uppercase tracking-wider">Load</span>
            <span className="w-9" />
          </div>
          {exercise.sets.map((set, idx) => (
            <SetRow
              key={set.id || idx}
              set={set}
              setNumber={idx + 1}
              timed={timed}
              ghostReps={setInfo[idx].ghost}
              exerciseWeightType={exercise.weightType}
              exerciseWeightKg={exercise.weightKg}
              onUpdate={patch => onUpdateSet(set.id, patch)}
              onDelete={() => onDeleteSet(set.id)}
            />
          ))}
        </div>
      )}

      {/* Add set + running total so far */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onAddSet}
          className="text-sm text-green-400 hover:text-green-300 active:text-green-200
                     py-2 transition-colors font-medium flex-shrink-0"
        >
          + Add set
        </button>
        {totals.size > 0 && (
          <p className="text-xs text-right tabular-nums min-w-0">
            {otherTotals.length > 0 && (
              <span className="text-gray-600">{otherTotals.map(formatTotal).join(' · ')} · </span>
            )}
            <span className="text-gray-500">Total </span>
            <span className="text-gray-200 font-semibold">{formatTotal(currentTotal)}</span>
          </p>
        )}
      </div>
    </div>
  )
}
