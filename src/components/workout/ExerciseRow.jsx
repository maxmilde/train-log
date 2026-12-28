import { useState, useEffect } from 'react'
import { Trash2 } from 'lucide-react'
import ExerciseAutocomplete from './ExerciseAutocomplete'
import SetRow from './SetRow'
import {
  formatPB, effectiveSetWeight, weightKey, weightLabelFor, repsAreParSide,
} from '../../lib/utils'
import { getPersonalBest } from '../../lib/db'
import { useAuth } from '../../context/AuthContext'

// Personal bests already looked up this visit, so coming back to the Log shows them
// at once instead of popping in (which would also shift the restored scroll position).
const pbCache = new Map()

export default function ExerciseRow({
  exercise,
  exerciseNames,
  ghostByWeight,        // Map(weight key -> grey target reps per set) from a saved workout
  dragHandle = null,    // six-dot handle from the sortable list
  onUpdate,
  onDelete,
  onAddSet,
  onUpdateSet,
  onDeleteSet,
}) {
  const { user } = useAuth()

  // PB lookup uses the LAST set's effective (type, weight) so the header
  // reflects what the user is actually working at — not the exercise's stale
  // default (which is always 1x24kg from the create call). Falls back to the
  // exercise's own defaults if no sets exist yet.
  const lastSet = exercise.sets[exercise.sets.length - 1]
  const pbType = lastSet ? (lastSet.weightType ?? exercise.weightType) : exercise.weightType
  const rawKg  = lastSet ? (lastSet.weightKg   ?? exercise.weightKg)   : exercise.weightKg
  const pbKg   = pbType === 'bodyweight' ? null : rawKg
  const pbKey = `${exercise.exerciseName}|${pbType}|${pbKg ?? 'bw'}`
  const [pb, setPb] = useState(() => pbCache.get(pbKey) ?? null)
  useEffect(() => {
    if (!user || !exercise.exerciseName) { setPb(null); return }
    let cancelled = false
    setPb(pbCache.get(pbKey) ?? null)
    getPersonalBest(user.id, exercise.exerciseName, pbType, pbKg)
      .then(result => {
        pbCache.set(pbKey, result)
        if (!cancelled) setPb(result)
      })
      .catch(console.error)
    return () => { cancelled = true }
  }, [pbKey, user?.id])
  const pbStr = formatPB(pb)

  // Per set: its weight, and the grey target for it. Targets are matched per weight, in
  // order (the 2nd set at 24kg gets the 2nd 24kg target), so a set at a weight this
  // saved workout has never seen gets none.
  // Running totals per weight too, so you can see how far you are without submitting.
  const seenAtWeight = new Map()
  const totals = new Map()   // weight key -> { type, kg, reps }
  const setInfo = exercise.sets.map(set => {
    const w = effectiveSetWeight(exercise.weightType, exercise.weightKg, set.weightType, set.weightKg)
    const key = weightKey(w.type, w.kg)
    const i = seenAtWeight.get(key) ?? 0
    seenAtWeight.set(key, i + 1)
    if (set.reps) {
      if (!totals.has(key)) totals.set(key, { key, type: w.type, kg: w.kg, reps: 0 })
      totals.get(key).reps += set.reps * (set.rounds ?? 1)
    }
    return { key, ghost: ghostByWeight?.get(key)?.[i] }
  })
  // The weight of the last set is the one being worked at; any others are listed smaller
  // (if that weight has no reps yet, the most recent weight that does takes its place)
  const allTotals = [...totals.values()]
  const currentTotal = totals.get(setInfo[setInfo.length - 1]?.key) ?? allTotals[allTotals.length - 1]
  const otherTotals = allTotals.filter(t => t !== currentTotal)
  const formatTotal = (t) => {
    const reps = repsAreParSide(t.type) && t.kg != null ? `${t.reps}/${t.reps}` : `${t.reps}`
    return `${reps} @${weightLabelFor(t.type, t.kg)}`
  }

  return (
    <div className="bg-gray-800 rounded-2xl p-4 space-y-3">
      {/* Exercise name row */}
      <div className="flex gap-2 items-start">
        {dragHandle}
        <ExerciseAutocomplete
          value={exercise.exerciseName}
          options={exerciseNames}
          onChange={name => onUpdate({ exerciseName: name })}
          className="flex-1"
        />
        <button
          type="button"
          onClick={onDelete}
          className="mt-1 p-2.5 text-gray-600 hover:text-red-400 active:text-red-500
                     min-h-[44px] min-w-[44px] flex items-center justify-center
                     transition-colors"
          aria-label="Delete exercise"
        >
          <Trash2 size={18} />
        </button>
      </div>

      {/* Personal best */}
      {pbStr && (
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] text-blue-500 uppercase tracking-wider font-semibold">PB</span>
          <span className="text-xs text-blue-400">{pbStr}</span>
        </div>
      )}


      {/* Sets list */}
      {exercise.sets.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <div className="flex gap-1.5 mb-1 items-center">
            <span className="w-5" />
            <span className="flex-1 text-center text-[10px] text-gray-600 uppercase tracking-wider">
              Reps
            </span>
            <span className="w-[46px] text-center text-[10px] text-gray-600 uppercase tracking-wider">Type</span>
            <span className="w-[52px] text-center text-[10px] text-gray-600 uppercase tracking-wider">Load</span>
            <span className="w-9" />
          </div>
          {exercise.sets.map((set, idx) => (
            <SetRow
              key={set.id || idx}
              set={set}
              setNumber={idx + 1}
              ghostReps={setInfo[idx].ghost}
              exerciseWeightType={exercise.weightType}
              exerciseWeightKg={exercise.weightKg}
              onUpdate={patch => onUpdateSet(set.id, patch)}
              onDelete={() => onDeleteSet(set.id)}
            />
          ))}
        </div>
      )}

      {/* Add set + running total of reps so far */}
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
