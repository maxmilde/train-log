import { useNavigate } from 'react-router-dom'
import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react'
import { ChevronLeft, Play, Pause, Timer as TimerIcon } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import {
  getDayFull,
  upsertDay,
  deleteDay,
  upsertExercise,
  deleteExercise,
  upsertSet,
  deleteSet,
  deleteEmptySetsForDay,
  upsertComplex,
  deleteComplex,
  saveItemOrder,
  applyComplexTemplate,
  getExerciseNames,
  getWorkoutTemplates,
  getTemplateSessions,
  saveDayAsTemplate,
  updateWorkoutTemplate,
  unlinkDayTemplate,
  loadTemplateIntoDay,
  isMissingColumn,
} from '../lib/db'
import {
  toDateStr, defaultsToBodyweight, defaultsToTimed, dayDifficulty, orderedDayItems, newId,
} from '../lib/utils'
import { persist as queueSave, pendingCount, subscribePending } from '../lib/saveQueue'
import { useStopwatch, StopwatchClock } from '../hooks/useStopwatch'
import Modal from '../components/workout/Modal'
import {
  buildGhosts, bestExerciseTotals, fastestDuration, nameKey,
  structureFromState, structureFromSessions, mainFingerprint, hasAux,
} from '../lib/workoutTemplates'
import DayLog from '../components/workout/DayLog'
import { TemplateChangePrompt } from '../components/workout/WorkoutTemplateEditor'
import MuscleEditor from '../components/muscles/MuscleEditor'
import { useMuscles } from '../context/MuscleContext'

// Where each day's Log was scrolled to, so switching tabs and coming back lands on the
// same spot. Kept in memory while the app is open, and in sessionStorage in case the
// phone reloads the page in the background.
const scrollMemory = new Map()
const scrollKey = (date) => `log-scroll:${date}`
function rememberedScroll(date) {
  if (scrollMemory.has(date)) return scrollMemory.get(date)
  try { return Number(sessionStorage.getItem(scrollKey(date))) || 0 } catch { return 0 }
}
function storeScroll(date) {
  try { sessionStorage.setItem(scrollKey(date), String(scrollMemory.get(date) ?? 0)) } catch { /* private mode */ }
}

function normDay(day) {
  const complexes = (day.complexes ?? []).map(normComplex)
  // Attach exercises to their complexes; standalone go into top-level list
  const complexMap = new Map(complexes.map(c => [c.id, c]))
  const topLevelExercises = []
  for (const ex of day.exercises ?? []) {
    const nex = normExercise(ex)
    if (ex.complex_id && complexMap.has(ex.complex_id)) {
      complexMap.get(ex.complex_id).exercises.push(nex)
    } else {
      topLevelExercises.push(nex)
    }
  }
  // Sort complex exercises by their display_order
  for (const c of complexes) {
    c.exercises.sort((a, b) => a.displayOrder - b.displayOrder)
  }
  return {
    dayId:           day.id,
    date:            day.date,
    // Workout is the only day type now; difficulty replaced Active Rest
    dayType:         'workout',
    difficulty:      dayDifficulty(day),
    durationMinutes: day.duration_minutes ?? null,
    notes:           day.notes ?? '',
    submitted:       day.submitted ?? false,
    templateId:      day.template_id ?? null,
    exercises: topLevelExercises,
    complexes,
  }
}

const emptyDay = (date) => ({
  dayId: null, date, dayType: 'workout', difficulty: null, durationMinutes: null, notes: '',
  submitted: false, templateId: null, exercises: [], complexes: [],
})

function normExercise(ex) {
  return {
    id:           ex.id,
    exerciseName: ex.exercise_name ?? '',
    // Bodyweight exercises keep a null weight; weighted ones fall back to the 24kg default
    weightKg:     ex.weight_type === 'bodyweight' ? null : (ex.weight_kg ?? 24),
    weightType:   ex.weight_type ?? 'single',
    displayOrder: ex.display_order ?? 0,
    isAux:        ex.is_auxiliary ?? false,
    isTimed:      ex.is_timed ?? false,   // logged in seconds (plank, carry) instead of reps
    complexId:    ex.complex_id ?? null,
    sets: (ex.exercise_sets ?? [])
      .sort((a, b) => a.set_number - b.set_number)
      .map(s => ({
        id:         s.id,
        setNumber:  s.set_number,
        reps:       s.reps ?? null,
        durationSeconds: s.duration_seconds ?? null,
        weightKg:   s.weight_kg ?? null,
        weightType: s.weight_type ?? null,
        rounds:     s.rounds ?? 1,
      })),
  }
}

// A set still carrying the untouched 24kg single default (or no weight at all)
// is safe to flip to bodyweight when the exercise is named pullups/pushups/crunches.
function hasDefaultWeight(set) {
  const kg = set.weightKg
  const type = set.weightType
  return (kg == null && type == null) || (kg === 24 && (type == null || type === 'single'))
}

function normComplex(c) {
  return {
    id:           c.id,
    rounds:       c.rounds ?? 0,
    displayOrder: c.display_order ?? 0,
    isAux:        c.is_auxiliary ?? false,
    exercises:    [],  // populated by normDay
  }
}

