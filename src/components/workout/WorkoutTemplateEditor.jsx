import { useState, useEffect, useRef } from 'react'
import { Plus, Minus, Trash2, Layers } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { getTemplateStructure, getExerciseNames, updateWorkoutTemplate } from '../../lib/db'
import Modal from './Modal'
import ComplexPicker from './ComplexPicker'
import { SortableList, SortableItem } from './Sortable'
import { cleanExerciseName, defaultsToTimed } from '../../lib/utils'

const mainFirst = (items) => [...items.filter(i => !i.aux), ...items.filter(i => i.aux)]

// Edit a saved workout itself: its name, which exercises it has, how many sets each,
// their order, and which ones are auxiliary. Takes effect the next time the workout is
// loaded; past sessions and the day currently in the Log are left as they are.
export default function WorkoutTemplateEditor({ template, onClose, onSaved }) {
  const { user } = useAuth()
  const [name, setName] = useState(template.name)
  const [items, setItems] = useState(null)   // null while loading
  const [exerciseNames, setExerciseNames] = useState([])
  const [showComplexPicker, setShowComplexPicker] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const nextKey = useRef(0)
  const withKey = (item) => ({ ...item, key: `item-${nextKey.current++}` })

  useEffect(() => {
    if (!user) return
    let cancelled = false
    Promise.all([getTemplateStructure(user.id, template.id), getExerciseNames(user.id)])
      .then(([structure, names]) => {
        if (cancelled) return
        setItems((structure?.items ?? []).map(withKey))
        setExerciseNames(names)
      })
      .catch(e => { if (!cancelled) { setError(e.message); setItems([]) } })
    return () => { cancelled = true }
  }, [user, template.id])

  const patchItem = (key, patch) =>
    setItems(list => mainFirst(list.map(i => (i.key === key ? { ...i, ...patch } : i))))
  const removeItem = (key) => setItems(list => list.filter(i => i.key !== key))
  const addExercise = () =>
    setItems(list => mainFirst([...list, withKey({ kind: 'exercise', name: '', sets: 3, aux: false, isNew: true })]))
  const addComplex = (picked) => {
    setShowComplexPicker(false)
    if (!picked) return
    setItems(list => mainFirst([...list, withKey({
      kind: 'complex',
      aux: false,
      exercises: picked.exercises.map(e => ({ name: e.name, reps: e.reps })),
    })]))
  }
  // Dragging only reorders; main items always stay above auxiliary ones
  const reorder = (keys) => setItems(list => mainFirst(keys.map(k => list.find(i => i.key === k))))

  async function save() {
    const clean = items
      .map(({ key, isNew, ...item }) => {
        if (item.kind !== 'exercise') return item
        const name = cleanExerciseName(item.name, exerciseNames)
        // An exercise added here that's named like a plank or carry is logged in seconds
        return { ...item, name, ...(isNew && defaultsToTimed(name) ? { timed: true } : {}) }
      })
      .filter(item => item.kind === 'complex' || item.name)
    if (clean.length === 0) { setError('Add at least one exercise'); return }
    setBusy(true)
    setError(null)
    try {
      await updateWorkoutTemplate(user.id, template.id, { name, structure: { v: 1, items: clean } })
      onSaved?.()
      onClose()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Edit saved workout" onClose={onClose}>
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        <input
          type="text"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="Workout name"
          className="w-full rounded-lg bg-gray-800 border border-gray-700 px-3 py-2.5
                     text-sm text-gray-100 placeholder-gray-600
                     focus:outline-none focus:border-green-500"
        />
        <p className="text-[11px] text-gray-500">
          Applies the next time you load this workout. Past sessions and today's log don't change.
        </p>

        {items === null && (
          <div className="flex justify-center py-6">
            <div className="animate-spin h-5 w-5 rounded-full border-2 border-green-500 border-t-transparent" />
          </div>
        )}

        {items && (
          <div className="space-y-2">
            <datalist id="template-editor-exercises">
              {exerciseNames.map(n => <option key={n} value={n} />)}
            </datalist>
            <SortableList ids={items.map(i => i.key)} onReorder={reorder}>
              {items.map(item => (
                <SortableItem key={item.key} id={item.key}>
                  {handle => (
                    <div className={`flex items-center gap-1.5 bg-gray-800 rounded-xl pl-3 pr-1.5 py-1.5 border
                                     ${item.aux ? 'border-yellow-800/50' : 'border-transparent'}`}>
                      {handle}
                      {item.kind === 'exercise' ? (
                        <>
                          <input
                            type="text"
                            list="template-editor-exercises"
                            value={item.name}
                            onChange={e => patchItem(item.key, { name: e.target.value })}
                            placeholder="Exercise name…"
                            className="flex-1 min-w-0 rounded-lg bg-gray-900 border border-gray-700 px-2.5 py-2
                                       text-sm text-gray-100 placeholder-gray-600
                                       focus:outline-none focus:border-green-500"
                          />
                          <div className="flex items-center flex-shrink-0">
                            <button
                              type="button"
                              onClick={() => patchItem(item.key, { sets: Math.max(1, item.sets - 1) })}
                              className="h-8 w-7 flex items-center justify-center text-gray-400 active:text-gray-200"
                              aria-label="Fewer sets"
                            >
                              <Minus size={13} />
                            </button>
                            <span className="w-11 text-center text-xs text-gray-200 tabular-nums">
                              {item.sets} set{item.sets !== 1 ? 's' : ''}
                            </span>
                            <button
                              type="button"
                              onClick={() => patchItem(item.key, { sets: Math.min(20, item.sets + 1) })}
                              className="h-8 w-7 flex items-center justify-center text-gray-400 active:text-gray-200"
                              aria-label="More sets"
                            >
                              <Plus size={13} />
                            </button>
                          </div>
                        </>
                      ) : (
                        <p className="flex-1 min-w-0 text-xs text-gray-200 py-2 flex items-start gap-1.5">
                          <Layers size={13} className="text-purple-400 mt-0.5 flex-shrink-0" />
                          <span>{item.exercises.map(e => (e.reps != null ? `${e.name} ${e.reps}` : e.name)).join(' → ')}</span>
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() => patchItem(item.key, { aux: !item.aux })}
                        aria-pressed={item.aux}
                        className={`flex-shrink-0 text-[10px] font-semibold uppercase rounded px-1.5 py-1 border
                          ${item.aux
                            ? 'bg-yellow-900/40 text-yellow-500 border-yellow-800/60'
                            : 'text-gray-600 border-gray-700 active:text-gray-400'}`}
                      >
                        Aux
                      </button>
                      <button
                        type="button"
                        onClick={() => removeItem(item.key)}
                        className="flex-shrink-0 p-2 text-gray-600 active:text-red-400"
                        aria-label="Remove"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  )}
                </SortableItem>
              ))}
            </SortableList>

            {items.length === 0 && !error && (
              <p className="text-gray-500 text-xs text-center py-3">No exercises yet.</p>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={addExercise}
                className="flex-1 py-2.5 rounded-xl border border-dashed border-gray-700 text-gray-400 text-xs
                           font-medium active:bg-gray-800 flex items-center justify-center gap-1.5"
              >
                <Plus size={12} />
                Exercise
              </button>
              <button
                type="button"
                onClick={() => setShowComplexPicker(true)}
                className="flex-1 py-2.5 rounded-xl border border-dashed border-gray-700 text-gray-400 text-xs
                           font-medium active:bg-gray-800 flex items-center justify-center gap-1.5"
              >
                <Layers size={12} />
                Complex
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="p-4 border-t border-gray-800 space-y-2">
        {error && <p className="text-xs text-red-300">{error}</p>}
        <button
          type="button"
          disabled={busy || items === null || !name.trim()}
          onClick={save}
          className="w-full py-2.5 rounded-lg bg-green-600 text-white text-sm font-semibold
                     active:bg-green-500 disabled:opacity-50"
        >
          {busy ? 'Saving…' : 'Save changes'}
        </button>
      </div>

      {showComplexPicker && (
        <ComplexPicker
          title="Add a complex"
          onPick={addComplex}
          onClose={() => setShowComplexPicker(false)}
        />
      )}
    </Modal>
  )
}

// Shown after submitting a loaded workout whose main exercises no longer match the
// saved one: update the saved workout, save today's version under a new name, or
// leave saved workouts alone.
export function TemplateChangePrompt({ templateName, dayHasAux, defaultIncludeAux, onUpdate, onSaveNew, onDismiss }) {
  const [includeAux, setIncludeAux] = useState(defaultIncludeAux)
  const [naming, setNaming] = useState(false)
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function run(action) {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  const option = 'w-full text-left rounded-xl px-4 py-3 border disabled:opacity-50'

  return (
    <Modal title="Today's exercises changed" onClose={onDismiss}>
      <div className="p-4 space-y-3 overflow-y-auto">
        <p className="text-sm text-gray-300">
          Today's log no longer has the same exercises as “{templateName}”. Your workout is submitted either way.
        </p>

        {dayHasAux && (
          <label className="flex items-center gap-2 text-xs text-gray-300">
            <input
              type="checkbox"
              checked={includeAux}
              onChange={e => setIncludeAux(e.target.checked)}
              className="h-4 w-4 accent-green-600"
            />
            Save the auxiliary exercises with it
          </label>
        )}

        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => onUpdate(includeAux))}
          className={`${option} bg-green-700/30 border-green-700/60 active:bg-green-700/50`}
        >
          <p className="text-sm font-semibold text-gray-100">Update “{templateName}”</p>
          <p className="text-[11px] text-gray-400 mt-0.5">From now on it loads with today's exercises.</p>
        </button>

        {naming ? (
          <div className="rounded-xl px-4 py-3 border border-gray-700 bg-gray-800 space-y-2">
            <input
              type="text"
              value={newName}
              autoFocus
              onChange={e => setNewName(e.target.value)}
              placeholder="Name for the new workout"
              className="w-full rounded-lg bg-gray-900 border border-gray-700 px-3 py-2.5
                         text-sm text-gray-100 placeholder-gray-600
                         focus:outline-none focus:border-green-500"
            />
            <button
              type="button"
              disabled={busy || !newName.trim()}
              onClick={() => run(() => onSaveNew(newName, includeAux))}
              className="w-full py-2.5 rounded-lg bg-green-600 text-white text-sm font-semibold
                         active:bg-green-500 disabled:opacity-50"
            >
              Save new workout
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => setNaming(true)}
            className={`${option} bg-gray-800 border-gray-700 active:bg-gray-700`}
          >
            <p className="text-sm font-semibold text-gray-100">Save as a new workout</p>
            <p className="text-[11px] text-gray-400 mt-0.5">“{templateName}” stays as it was; today counts for the new one.</p>
          </button>
        )}

        <button
          type="button"
          disabled={busy}
          onClick={onDismiss}
          className={`${option} bg-gray-800 border-gray-700 active:bg-gray-700`}
        >
          <p className="text-sm font-semibold text-gray-100">Just this session</p>
          <p className="text-[11px] text-gray-400 mt-0.5">No saved workout changes.</p>
        </button>

        {error && <p className="text-xs text-red-300">{error}</p>}
      </div>
    </Modal>
  )
}
