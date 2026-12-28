import { useState } from 'react'
import { Clock, Plus, Send, CheckCircle, MessageSquare, Layers, Play } from 'lucide-react'
import ActionMenu from './ActionMenu'
import { StopwatchClock } from '../../hooks/useStopwatch'
import ExerciseRow from './ExerciseRow'
import ComplexRow from './ComplexRow'
import ComplexPicker from './ComplexPicker'
import WorkoutSummary from './WorkoutSummary'
import WorkoutTemplateBar from './WorkoutTemplateBar'
import DayMuscles from '../muscles/DayMuscles'
import { SortableList, SortableItem } from './Sortable'
import { nameKey, complexGhostKey } from '../../lib/workoutTemplates'
import { DIFFICULTIES, toDateStr, orderedDayItems, effectiveSetWeight } from '../../lib/utils'

const AUX_DIVIDER = 'aux-divider'

export default function DayLog({
  state,
  exerciseNames,
  onDifficultyChange,
  onDurationChange,
  onNotesChange,
  onAddExercise,
  onUpdateExercise,
  onDeleteExercise,
  onAddSet,
  onUpdateSet,
  onDeleteSet,
  onAddComplex,
  onUpdateComplex,
  onDeleteComplex,
  onAddExerciseToComplex,
  onUpdateComplexExercise,
  onUpdateComplexSet,
  onDeleteComplexExercise,
  onLoadComplexTemplate,
  templateInfo,
  onSaveTemplate,
  onLoadTemplate,
  onUnlinkTemplate,
  onTemplateEdited,
  onSubmit,
  onDeleteDay,
  onDateChange,
  onReorderItems,
  onToggleAux,
  stopwatch,            // { clock, paused, canStart, onStart, onOpen } for the session stopwatch
}) {
  const { date, difficulty, durationMinutes, notes, exercises, complexes = [], submitted } = state
  const [showComplexPicker, setShowComplexPicker] = useState(false)
  const ghosts = templateInfo?.ghosts

  const dateObj = new Date(date + 'T00:00:00')
  // "Fri 18 December": short weekday so the longest dates still fit on one line
  const dateLabel = dateObj.toLocaleDateString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'long'
  })

  const accentBorder = 'hover:border-green-600 hover:text-green-400'

  // Merged, ordered list of items (top-level exercises + complexes): main ones first,
  // then auxiliary ones below a divider. Dragging an item across the divider moves it
  // between the two groups.
  const orderedItems = orderedDayItems(exercises, complexes)
  const idOf = ({ kind, item }) => `${kind === 'exercise' ? 'ex' : 'cx'}-${item.id}`
  const mainItems = orderedItems.filter(e => !e.item.isAux)
  const auxItems = orderedItems.filter(e => e.item.isAux)
  const hasAux = auxItems.length > 0
  const sortableIds = [
    ...mainItems.map(idOf),
    ...(hasAux ? [AUX_DIVIDER, ...auxItems.map(idOf)] : []),
  ]
  const byId = new Map(orderedItems.map(e => [idOf(e), e]))

  function handleReorder(newIds) {
    const divider = newIds.indexOf(AUX_DIVIDER)
    onReorderItems(newIds
      .map((id, i) => ({ id, isAux: divider >= 0 && i > divider }))
      .filter(e => e.id !== AUX_DIVIDER)
      .map(({ id, isAux }) => ({ kind: byId.get(id).kind, id: byId.get(id).item.id, isAux })))
  }

  // Grey targets from the saved workout's past sessions, matched by exercise name +
  // occurrence (and complex structure + weights + occurrence), so reordering doesn't
  // break them. Exercise targets come per weight; ExerciseRow picks the matching ones.
  const seenEx = new Map()
  const seenCx = new Map()
  const ghostFor = ({ kind, item }) => {
    if (!ghosts) return undefined
    if (kind === 'exercise') {
      const base = nameKey(item.exerciseName)
      const n = seenEx.get(base) ?? 0
      seenEx.set(base, n + 1)
      return ghosts.exerciseSets.get(`${base}#${n}`)
    }
    const sig = complexGhostKey(item.exercises
      .filter(e => e.exerciseName && e.sets[0]?.reps != null)
      .map(e => {
        const w = effectiveSetWeight(e.weightType, e.weightKg, e.sets[0].weightType, e.sets[0].weightKg)
        return { name: e.exerciseName, weightType: w.type, weightKg: w.kg }
      }))
    const n = seenCx.get(sig) ?? 0
    seenCx.set(sig, n + 1)
    return ghosts.complexRounds.get(`${sig}#${n}`)
  }
  const ghostById = new Map(orderedItems.map(e => [idOf(e), ghostFor(e)]))

  const hasContent = exercises.length > 0 || complexes.length > 0
  const fastest = templateInfo?.fastest ?? null
  const beatFastest = fastest != null && durationMinutes > 0 && durationMinutes <= fastest

  return (
    <div className="px-4 pt-4 pb-8 space-y-4">
      {/* Date header — tappable to pick a different date */}
      <div className="flex items-center justify-between gap-2">
        <div className="relative min-w-0">
          <button
            type="button"
            onClick={() => {
              const input = document.getElementById('daylog-date-picker')
              if (input) input.showPicker?.() || input.click()
            }}
            className="text-xl font-bold text-gray-100 flex items-center gap-2 text-left whitespace-nowrap"
          >
            {dateLabel}
            <span className="text-gray-500 text-sm">▼</span>
          </button>
          <input
            id="daylog-date-picker"
            type="date"
            value={date}
            max={toDateStr(new Date())}
            onChange={e => {
              if (e.target.value && onDateChange) onDateChange(e.target.value)
            }}
            className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
          />
        </div>
        <div className="flex items-center gap-1 flex-shrink-0 -mr-2">
          {submitted && (
            <span className="flex items-center gap-1 text-xs text-green-400 bg-green-400/10 rounded-full px-2.5 py-1">
              <CheckCircle size={12} />
              Submitted
            </span>
          )}
          {/* Rare, destructive: kept out of the way of the Submit button */}
          {state.dayId && (
            <ActionMenu
              label="Day options"
              items={[{
                label: 'Delete this day',
                danger: true,
                onClick: () => {
                  if (window.confirm(`Delete everything logged for ${dateLabel}? This can't be undone.`)) onDeleteDay()
                },
              }]}
            />
          )}
        </div>
      </div>

      {/* Saved workouts: load one, save this day, or show which one you're chasing */}
      <WorkoutTemplateBar
        templateId={state.templateId}
        templateInfo={templateInfo}
        hasContent={hasContent}
        hasAux={hasAux}
        onSave={onSaveTemplate}
        onLoad={onLoadTemplate}
        onUnlink={onUnlinkTemplate}
        onEdited={onTemplateEdited}
      />

      {/* Exercise + Complex list */}
      <div className="space-y-3">
        <SortableList ids={sortableIds} onReorder={handleReorder}>
          {sortableIds.map(id => {
            if (id === AUX_DIVIDER) {
              return (
                <SortableItem key={id} id={id} fixed>
                  {() => (
                    <div className="flex items-center gap-2 py-1">
                      <span className="text-[10px] text-yellow-600 uppercase tracking-wider font-semibold">
                        Auxiliary
                      </span>
                      <span className="flex-1 h-px bg-yellow-700/50" />
                    </div>
                  )}
                </SortableItem>
              )
            }
            const { kind, item } = byId.get(id)
            const showHandle = orderedItems.length > 1
            return (
              <SortableItem key={id} id={id}>
                {handle => kind === 'exercise' ? (
                  <ExerciseRow
                    exercise={item}
                    exerciseNames={exerciseNames}
                    dayId={state.dayId}
                    ghostByWeight={ghostById.get(id)}
                    dragHandle={showHandle ? handle : null}
                    onUpdate={patch => onUpdateExercise(item.id, patch)}
                    onDelete={() => onDeleteExercise(item.id)}
                    onAddSet={options => onAddSet(item.id, options)}
                    onToggleAux={() => onToggleAux('exercise', item.id)}
                    onUpdateSet={(setId, patch) => onUpdateSet(item.id, setId, patch)}
                    onDeleteSet={setId => onDeleteSet(item.id, setId)}
                  />
                ) : (
                  <ComplexRow
                    complex={item}
                    exerciseNames={exerciseNames}
                    ghostRounds={ghostById.get(id)}
                    dragHandle={showHandle ? handle : null}
                    onUpdate={patch => onUpdateComplex(item.id, patch)}
                    onDelete={() => onDeleteComplex(item.id)}
                    onAddExercise={() => onAddExerciseToComplex(item.id)}
                    onUpdateExercise={(exId, patch) => onUpdateComplexExercise(item.id, exId, patch)}
                    onUpdateSet={(exId, patch) => onUpdateComplexSet(item.id, exId, patch)}
                    onDeleteExercise={exId => onDeleteComplexExercise(item.id, exId)}
                    onLoadTemplate={template => onLoadComplexTemplate(item.id, template)}
                  />
                )}
              </SortableItem>
            )
          })}
        </SortableList>

        {/* Add buttons row */}
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => onAddExercise()}
            className={`flex-1 py-4 rounded-2xl border-2 border-dashed border-gray-700
                       text-gray-500 text-sm font-medium
                       ${accentBorder}
                       active:opacity-80
                       transition-colors flex items-center justify-center gap-2`}
          >
            <Plus size={16} />
            Add Exercise
          </button>
          <button
            type="button"
            onClick={() => setShowComplexPicker(true)}
            className={`flex-1 py-4 rounded-2xl border-2 border-dashed border-gray-700
                       text-gray-500 text-sm font-medium
                       ${accentBorder}
                       active:opacity-80
                       transition-colors flex items-center justify-center gap-2`}
          >
            <Layers size={16} />
            Add Complex
          </button>
        </div>

        {/* Extras on top of the main workout; they sit below the Auxiliary line */}
        {hasContent && (
          <button
            type="button"
            onClick={() => onAddExercise({ aux: true })}
            className="w-full py-2.5 rounded-xl border border-dashed border-yellow-800/50
                       text-yellow-600 text-xs font-medium
                       active:bg-yellow-950/30 transition-colors
                       flex items-center justify-center gap-2"
          >
            <Plus size={12} />
            Auxiliary exercise
          </button>
        )}

        {showComplexPicker && (
          <ComplexPicker
            title="Add a complex"
            allowEmpty
            onPick={template => {
              setShowComplexPicker(false)
              onAddComplex(template)
            }}
            onClose={() => setShowComplexPicker(false)}
          />
        )}
      </div>

      {/* What the routine hits, while building it (after submitting it's in the summary) */}
      {hasContent && !submitted && (
        <DayMuscles exercises={exercises} complexes={complexes} planned collapsible />
      )}

      {/* Duration — at the bottom */}
      <div className="pt-2">
        <div className="flex items-center justify-between mb-1.5">
          <label className="block text-xs text-gray-500 uppercase tracking-wider">
            <Clock size={10} className="inline mr-1" />
            Session duration
          </label>
          {/* Time the session instead of typing it; Submit stops a running stopwatch */}
          {stopwatch?.clock ? (
            <button
              type="button"
              onClick={stopwatch.onOpen}
              className={`text-xs font-semibold tabular-nums
                ${stopwatch.paused ? 'text-gray-400 active:text-gray-200' : 'text-green-400 active:text-green-300'}`}
            >
              {stopwatch.paused ? 'Stopwatch paused' : 'Stopwatch'} <StopwatchClock clock={stopwatch.clock} />
            </button>
          ) : stopwatch?.canStart ? (
            <button
              type="button"
              onClick={stopwatch.onStart}
              className="text-xs text-gray-400 flex items-center gap-1 active:text-gray-200"
            >
              <Play size={9} fill="currentColor" />
              Start stopwatch
            </button>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <input
            type="number"
            inputMode="numeric"
            value={durationMinutes ?? ''}
            onChange={e => onDurationChange(e.target.value === '' ? null : Number(e.target.value))}
            placeholder={fastest != null ? String(fastest) : ''}
            className={`w-24 rounded-xl bg-gray-800 border border-gray-700
                       px-4 py-3 text-xl text-center min-h-[52px] placeholder-gray-600
                       focus:outline-none focus:border-green-500
                       ${beatFastest ? 'text-green-400' : 'text-gray-100'}`}
          />
          <span className="text-gray-500 text-sm">minutes</span>
          {/* Quickest past session of the loaded workout: the time to beat */}
          {fastest != null && (
            <span className={`ml-auto text-xs ${beatFastest ? 'text-green-400' : 'text-gray-600'}`}>
              best {fastest} min
            </span>
          )}
        </div>
      </div>

      {/* Workout notes */}
      <div className="pt-1">
        <label className="block text-xs text-gray-500 uppercase tracking-wider mb-1.5">
          <MessageSquare size={10} className="inline mr-1" />
          Notes
        </label>
        <textarea
          value={notes ?? ''}
          onChange={e => onNotesChange(e.target.value)}
          placeholder="How did it go? Any observations..."
          rows={2}
          className="w-full rounded-xl bg-gray-800 border border-gray-700
                     px-4 py-3 text-sm text-gray-100 placeholder-gray-600
                     focus:outline-none focus:border-green-500 resize-none"
        />
      </div>

      {/* Difficulty — rated at the end, colours the heatmap */}
      <div className="pt-1">
        <p className="text-xs text-gray-500 uppercase tracking-wider mb-1.5">How hard was it?</p>
        <div className="grid grid-cols-4 gap-2">
          {DIFFICULTIES.map(d => {
            const selected = difficulty === d.value
            return (
              <button
                key={d.value}
                type="button"
                onClick={() => onDifficultyChange(d.value)}
                aria-pressed={selected}
                className={`py-3 rounded-xl text-sm font-medium border transition-colors
                  ${selected
                    ? `${d.bg} ${d.onBg} border-transparent`
                    : 'bg-gray-800 text-gray-400 border-gray-700 active:bg-gray-700'}`}
              >
                <span className="flex items-center justify-center gap-1.5">
                  {!selected && <span className={`h-2 w-2 rounded-full ${d.bg}`} />}
                  {d.label}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Submit */}
      <div className="pt-2 space-y-3">
        {!submitted && (
          <button
            type="button"
            onClick={onSubmit}
            className="w-full py-4 rounded-2xl bg-green-600 text-white font-semibold text-base
                       flex items-center justify-center gap-2
                       active:opacity-80 transition-all"
          >
            <Send size={16} />
            Submit Workout
          </button>
        )}

        {submitted && (
          <button
            type="button"
            onClick={onSubmit}
            className="w-full py-3 rounded-2xl bg-gray-800 border border-gray-700
                       text-gray-300 font-medium text-sm
                       flex items-center justify-center gap-2
                       active:bg-gray-700 transition-colors"
          >
            <Send size={14} />
            Update Submission
          </button>
        )}
      </div>

      {/* Post-submission summary */}
      {submitted && hasContent && (
        <WorkoutSummary
          exercises={exercises}
          complexes={complexes}
          durationMinutes={durationMinutes}
          templateInfo={templateInfo}
        />
      )}
    </div>
  )
}