// One day's Log. The route gives each date its own instance (keyed by date), so `date`
// never changes during its life.
export default function WorkoutDayPage({ date, fromDashboard = false }) {
  const { user }            = useAuth()
  const navigate            = useNavigate()

  const [state, setState]           = useState(null)
  const [exerciseNames, setNames]   = useState([])
  const [loading, setLoading]       = useState(true)
  const [loadError, setLoadError]   = useState(false)
  const [saving, setSaving]         = useState(false)
  // Saved-workout context for this day:
  // { id, name, sessions, structure, ghosts, bestTotals, fastest } or null
  const [templateInfo, setTemplateInfo] = useState(null)
  const [templateVersion, setTemplateVersion] = useState(0)   // bumped when the saved workout is edited
  // After a submit whose exercises differ from the saved workout: { structure } to offer
  const [templatePrompt, setTemplatePrompt] = useState(null)
  const dismissedPromptRef = useRef(null)   // fingerprint already answered "just this session"

  // Naming an exercise the app has no muscles for opens the muscle picker.
  // "Later" is remembered for this visit so it doesn't ask again mid-workout.
  const { lookup, loaded: musclesLoaded } = useMuscles()
  const [classifyName, setClassifyName] = useState(null)
  const skippedRef = useRef(new Set())
  const askMuscles = useCallback((name) => {
    const trimmed = name?.trim()
    if (!trimmed || !musclesLoaded || lookup(trimmed)) return
    if (skippedRef.current.has(nameKey(trimmed))) return
    setClassifyName(trimmed)
  }, [lookup, musclesLoaded])

  // Load (or reload) the day from the database
  const loadDay = useCallback(async () => {
    if (!user) return
    try {
      const [day, names] = await Promise.all([
        getDayFull(user.id, date),
        // The name suggestions are a nicety: the day still opens without them
        getExerciseNames(user.id).catch(err => { console.error('Exercise names:', err); return null }),
      ])
      if (names) setNames(names)
      setState(day ? normDay(day) : emptyDay(date))
      setLoadError(false)
    } catch (err) {
      console.error('WorkoutDay load error:', err)
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [user, date])

  useEffect(() => { loadDay() }, [loadDay])

  // When the day is linked to a saved workout, fetch its past sessions for the grey
  // target reps (each exercise's best session) and the end-of-workout comparison.
  const templateId = state?.templateId ?? null
  const dayId = state?.dayId ?? null
  useEffect(() => {
    if (!user || !templateId) { setTemplateInfo(null); return }
    let cancelled = false
    Promise.all([
      getWorkoutTemplates(user.id),
      getTemplateSessions(user.id, templateId, dayId),
    ]).then(([templates, sessions]) => {
      if (cancelled) return
      const template = templates.find(t => t.id === templateId)
      setTemplateInfo({
        id: templateId,
        name: template?.name ?? 'Saved workout',
        sessions: sessions.length,
        // Saved workouts from before structures were stored fall back to their sessions
        structure: template?.structure ?? structureFromSessions(sessions),
        ghosts: buildGhosts(sessions),
        bestTotals: bestExerciseTotals(sessions),
        fastest: fastestDuration(sessions),
      })
    }).catch(err => console.error('Template info:', err))
    return () => { cancelled = true }
  }, [user, templateId, dayId, templateVersion])

  // Restore the scroll position once the day is on screen, and keep tracking it
  const scrollRef = useRef(null)
  useLayoutEffect(() => {
    if (loading || !scrollRef.current) return
    scrollRef.current.scrollTop = rememberedScroll(date)
  }, [loading, date])
  useEffect(() => {
    const flush = () => storeScroll(date)
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', flush)
      flush()
    }
  }, [date])

  // Ensure the day row exists in DB; returns dayId
  const ensureDay = useCallback(async (currentState) => {
    const day = await upsertDay(user.id, {
      date: currentState.date,
      day_type: currentState.dayType,
      duration_minutes: currentState.durationMinutes,
    })
    return day.id
  }, [user])

  // ── SAVING ──────────────────────────────────────────────────────────────────
  // Edits show on screen immediately and save in the background through the shared
  // queue (lib/saveQueue), which keeps and retries whatever fails, on every screen.
  const persist = useCallback((key, save) => queueSave(key, save), [])
  const [actionError, setActionError] = useState(null)

  // Opened while older edits were still waiting to be saved? Then what was just loaded
  // doesn't include them yet: load again once they're through.
  const loadedWhilePending = useRef(pendingCount() > 0)
  useEffect(() => subscribePending(count => {
    if (count === 0 && loadedWhilePending.current) {
      loadedWhilePending.current = false
      loadDay()
    }
  }), [loadDay])

  // Actions that didn't happen at all (nothing changed on screen), so there's nothing to retry
  const reportFailure = useCallback((message, e) => {
    console.error(message, e)
    setActionError(`${message}. Check your connection and try again.`)
  }, [])

  // A slow connection invites a second tap: each "add" runs once at a time
  const busyRef = useRef(new Set())
  const once = useCallback(async (key, action) => {
    if (busyRef.current.has(key)) return
    busyRef.current.add(key)
    try { await action() } finally { busyRef.current.delete(key) }
  }, [])

  // Ids deleted on this visit. A field that loses focus as its row disappears still
  // reports its last value; saving that would bring the deleted row back.
  const deletedRef = useRef(new Set())

  // ── HANDLERS ────────────────────────────────────────────────────────────────

  // Difficulty (1–4) saves immediately, so it can be set before or after submitting.
  // Tapping the selected level again clears it.
  const handleDifficultyChange = useCallback(async (value) => {
    const next = state.difficulty === value ? null : value
    setState(prev => ({ ...prev, difficulty: next }))
    setSaving(true)
    await persist(`difficulty:${date}`, async () => {
      const day = await upsertDay(user.id, {
        date,
        day_type: 'workout',
        duration_minutes: state.durationMinutes ?? null,
        difficulty: next,
      })
      if (!state.dayId) setState(prev => ({ ...prev, dayId: day.id }))
    })
    setSaving(false)
  }, [user, date, state, persist])

  // Keep latest state available to async closures (debounced save, visibilitychange)
  const stateRef = useRef(null)
  stateRef.current = state

  // Save the day's own fields (duration, notes), creating the day row if needed
  const persistDayMeta = useCallback(async () => {
    const st = stateRef.current
    if (!user || !st) return
    await persist(`day:${date}`, async () => {
      const day = await upsertDay(user.id, {
        date: st.date,
        day_type: st.dayType,
        duration_minutes: st.durationMinutes,
        notes: st.notes || null,
      })
      if (!st.dayId) setState(prev => (prev && !prev.dayId ? { ...prev, dayId: day.id } : prev))
    })
  }, [user, date, persist])

  // Duration and notes: shown at once, saved after ~800ms without typing
  const metaTimerRef = useRef(null)
  const scheduleDayMetaSave = useCallback(() => {
    if (metaTimerRef.current) clearTimeout(metaTimerRef.current)
    metaTimerRef.current = setTimeout(() => {
      metaTimerRef.current = null
      persistDayMeta()
    }, 800)
  }, [persistDayMeta])

  const handleDurationChange = useCallback((durationMinutes) => {
    setState(prev => ({ ...prev, durationMinutes }))
    scheduleDayMetaSave()
  }, [scheduleDayMetaSave])

  const handleNotesChange = useCallback((notes) => {
    setState(prev => ({ ...prev, notes }))
    scheduleDayMetaSave()
  }, [scheduleDayMetaSave])

  // Flush a waiting save when the app is backgrounded or the page is left
  useEffect(() => {
    const flush = () => {
      if (metaTimerRef.current) {
        clearTimeout(metaTimerRef.current)
        metaTimerRef.current = null
        persistDayMeta()
      }
    }
    document.addEventListener('visibilitychange', flush)
    return () => {
      document.removeEventListener('visibilitychange', flush)
      flush()
    }
  }, [persistDayMeta])

  // ── STOPWATCH ───────────────────────────────────────────────────────────────
  // Times the session and fills in the duration when stopped (Submit stops it too)
  const stopwatch = useStopwatch(date)
  const stopwatchRef = useRef(stopwatch)
  stopwatchRef.current = stopwatch
  const [showStopwatch, setShowStopwatch] = useState(false)
  const stopStopwatch = useCallback(() => {
    const minutes = stopwatch.stop()
    setShowStopwatch(false)
    if (minutes != null) handleDurationChange(minutes)
  }, [stopwatch.stop, handleDurationChange])

  // Shared: what displayOrder should a new top-level item (exercise or complex) get?
  const nextItemOrder = (st) => {
    const mx = (st.exercises ?? []).reduce((m, e) => Math.max(m, e.displayOrder ?? 0), -1)
    const mc = (st.complexes ?? []).reduce((m, c) => Math.max(m, c.displayOrder ?? 0), -1)
    return Math.max(mx, mc) + 1
  }

  // A drag ended: `list` is every top-level item in its new order, each flagged main or
  // auxiliary by which side of the Auxiliary line it was dropped on.
  const handleReorderItems = useCallback(async (list) => {
    const placed = new Map(list.map((e, i) => [`${e.kind}:${e.id}`, { displayOrder: i, isAux: e.isAux }]))
    const place = (kind, item) => placed.get(`${kind}:${item.id}`)
    // The auxiliary column is only written when something is, or was, auxiliary
    const withAux = list.some(e => e.isAux) ||
      orderedDayItems(state.exercises, state.complexes).some(e => e.item.isAux)

    setState(prev => ({
      ...prev,
      exercises: prev.exercises.map(ex => ({ ...ex, ...place('exercise', ex) })),
      complexes: prev.complexes.map(cx => ({ ...cx, ...place('complex', cx) })),
    }))

    // Every position is written each time, so a retry after a failed save can't leave
    // an older order half-applied
    await persist(`order:${date}`, () => saveItemOrder(
      list.map((e, i) => ({ kind: e.kind, id: e.id, displayOrder: i, isAux: e.isAux })),
      withAux,
    ))
  }, [state, persist])

  // Move one item between the main workout and the auxiliary section (it lands at the
  // end of the section it moves to)
  const handleToggleAux = useCallback((kind, id) => {
    const items = orderedDayItems(state.exercises, state.complexes)
      .map(({ kind: k, item }) => ({ kind: k, id: item.id, isAux: !!item.isAux }))
    const moved = items.find(e => e.kind === kind && e.id === id)
    if (!moved) return
    const rest = items.filter(e => e !== moved)
    const target = { ...moved, isAux: !moved.isAux }
    handleReorderItems([
      ...rest.filter(e => !e.isAux),
      ...(target.isAux ? [] : [target]),
      ...rest.filter(e => e.isAux),
      ...(target.isAux ? [target] : []),
    ])
  }, [state, handleReorderItems])

  // A new main item belongs above the auxiliary ones, but gets the highest order number.
  // Renumber so the stored order (which the Feed and copies follow) matches the screen.
  const keepMainAboveAux = useCallback((exercises, complexes) => {
    const items = orderedDayItems(exercises, complexes)
    if (!items.some(e => e.item.isAux)) return
    handleReorderItems(items.map(({ kind, item }) => ({ kind, id: item.id, isAux: !!item.isAux })))
  }, [handleReorderItems])

  // `aux` adds it below the Auxiliary line instead of to the main workout
  const handleAddExercise = useCallback(({ aux = false } = {}) => once('add-exercise', async () => {
    try {
      setSaving(true)
      const currentState = state
      const dayId = currentState.dayId ?? await ensureDay(currentState)

      const ex = await upsertExercise(user.id, dayId, {
        exercise_name: '',
        weight_kg: 24,
        weight_type: 'single',
        display_order: nextItemOrder(currentState),
        // Only sent when set, so adding a normal exercise never depends on that column
        ...(aux ? { is_auxiliary: true } : {}),
      })

      // Auto-create the first empty set so the user can start logging immediately
      const firstSet = await upsertSet(user.id, ex.id, {
        set_number: 1,
        reps: null,
        weight_kg: 24,
        weight_type: 'single',
        rounds: 1,
      })

      const added = normExercise({ ...ex, exercise_sets: [firstSet] })
      setState(prev => ({
        ...prev,
        dayId,
        exercises: [...prev.exercises, added],
      }))
      if (!aux) keepMainAboveAux([...currentState.exercises, added], currentState.complexes)

      // Refresh exercise names
      getExerciseNames(user.id).then(setNames)
    } catch (e) { reportFailure("Couldn't add the exercise", e) }
    finally { setSaving(false) }
  }), [user, state, ensureDay, reportFailure, keepMainAboveAux, once])

  const handleUpdateExercise = useCallback(async (exerciseId, patch) => {
    if (deletedRef.current.has(exerciseId)) return
    const ex = state.exercises.find(e => e.id === exerciseId)
    if (!ex) return

    let fullPatch = patch
    let bwSetIds = []
    if ('exerciseName' in patch) {
      // Naming it pullups/pushups/crunches switches the exercise and its
      // untouched sets to bodyweight. Sets you've already set a weight on are left alone.
      if (defaultsToBodyweight(patch.exerciseName) && ex.weightType !== 'bodyweight') {
        fullPatch = { ...fullPatch, weightType: 'bodyweight', weightKg: null }
        bwSetIds = ex.sets.filter(hasDefaultWeight).map(s => s.id)
      }
      // Naming it a plank, hang or carry switches it to seconds, unless reps are logged
      if (defaultsToTimed(patch.exerciseName) && !ex.isTimed && !ex.sets.some(s => s.reps != null)) {
        fullPatch = { ...fullPatch, isTimed: true }
      }
      askMuscles(patch.exerciseName)
    }

    // Optimistic update
    setState(prev => ({
      ...prev,
      exercises: prev.exercises.map(e =>
        e.id === exerciseId
          ? {
              ...e,
              ...fullPatch,
              sets: e.sets.map(s => bwSetIds.includes(s.id)
                ? { ...s, weightKg: null, weightType: 'bodyweight' }
                : s),
            }
          : e
      ),
    }))

    const dbFields = ['exerciseName', 'weightKg', 'weightType', 'isTimed']
    if (!dbFields.some(f => f in fullPatch)) return
    const timedChanged = 'isTimed' in fullPatch

    await persist(`exercise:${exerciseId}`, async () => {
      const merged = { ...ex, ...fullPatch }
      const row = {
        id:            exerciseId,
        exercise_name: merged.exerciseName,
        weight_kg:     merged.weightKg,
        weight_type:   merged.weightType,
        display_order: merged.displayOrder,
      }
      try {
        // The timed flag is only sent when it's what changed
        await upsertExercise(user.id, state.dayId, timedChanged ? { ...row, is_timed: !!merged.isTimed } : row)
      } catch (e) {
        if (!timedChanged || !isMissingColumn(e)) throw e
        // The database has no column for timed exercises yet: save the rest, switch back
        await upsertExercise(user.id, state.dayId, row)
        setState(prev => ({
          ...prev,
          exercises: prev.exercises.map(x => (x.id === exerciseId ? { ...x, isTimed: false } : x)),
        }))
        setActionError('Timed exercises need a one-time database update: run the last lines of supabase-schema.sql in Supabase.')
      }
      await Promise.all(ex.sets
        .filter(s => bwSetIds.includes(s.id))
        .map(s => upsertSet(user.id, exerciseId, {
          id:          s.id,
          set_number:  s.setNumber,
          reps:        s.reps,
          weight_kg:   null,
          weight_type: 'bodyweight',
          rounds:      s.rounds ?? 1,
        })))
      if ('exerciseName' in patch) {
        getExerciseNames(user.id).then(setNames).catch(console.error)
      }
    })
  }, [user, state, persist, askMuscles])

  const handleDeleteExercise = useCallback(async (exerciseId) => {
    deletedRef.current.add(exerciseId)
    setState(prev => ({
      ...prev,
      exercises: prev.exercises.filter(ex => ex.id !== exerciseId),
    }))
    await persist(`exercise:${exerciseId}`, async () => {
      await deleteExercise(exerciseId)
    })
  }, [persist])

  // ── COMPLEX HANDLERS ─────────────────────────────────────────────────────────

  // Add a new complex to the day, optionally pre-filled from a complex you've done before
  const handleAddComplex = useCallback((template = null) => once('add-complex', async () => {
    try {
      setSaving(true)
      const currentState = state
      const dayId = currentState.dayId ?? await ensureDay(currentState)
      const cx = await upsertComplex(user.id, dayId, {
        rounds: 0,  // starts at 0 — user increments as they complete rounds
        display_order: nextItemOrder(currentState),
      })
      const newComplex = normComplex(cx)
      if (template) {
        const result = await applyComplexTemplate(user.id, cx.id, dayId, template)
        newComplex.exercises = result.exercises.map(({ exercise, set }) =>
          normExercise({ ...exercise, exercise_sets: [set] })
        )
      }
      setState(prev => ({
        ...prev,
        dayId,
        complexes: [...prev.complexes, newComplex],
      }))
      keepMainAboveAux(currentState.exercises, [...currentState.complexes, newComplex])
    } catch (e) { reportFailure("Couldn't add the complex", e) }
    finally { setSaving(false) }
  }), [user, state, ensureDay, reportFailure, keepMainAboveAux, once])

  // Update a complex (usually just the rounds count)
  const handleUpdateComplex = useCallback(async (complexId, patch) => {
    setState(prev => ({
      ...prev,
      complexes: prev.complexes.map(c =>
        c.id === complexId ? { ...c, ...patch } : c
      ),
    }))
    await persist(`complex:${complexId}`, async () => {
      const cx = state.complexes.find(c => c.id === complexId)
      if (!cx) return
      const merged = { ...cx, ...patch }
      await upsertComplex(user.id, state.dayId, {
        id: complexId,
        rounds: merged.rounds,
        display_order: merged.displayOrder,
      })
    })
  }, [user, state, persist])

  const handleDeleteComplex = useCallback(async (complexId) => {
    setState(prev => ({
      ...prev,
      complexes: prev.complexes.filter(c => c.id !== complexId),
    }))
    await persist(`complex:${complexId}`, async () => {
      await deleteComplex(complexId)
    })
  }, [persist])

  // Add an exercise inside a specific complex — creates the exercise AND one implicit set
  const handleAddExerciseToComplex = useCallback((complexId) => once(`add-to-complex:${complexId}`, async () => {
    try {
      setSaving(true)
      const cx = state.complexes.find(c => c.id === complexId)
      if (!cx) return
      const dayId = state.dayId
      const order = cx.exercises.length
      const ex = await upsertExercise(user.id, dayId, {
        exercise_name: '',
        weight_kg: 24,
        weight_type: 'single',
        display_order: order,
        complex_id: complexId,
      })
      // Create the one implicit set
      const s = await upsertSet(user.id, ex.id, {
        set_number: 1,
        reps: null,
        weight_kg: 24,
        weight_type: 'single',
        rounds: 1,
      })
      const nex = normExercise({ ...ex, exercise_sets: [s] })
      setState(prev => ({
        ...prev,
        complexes: prev.complexes.map(c =>
          c.id === complexId ? { ...c, exercises: [...c.exercises, nex] } : c
        ),
      }))
      getExerciseNames(user.id).then(setNames).catch(console.error)
    } catch (e) { reportFailure("Couldn't add the exercise", e) }
    finally { setSaving(false) }
  }), [user, state, reportFailure, once])

  // Update an exercise inside a complex (name, weight, type, or its one set's reps/rounds)
  const handleUpdateComplexExercise = useCallback(async (complexId, exerciseId, patch) => {
    if (deletedRef.current.has(exerciseId)) return
    const cx = state.complexes.find(c => c.id === complexId)
    const ex = cx?.exercises.find(e => e.id === exerciseId)
    if (!ex) return

    // Same bodyweight default as standalone exercises, applied to the complex row's one set
    let fullPatch = patch
    let flipSet = null
    if ('exerciseName' in patch && defaultsToBodyweight(patch.exerciseName) && ex.weightType !== 'bodyweight') {
      fullPatch = { ...patch, weightType: 'bodyweight', weightKg: null }
      if (ex.sets[0] && hasDefaultWeight(ex.sets[0])) flipSet = ex.sets[0]
    }

    if ('exerciseName' in patch) askMuscles(patch.exerciseName)

    // Optimistic
    setState(prev => ({
      ...prev,
      complexes: prev.complexes.map(c =>
        c.id === complexId
          ? {
              ...c,
              exercises: c.exercises.map(e =>
                e.id === exerciseId
                  ? {
                      ...e,
                      ...fullPatch,
                      sets: e.sets.map(s => flipSet && s.id === flipSet.id
                        ? { ...s, weightKg: null, weightType: 'bodyweight' }
                        : s),
                    }
                  : e
              ),
            }
          : c
      ),
    }))
    const dbFields = ['exerciseName', 'weightKg', 'weightType']
    if (!dbFields.some(f => f in fullPatch)) return
    await persist(`exercise:${exerciseId}`, async () => {
      const merged = { ...ex, ...fullPatch }
      await upsertExercise(user.id, state.dayId, {
        id:            exerciseId,
        exercise_name: merged.exerciseName,
        weight_kg:     merged.weightKg,
        weight_type:   merged.weightType,
        display_order: merged.displayOrder,
        complex_id:    complexId,
      })
      if (flipSet) {
        await upsertSet(user.id, exerciseId, {
          id:          flipSet.id,
          set_number:  flipSet.setNumber ?? 1,
          reps:        flipSet.reps,
          weight_kg:   null,
          weight_type: 'bodyweight',
          rounds:      flipSet.rounds ?? 1,
        })
      }
      if ('exerciseName' in patch) {
        getExerciseNames(user.id).then(setNames)
      }
    })
  }, [user, state, persist, askMuscles])

  // Update the single set inside a complex-exercise (reps or weight/type)
  const handleUpdateComplexSet = useCallback(async (complexId, exerciseId, patch) => {
    if (deletedRef.current.has(exerciseId)) return
    const cx = state.complexes.find(c => c.id === complexId)
    const ex = cx?.exercises.find(e => e.id === exerciseId)
    if (!ex) return
    // Its one set can be gone (an empty one is removed on Submit): make it again
    const set = ex.sets[0] ?? {
      id: newId(),
      setNumber: 1,
      reps: null,
      durationSeconds: null,
      weightKg: ex.weightType === 'bodyweight' ? null : ex.weightKg,
      weightType: ex.weightType,
      rounds: 1,
    }
    const merged = { ...set, ...patch }

    setState(prev => ({
      ...prev,
      complexes: prev.complexes.map(c =>
        c.id === complexId
          ? {
              ...c,
              exercises: c.exercises.map(e =>
                e.id === exerciseId ? { ...e, sets: [merged, ...e.sets.slice(1)] } : e
              ),
            }
          : c
      ),
    }))
    await persist(`complex-set:${exerciseId}`, async () => {
      await upsertSet(user.id, exerciseId, {
        id:          merged.id,
        set_number:  merged.setNumber ?? 1,
        reps:        merged.reps,
        weight_kg:   merged.weightKg ?? null,
        weight_type: merged.weightType ?? null,
        rounds:      merged.rounds ?? 1,
      })
    })
  }, [user, state, persist])

  // Populate an existing (empty) complex from a template
  const handleLoadComplexTemplate = useCallback(async (complexId, template) => {
    try {
      setSaving(true)
      const result = await applyComplexTemplate(user.id, complexId, state.dayId, template)
      // Refresh state — replace the target complex's contents
      setState(prev => ({
        ...prev,
        complexes: prev.complexes.map(c =>
          c.id === complexId
            ? {
                ...c,
                // rounds intentionally untouched — templates carry structure + reps only
                exercises: result.exercises.map(({ exercise, set }) =>
                  normExercise({ ...exercise, exercise_sets: [set] })
                ),
              }
            : c
        ),
      }))
      getExerciseNames(user.id).then(setNames)
    } catch (e) { reportFailure("Couldn't load the complex", e) }
    finally { setSaving(false) }
  }, [user, state, reportFailure])

  const handleDeleteComplexExercise = useCallback(async (complexId, exerciseId) => {
    deletedRef.current.add(exerciseId)
    setState(prev => ({
      ...prev,
      complexes: prev.complexes.map(c =>
        c.id === complexId
          ? { ...c, exercises: c.exercises.filter(ex => ex.id !== exerciseId) }
          : c
      ),
    }))
    await persist(`exercise:${exerciseId}`, async () => {
      await deleteExercise(exerciseId)
    })
  }, [persist])

  // A new set shows at once (its id is made here) and is saved in the background
  const lastAddSetRef = useRef({ id: null, at: 0 })
  // `repeat` fills the new set with the last one's reps (or seconds) and rounds
  const handleAddSet = useCallback(async (exerciseId, { repeat = false } = {}) => {
    const ex = state.exercises.find(e => e.id === exerciseId)
    if (!ex) return
    // A double-tap adds one set, not two
    const now = Date.now()
    if (lastAddSetRef.current.id === exerciseId && now - lastAddSetRef.current.at < 400) return
    lastAddSetRef.current = { id: exerciseId, at: now }
    // New set inherits BOTH weight and type from the last set;
    // falls back to the exercise's defaults if no sets exist yet.
    // For first set on a non-BW exercise, default type is 'single'.
    const lastSet = ex.sets[ex.sets.length - 1]
    const isBW = ex.weightType === 'bodyweight'
    const newSet = {
      id: newId(),
      // One above the highest, so deleting a set in the middle never repeats a number
      setNumber: ex.sets.reduce((max, s) => Math.max(max, s.setNumber ?? 0), 0) + 1,
      reps: null,
      durationSeconds: null,
      weightKg: lastSet ? (lastSet.weightKg ?? ex.weightKg) : ex.weightKg,
      weightType: isBW
        ? 'bodyweight'
        : lastSet
          ? (lastSet.weightType ?? ex.weightType ?? 'single')
          : 'single',
      // Rounds always start at 1 for a fresh set — user tracks rounds live
      rounds: 1,
    }
    if (repeat && lastSet) {
      newSet.reps = lastSet.reps ?? null
      newSet.durationSeconds = lastSet.durationSeconds ?? null
      newSet.rounds = lastSet.rounds ?? 1
    }
    setState(prev => ({
      ...prev,
      exercises: prev.exercises.map(e =>
        e.id === exerciseId ? { ...e, sets: [...e.sets, newSet] } : e
      ),
    }))
    await persist(`set:${newSet.id}`, async () => {
      await upsertSet(user.id, exerciseId, {
        id:          newSet.id,
        set_number:  newSet.setNumber,
        reps:        newSet.reps,
        // Only sent for a repeated hold, so plain sets never depend on that column
        ...(newSet.durationSeconds != null ? { duration_seconds: newSet.durationSeconds } : {}),
        weight_kg:   newSet.weightKg ?? null,
        weight_type: newSet.weightType,
        rounds:      newSet.rounds,
      })
    })
  }, [user, state, persist])

  const handleUpdateSet = useCallback(async (exerciseId, setId, patch) => {
    if (deletedRef.current.has(setId) || deletedRef.current.has(exerciseId)) return
    // Optimistic
    setState(prev => ({
      ...prev,
      exercises: prev.exercises.map(ex =>
        ex.id === exerciseId
          ? { ...ex, sets: ex.sets.map(s =>
              s.id === setId ? { ...s, ...patch } : s
            ) }
          : ex
      ),
    }))
    await persist(`set:${setId}`, async () => {
      const ex  = state.exercises.find(e => e.id === exerciseId)
      const set = ex?.sets.find(s => s.id === setId)
      if (!set) return
      const merged = { ...set, ...patch }
      await upsertSet(user.id, exerciseId, {
        id:          setId,
        set_number:  merged.setNumber,
        reps:        merged.reps,
        duration_seconds: merged.durationSeconds ?? null,
        weight_kg:   merged.weightKg ?? null,
        weight_type: merged.weightType ?? null,
        rounds:      merged.rounds ?? 1,
      })
    })
  }, [user, state, persist])

  const handleDeleteSet = useCallback(async (exerciseId, setId) => {
    deletedRef.current.add(setId)
    setState(prev => ({
      ...prev,
      exercises: prev.exercises.map(ex =>
        ex.id === exerciseId
          ? { ...ex, sets: ex.sets.filter(s => s.id !== setId) }
          : ex
      ),
    }))
    await persist(`set:${setId}`, async () => {
      await deleteSet(setId)
    })
  }, [persist])

  // ── SAVED WORKOUTS ──────────────────────────────────────────────────────────

  // Link this day to a saved workout. A new name creates it with today's exercises
  // (auxiliary ones only if asked); an existing name just adds today as a session.
  const handleSaveTemplate = useCallback(async (name, { includeAux = false } = {}) => {
    const dayIdToLink = state.dayId ?? await ensureDay(state)
    const structure = structureFromState(state.exercises, state.complexes, { includeAux })
    const template = await saveDayAsTemplate(user.id, dayIdToLink, name, structure)
    setState(prev => ({ ...prev, dayId: dayIdToLink, templateId: template.id }))
  }, [user, state, ensureDay])

  // Submit-prompt answer: make the saved workout match today
  const handleUpdateTemplateFromDay = useCallback(async (includeAux) => {
    const structure = structureFromState(state.exercises, state.complexes, { includeAux })
    await updateWorkoutTemplate(user.id, state.templateId, { structure })
    setTemplatePrompt(null)
    setTemplateVersion(v => v + 1)
  }, [user, state])

  // Submit-prompt answer: keep the saved workout, file today under a new one
  const handleSaveDayAsNewTemplate = useCallback(async (name, includeAux) => {
    const structure = structureFromState(state.exercises, state.complexes, { includeAux })
    const template = await saveDayAsTemplate(user.id, state.dayId, name, structure, { mustBeNew: true })
    setTemplatePrompt(null)
    setState(prev => ({ ...prev, templateId: template.id }))
  }, [user, state])

  // Build a saved workout into this day, then reload so everything reflects the DB
  const handleLoadTemplate = useCallback(async (id) => {
    setSaving(true)
    try {
      const dayIdToFill = state.dayId ?? await ensureDay(state)
      await loadTemplateIntoDay(user.id, dayIdToFill, id, nextItemOrder(state))
      await loadDay()
    } finally {
      setSaving(false)
    }
  }, [user, state, ensureDay, loadDay])

  const handleUnlinkTemplate = useCallback(async () => {
    if (!state.dayId) return
    setState(prev => ({ ...prev, templateId: null }))
    await persist(`template-link:${date}`, async () => {
      await unlinkDayTemplate(state.dayId)
    })
  }, [state, persist])

  // ── SUBMIT & DELETE ─────────────────────────────────────────────────────────

  const handleSubmit = useCallback(async () => {
    try {
      setSaving(true)
      // Taken before empty sets are dropped, so a loaded exercise you skipped today
      // still counts as part of the workout (with the sets it was loaded with)
      const dayStructure = structureFromState(state.exercises, state.complexes)
      // A started stopwatch (running or paused) ends here and becomes the duration
      const durationMinutes = (stopwatchRef.current.active ? stopwatchRef.current.stop() : null) ?? state.durationMinutes
      // This writes duration and notes too, so a waiting save of them isn't needed
      if (metaTimerRef.current) { clearTimeout(metaTimerRef.current); metaTimerRef.current = null }
      const day = await upsertDay(user.id, {
        date,
        day_type: state.dayType,
        duration_minutes: durationMinutes,
        notes: state.notes || null,
        submitted: true,
      })
      // Drop trailing empty sets (reps == null) so the feed/history stay clean
      try {
        await deleteEmptySetsForDay(user.id, day.id)
      } catch (e) { console.error('Failed to clean empty sets:', e) }
      // Reflect the cleanup in local state so the UI matches the DB
      setState(prev => ({
        ...prev,
        dayId: day.id,
        submitted: true,
        durationMinutes,
        exercises: prev.exercises.map(ex => ({
          ...ex,
          sets: ex.sets.filter(s => s.reps != null || s.durationSeconds != null),
        })),
        complexes: prev.complexes.map(c => ({
          ...c,
          exercises: c.exercises.map(ex => ({
            ...ex,
            sets: ex.sets.filter(s => s.reps != null || s.durationSeconds != null),
          })),
        })),
      }))

      // Loaded from a saved workout but with different main exercises? Ask what to do.
      // The very first session of a saved workout just defines it, without asking.
      const info = templateInfo?.id === state.templateId ? templateInfo : null
      if (info) {
        const fingerprint = mainFingerprint(dayStructure)
        const savedMain = (info.structure?.items ?? []).filter(i => !i.aux)
        const savedAux = (info.structure?.items ?? []).filter(i => i.aux)
        if (info.sessions === 0 || !info.structure) {
          if (fingerprint !== mainFingerprint(info.structure)) {
            const structure = { v: 1, items: [...dayStructure.items.filter(i => !i.aux), ...savedAux] }
            updateWorkoutTemplate(user.id, info.id, { structure })
              .then(() => setTemplateVersion(v => v + 1))
              .catch(e => console.error('Sync saved workout:', e))
          }
        } else if (savedMain.length > 0 && fingerprint !== mainFingerprint(info.structure)
                   && fingerprint !== dismissedPromptRef.current) {
          setTemplatePrompt({ fingerprint })
        }
      }
    } catch (e) { reportFailure("Couldn't submit the workout", e) }
    finally { setSaving(false) }
  }, [user, date, state, templateInfo, reportFailure])

  const handleDeleteDay = useCallback(async () => {
    if (!state.dayId) return
    try {
      setSaving(true)
      if (metaTimerRef.current) { clearTimeout(metaTimerRef.current); metaTimerRef.current = null }
      await deleteDay(state.dayId)
      stopwatchRef.current.discard()
      setState(emptyDay(date))
    } catch (e) { reportFailure("Couldn't delete the day", e) }
    finally { setSaving(false) }
  }, [state, date, reportFailure])

  // ── DATE CHANGE ─────────────────────────────────────────────────────────────

  const handleDateChange = useCallback((newDate) => {
    navigate(`/workout/${newDate}`, { replace: true })
  }, [navigate])

  // ── RENDER ───────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="animate-spin h-8 w-8 rounded-full border-2 border-green-500 border-t-transparent" />
      </div>
    )
  }

  // Nothing to show: the day couldn't be loaded
  if (!state) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
        <p className="text-sm text-gray-400">
          {loadError ? "Couldn't load this day. Check your connection." : 'Nothing to show yet.'}
        </p>
        <button
          type="button"
          onClick={() => { setLoading(true); loadDay() }}
          className="px-5 py-2.5 rounded-xl bg-green-600 text-white text-sm font-semibold active:bg-green-500"
        >
          Try again
        </button>
      </div>
    )
  }

  // Stopwatch chip in the top bar: start it on today's unsubmitted day; once started,
  // the time opens its dialog and the button beside it pauses or resumes
  const isToday = date === toDateStr(new Date())
  const stopwatchChip = stopwatch.active ? (
    <span
      className={`flex items-center rounded-full text-xs font-semibold tabular-nums
        ${stopwatch.paused ? 'bg-gray-700 text-gray-300' : 'bg-green-600 text-white'}`}
    >
      <button
        type="button"
        onClick={() => setShowStopwatch(true)}
        className="flex items-center gap-1.5 pl-3 pr-2 min-h-[32px] active:opacity-70"
        aria-label={stopwatch.paused ? 'Stopwatch paused' : 'Stopwatch running'}
      >
        <TimerIcon size={12} />
        <StopwatchClock clock={stopwatch.clock} />
      </button>
      <button
        type="button"
        onClick={stopwatch.paused ? stopwatch.resume : stopwatch.pause}
        className="pl-2 pr-3 min-h-[32px] flex items-center border-l border-white/20 active:opacity-70"
        aria-label={stopwatch.paused ? 'Resume stopwatch' : 'Pause stopwatch'}
      >
        {stopwatch.paused
          ? <Play size={11} fill="currentColor" />
          : <Pause size={11} fill="currentColor" />}
      </button>
    </span>
  ) : (isToday && !state.submitted) ? (
    <button
      type="button"
      onClick={stopwatch.start}
      className="flex items-center gap-1.5 rounded-full px-3 py-1.5 bg-gray-800 text-gray-400
                 text-xs font-medium active:bg-gray-700"
    >
      <Play size={10} fill="currentColor" />
      Stopwatch
    </button>
  ) : null

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Back button (only when navigated from heatmap) */}
      {fromDashboard && (
        <div
          className="flex-shrink-0 px-4 pt-3 pb-1 flex items-center gap-2"
          style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}
        >
          <button
            onClick={() => navigate(-1)}
            className="flex items-center gap-1 text-green-400 text-sm py-2 -ml-1"
          >
            <ChevronLeft size={18} />
            Dashboard
          </button>
          <span className="ml-auto flex items-center gap-2">
            {saving && <span className="text-xs text-gray-600">Saving…</span>}
            {stopwatchChip}
          </span>
        </div>
      )}

      {/* Today indicator if no back button */}
      {!fromDashboard && (
        <div
          className="flex-shrink-0 px-4 pt-4 flex items-center justify-between"
          style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}
        >
          <p className="text-xs text-gray-500 uppercase tracking-wider">Today</p>
          <span className="flex items-center gap-2">
            {saving && <span className="text-xs text-gray-600">Saving…</span>}
            {stopwatchChip}
          </span>
        </div>
      )}

      {actionError && (
        <div className="flex-shrink-0 px-4 pt-2">
          <div className="rounded-xl bg-red-950 border border-red-900 px-3 py-2 flex items-center gap-2">
            <span className="text-xs text-red-300 flex-1">{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-xs text-red-400 px-2 py-1"
              aria-label="Dismiss"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {showStopwatch && (
        <Modal title="Session stopwatch" onClose={() => setShowStopwatch(false)}>
          <div className="p-4 space-y-3">
            <div className="py-2 text-center">
              <p className={`text-5xl font-mono font-bold tabular-nums ${stopwatch.paused ? 'text-gray-500' : 'text-gray-100'}`}>
                <StopwatchClock clock={stopwatch.clock} />
              </p>
              <p className="text-xs text-gray-500 mt-1 h-4">{stopwatch.paused ? 'Paused' : ''}</p>
            </div>
            <button
              type="button"
              onClick={stopwatch.paused ? stopwatch.resume : stopwatch.pause}
              className="w-full py-3 rounded-xl bg-gray-800 text-gray-100 text-sm font-semibold
                         flex items-center justify-center gap-2 active:bg-gray-700"
            >
              {stopwatch.paused
                ? <><Play size={13} fill="currentColor" /> Resume</>
                : <><Pause size={13} fill="currentColor" /> Pause</>}
            </button>
            <button
              type="button"
              onClick={stopStopwatch}
              className="w-full py-3 rounded-xl bg-green-600 text-white text-sm font-semibold active:bg-green-500"
            >
              Stop and set the duration
            </button>
            <button
              type="button"
              onClick={() => { stopwatch.discard(); setShowStopwatch(false) }}
              className="w-full py-2 text-red-400 text-sm active:text-red-300"
            >
              Discard
            </button>
            <p className="text-[11px] text-gray-500 text-center">
              Paused time isn't counted. Submitting the workout stops it and fills in the duration for you.
            </p>
          </div>
        </Modal>
      )}

      {classifyName && (
        <MuscleEditor
          name={classifyName}
          isNew
          onClose={() => {
            skippedRef.current.add(nameKey(classifyName))
            setClassifyName(null)
          }}
        />
      )}

      {templatePrompt && templateInfo && (
        <TemplateChangePrompt
          templateName={templateInfo.name}
          dayHasAux={orderedDayItems(state.exercises, state.complexes).some(e => e.item.isAux)}
          defaultIncludeAux={hasAux(templateInfo.structure)}
          onUpdate={handleUpdateTemplateFromDay}
          onSaveNew={handleSaveDayAsNewTemplate}
          onDismiss={() => {
            dismissedPromptRef.current = templatePrompt.fingerprint
            setTemplatePrompt(null)
          }}
        />
      )}

      <div
        ref={scrollRef}
        onScroll={e => scrollMemory.set(date, e.currentTarget.scrollTop)}
        className="flex-1 overflow-y-auto scroll-panel"
      >
        <DayLog
          state={state}
          exerciseNames={exerciseNames}
          onDifficultyChange={handleDifficultyChange}
          onDurationChange={handleDurationChange}
          onNotesChange={handleNotesChange}
          onAddExercise={handleAddExercise}
          onUpdateExercise={handleUpdateExercise}
          onDeleteExercise={handleDeleteExercise}
          onReorderItems={handleReorderItems}
          onToggleAux={handleToggleAux}
          onAddSet={handleAddSet}
          onUpdateSet={handleUpdateSet}
          onDeleteSet={handleDeleteSet}
          onAddComplex={handleAddComplex}
          onUpdateComplex={handleUpdateComplex}
          onDeleteComplex={handleDeleteComplex}
          onAddExerciseToComplex={handleAddExerciseToComplex}
          onUpdateComplexExercise={handleUpdateComplexExercise}
          onUpdateComplexSet={handleUpdateComplexSet}
          onDeleteComplexExercise={handleDeleteComplexExercise}
          onLoadComplexTemplate={handleLoadComplexTemplate}
          templateInfo={templateInfo}
          onSaveTemplate={handleSaveTemplate}
          onLoadTemplate={handleLoadTemplate}
          onUnlinkTemplate={handleUnlinkTemplate}
          onTemplateEdited={() => setTemplateVersion(v => v + 1)}
          onSubmit={handleSubmit}
          onDeleteDay={handleDeleteDay}
          onDateChange={handleDateChange}
          stopwatch={{
            clock: stopwatch.clock,
            paused: stopwatch.paused,
            canStart: isToday && !state.submitted,
            onStart: stopwatch.start,
            onOpen: () => setShowStopwatch(true),
          }}
        />
      </div>
    </div>
  )
}
