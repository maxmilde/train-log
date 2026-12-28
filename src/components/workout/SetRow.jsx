import { useState, useRef, useEffect } from 'react'
import { Trash2, Minus, Plus, Play, Square } from 'lucide-react'
import { isVestType, formatSeconds } from '../../lib/utils'
import WeightControls from './WeightControls'
import NumberField from './NumberField'

// Holds being timed right now, by set id → when they started. Kept outside the row so a
// running hold survives switching tabs and coming back.
const runningHolds = new Map()

export default function SetRow({
  set,
  setNumber,
  timed = false,        // the exercise is logged in seconds (plank, carry) instead of reps
  ghostReps,            // grey target from a saved workout's best session (optional)
  exerciseWeightType,   // exercise default — used only as initial fallback
  exerciseWeightKg,     // exercise default — used only as initial fallback
  showRounds = true,    // the ×N chip (hidden until the exercise uses rounds)
  showWeight = true,    // the weight controls (hidden while every set is bodyweight)
  toggleSpace = true,   // keep the 1×/2× column's width on rows without a toggle
  onUpdate,
  onDelete,
}) {
  // The number this row holds: seconds for a timed exercise, reps otherwise
  const field = timed ? 'durationSeconds' : 'reps'
  const value = set[field] ?? null

  // Local state for the number — decoupled from parent while focused
  const [text, setText] = useState(value != null ? String(value) : '')
  const [showRoundsPicker, setShowRoundsPicker] = useState(false)
  const focused = useRef(false)
  const lastParentValue = useRef(value)

  if (!focused.current && value !== lastParentValue.current) {
    lastParentValue.current = value
    setText(value != null ? String(value) : '')
  }

  function handleChange(e) {
    setText(e.target.value.replace(/[^0-9]/g, ''))
  }
  function handleFocus() { focused.current = true }
  function handleBlur() {
    focused.current = false
    const val = text.trim() === '' ? null : parseInt(text, 10)
    lastParentValue.current = val
    if (val !== value) onUpdate({ [field]: val })
  }

  // Timing a hold: tap play, hold, tap stop — the seconds are filled in
  const [holdStart, setHoldStart] = useState(() => runningHolds.get(set.id) ?? null)
  const [, setBeat] = useState(0)
  useEffect(() => {
    if (!holdStart) return
    const id = setInterval(() => setBeat(n => n + 1), 250)
    return () => clearInterval(id)
  }, [holdStart])
  const holdSecs = holdStart ? Math.max(0, Math.round((Date.now() - holdStart) / 1000)) : 0
  function toggleHold() {
    if (holdStart) {
      const secs = Math.max(0, Math.round((Date.now() - holdStart) / 1000))
      runningHolds.delete(set.id)
      setHoldStart(null)
      if (secs > 0) {
        lastParentValue.current = secs
        setText(String(secs))
        onUpdate({ durationSeconds: secs })
      }
    } else {
      const now = Date.now()
      runningHolds.set(set.id, now)
      setHoldStart(now)
    }
  }

  // Effective values (with exercise-level fallbacks)
  const effectiveType = set.weightType ?? exerciseWeightType ?? 'single'
  const effectiveWeight = set.weightKg ?? exerciseWeightKg ?? null
  // This individual SET is "bodyweight" if its type says so, or if it has no weight
  const setIsBW = effectiveType === 'bodyweight' || effectiveWeight == null
  // Weight vest is its own type: plain reps, no 1×/2× toggle
  const isVest = isVestType(effectiveType)
  const rounds = set.rounds ?? 1
  const roundsChip = showRounds || rounds > 1

  function bumpRounds(delta) {
    const next = Math.max(1, Math.min(999, rounds + delta))
    if (next !== rounds) onUpdate({ rounds: next })
  }

  const num = text.trim() === '' ? null : parseInt(text, 10)
  // What's drawn over the (transparent) input: a running hold, a time, or per-side reps
  const overlay = holdStart ? formatSeconds(holdSecs)
    : timed ? (num != null ? formatSeconds(num) : null)
    : (effectiveType === 'single' && !isVest && num != null) ? `${num}/${num}`
    : null
  // Matched or beat the grey target from the saved workout
  const beatGhost = ghostReps != null && num != null && num >= ghostReps
  const placeholder = ghostReps != null
    ? (timed ? formatSeconds(ghostReps) : String(ghostReps))
    : (timed ? 'Secs' : 'Reps')

  return (
    <div className="flex items-center gap-1.5">
      {/* Set number */}
      <span className="text-xs text-gray-600 w-5 text-right flex-shrink-0">{setNumber}</span>

      {/* Reps (or seconds) input + rounds badge inside */}
      <div className="flex-1 relative">
        <input
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          value={holdStart ? '' : text}
          readOnly={!!holdStart}
          onChange={handleChange}
          onFocus={handleFocus}
          onBlur={handleBlur}
          placeholder={holdStart ? '' : placeholder}
          className={`w-full rounded-lg bg-gray-900 border
                     ${timed ? 'pl-10' : 'pl-3'} ${roundsChip ? 'pr-10' : timed ? 'pr-10' : 'pr-3'} py-2 text-center text-base min-h-[40px] placeholder-gray-600
                     focus:outline-none focus:border-green-500 transition-colors
                     ${holdStart ? 'border-green-600' : 'border-gray-700'}
                     ${overlay ? 'text-transparent' : beatGhost ? 'text-green-400' : 'text-gray-100'}`}
        />
        {overlay && (
          <span className={`absolute inset-y-0 ${timed ? 'left-10' : 'left-3'} ${roundsChip || timed ? 'right-10' : 'right-3'} flex items-center justify-center text-base
                            pointer-events-none tabular-nums
                            ${holdStart || beatGhost ? 'text-green-400' : 'text-gray-100'}`}>
            {overlay}
          </span>
        )}
        {/* Time a hold instead of typing it */}
        {timed && (
          <button
            type="button"
            onClick={toggleHold}
            className={`absolute top-1/2 -translate-y-1/2 left-1 h-8 w-8 rounded-md flex items-center justify-center
              ${holdStart ? 'bg-green-700 text-white' : 'bg-gray-800 text-gray-400 active:text-gray-200'}`}
            aria-label={holdStart ? 'Stop timing' : 'Time this hold'}
          >
            {holdStart ? <Square size={12} fill="currentColor" /> : <Play size={13} fill="currentColor" />}
          </button>
        )}
        {/* Rounds badge */}
        {roundsChip && <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setShowRoundsPicker(v => !v) }}
          className={`absolute top-1/2 -translate-y-1/2 right-1 px-1.5 py-0.5 rounded text-[10px] font-bold transition-colors min-w-[28px]
            ${rounds > 1
              ? 'bg-green-700 text-white'
              : 'bg-gray-800 text-gray-600 active:text-gray-400'}`}
          aria-label="Set rounds"
        >
          ×{rounds}
        </button>}
        {showRoundsPicker && (
          <>
            <button
              type="button"
              onClick={() => setShowRoundsPicker(false)}
              className="fixed inset-0 z-10 bg-transparent cursor-default"
              aria-label="Close rounds picker"
            />
            <div className="absolute right-0 top-full mt-1 z-20 bg-gray-900 border border-gray-700
                            rounded-lg shadow-xl p-2 flex items-center gap-2">
              <button
                type="button"
                onClick={() => bumpRounds(-1)}
                className="h-8 w-8 rounded-md bg-gray-800 active:bg-gray-700
                           flex items-center justify-center text-gray-200"
                aria-label="Decrease rounds"
              >
                <Minus size={14} />
              </button>
              <NumberField
                value={rounds}
                min={1}
                onCommit={n => onUpdate({ rounds: n })}
                className="w-12 bg-gray-800 border border-gray-700 rounded-md
                           px-2 py-1 text-center text-sm text-gray-100
                           focus:outline-none focus:border-green-500"
              />
              <button
                type="button"
                onClick={() => bumpRounds(1)}
                className="h-8 w-8 rounded-md bg-gray-800 active:bg-gray-700
                           flex items-center justify-center text-gray-200"
                aria-label="Increase rounds"
              >
                <Plus size={14} />
              </button>
              <span className="text-[10px] text-gray-500 ml-1">rounds</span>
            </div>
          </>
        )}
      </div>

      {showWeight && (
        <WeightControls
          type={effectiveType}
          kg={effectiveWeight}
          isBW={setIsBW}
          isVest={isVest}
          toggleSpace={toggleSpace}
          onChange={onUpdate}
        />
      )}

      {/* Delete */}
      <button
        type="button"
        onClick={onDelete}
        className="p-2 text-gray-700 hover:text-red-400 active:text-red-500
                   min-h-[40px] min-w-[36px] flex items-center justify-center
                   transition-colors flex-shrink-0"
        aria-label="Delete set"
      >
        <Trash2 size={15} />
      </button>
    </div>
  )
}
