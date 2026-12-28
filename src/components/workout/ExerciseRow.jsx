import { useState, useEffect } from 'react'
import ExerciseAutocomplete from './ExerciseAutocomplete'
import SetRow from './SetRow'
import ActionMenu from './ActionMenu'
import {
  formatPB, effectiveSetWeight, weightKey, weightLabelFor, formatAmount, formatSeconds,
  setAmount, isVestType,
} from '../../lib/utils'
import { personalBest } from '../../lib/exerciseInsights'
import { getExerciseSessions } from '../../lib/db'
import { useAuth } from '../../context/AuthContext'

// Each exercise's past sessions, as looked up this visit, so coming back to the Log shows
// the PB line at once instead of popping in (which would also shift the
// restored scroll position). Refreshed in the background every time a row appears.
const sessionCache = new Map()

export default function ExerciseRow({
  exercise,
  exerciseNames,
  dayId,                // the day being logged: left out of the PB
  ghostByWeight,        // Map(weight key -> grey target reps per set) from a saved workout
  dragHandle = null,    // six-dot handle from the sortable list
  onUpdate,
  onDelete,
  onAddSet,             // (options) => add an empty set; { repeat: true } copies the last one
  onToggleAux,          // move between the main workout and the auxiliary section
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

  // Columns appear only when they're used. The ×N rounds chip shows once a set has
  // rounds (or after "Rounds per set" in the menu); the weight controls show unless
  // every set is bodyweight (or after "Add weight").
  const [wantRounds, setWantRounds] = useState(false)
  const [wantWeight, setWantWeight] = useState(false)
  const setWeights = exercise.sets.map(set =>
    effectiveSetWeight(exercise.weightType, exercise.weightKg, set.weightType, set.weightKg))
  const allBodyweight = setWeights.every(w => w.isBW)
  const showRounds = wantRounds || exercise.sets.some(set => (set.rounds ?? 1) > 1)
  const showWeight = wantWeight || !allBodyweight
  // Room for the 1×/2× switch only if some set has one
  const toggleSpace = setWeights.some(w => !w.isBW && !isVestType(w.type))

  const lastSetHasValue = lastSet != null && setAmount(timed, lastSet) != null

  return (
    <div className="bg-gray-800 rounded-2xl p-3 space-y-2">
      {/* Exercise name row */}
      <div className="flex gap-1 items-start">
        {dragHandle}
        <ExerciseAutocomplete
          value={exercise.exerciseName}
          options={exerciseNames}
          onChange={newName => onUpdate({ exerciseName: newName })}
          className="flex-1"
        />
        <ActionMenu
          label="Exercise options"
          items={[
            // Planks, hangs and carries are logged in seconds
            { label: timed ? 'Log reps instead of time' : 'Log time instead of reps', onClick: () => onUpdate({ isTimed: !timed }) },
            !showRounds && { label: 'Rounds per set (×)', onClick: () => setWantRounds(true) },
            !showWeight && { label: 'Add weight or vest', onClick: () => setWantWeight(true) },
            onToggleAux && {
              label: exercise.isAux ? 'Move to main workout' : 'Move to auxiliary',
              onClick: onToggleAux,
            },
            { label: 'Delete exercise', danger: true, onClick: handleDelete },
          ]}
        />
      </div>

      {/* Personal best at the weight being worked at */}
      {pbStr && (
        <div className="flex items-baseline gap-1.5 px-1">
          <span className="text-[10px] text-blue-500 uppercase tracking-wider font-semibold flex-shrink-0">PB</span>
          <span className="text-xs text-blue-400">{pbStr}</span>
        </div>
      )}

      {/* Sets list */}
      {exercise.sets.length > 0 && (
        <div className="space-y-1">
          {exercise.sets.map((set, idx) => (
            <SetRow
              key={set.id || idx}
              set={set}
              setNumber={idx + 1}
              timed={timed}
              ghostReps={setInfo[idx].ghost}
              exerciseWeightType={exercise.weightType}
              exerciseWeightKg={exercise.weightKg}
              showRounds={showRounds}
              showWeight={showWeight}
              toggleSpace={toggleSpace}
              onUpdate={patch => onUpdateSet(set.id, patch)}
              onDelete={() => onDeleteSet(set.id)}
            />
          ))}
        </div>
      )}

      {/* Add set + running total so far */}
      <div className="flex flex-wrap items-center gap-x-4 px-1">
        <button
          type="button"
          onClick={() => onAddSet()}
          className="text-sm text-green-400 hover:text-green-300 active:text-green-200
                     py-1.5 transition-colors font-medium flex-shrink-0"
        >
          + Add set
        </button>
        {/* Same reps and weight again, for 5 × 20 without typing 20 five times */}
        {lastSetHasValue && (
          <button
            type="button"
            onClick={() => onAddSet({ repeat: true })}
            className="text-sm text-gray-400 active:text-gray-200 py-1.5 transition-colors flex-shrink-0"
          >
            Repeat last
          </button>
        )}
        {totals.size > 0 && (
          <p className="text-xs text-right tabular-nums ml-auto whitespace-nowrap py-1">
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
