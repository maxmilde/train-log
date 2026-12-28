import { useParams, useNavigate } from 'react-router-dom'
import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react'
import { ChevronLeft } from 'lucide-react'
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
} from '../lib/db'
import { toDateStr, defaultsToBodyweight, dayDifficulty, orderedDayItems } from '../lib/utils'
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
    complexId:    ex.complex_id ?? null,
    sets: (ex.exercise_sets ?? [])
      .sort((a, b) => a.set_number - b.set_number)
      .map(s => ({
        id:         s.id,
        setNumber:  s.set_number,
        reps:       s.reps ?? null,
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

export default function WorkoutDayPage() {
  const { date: routeDate } = useParams()
  const { user }            = useAuth()
  const navigate            = useNavigate()
  const date                = routeDate ?? toDateStr(new Date())

  const [state, setState]           = useState(null)
  const [exerciseNames, setNames]   = useState([])
  const [loading, setLoading]       = useState(true)
  const [saving, setSaving]         = useState(false)
  // Saved-workout context for this day:
  // { id, name, sessions, structure, ghosts, bestTotals, fastest } or null
  const [templateInfo, setTemplateInfo] = useState(null)
  const [templateVersion, setTemplateVersion] = useState(0)   // bumped when the saved workout is edited
  // After a submit whose exercises differ from the saved workout: { structure } to offer
  const [templatePrompt, setTemplatePrompt] = useState(null)
  const dismissedPromptRef = useRef(null)   // fingerprint already answered "just this session"

  const fromDashboard = !!routeDate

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
        getExerciseNames(user.id),
      ])
      setNames(names)
      setState(day ? normDay(day) : emptyDay(date))
    } catch (err) {
      console.error('WorkoutDay load error:', err)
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

  // ── SAVE FAILURES ───────────────────────────────────────────────────────────
  // Edits show on screen immediately and save in the background. If a save fails
  // (e.g. no signal in the gym), it's kept here, a red banner says so, and it's retried
  // when the connection comes back or on tap. Keyed per item so only the newest save of
  // each item is retried, never an older value over a newer one.
  const pendingRef = useRef(new Map())   // key -> save fn
  const seqRef = useRef(new Map())       // key -> number of the newest attempt
  const [pendingCount, setPendingCount] = useState(0)
  const [actionError, setActionError] = useState(null)

  const persist = useCallback(async (key, save) => {
    const seq = (seqRef.current.get(key) ?? 0) + 1
    seqRef.current.set(key, seq)
    try {
      await save()
      if (seqRef.current.get(key) === seq) pendingRef.current.delete(key)
    } catch (e) {
      console.error(`Save failed (${key}):`, e)
      // 23503 = the item it belongs to was deleted since, so there's nothing left to save
      const gone = e?.code === '23503'
      if (seqRef.current.get(key) === seq) {
        if (gone) pendingRef.current.delete(key)
        else pendingRef.current.set(key, save)
      }
    }
    setPendingCount(pendingRef.current.size)
  }, [])

  const retryPending = useCallback(async () => {
    for (const [key, save] of [...pendingRef.current]) await persist(key, save)
  }, [persist])

  // Actions that didn't happen at all (nothing changed on screen), so there's nothing to retry
  const reportFailure = useCallback((message, e) => {
    console.error(message, e)
    setActionError(`${message}. Check your connection and try again.`)
  }, [])

  useEffect(() => {
    window.addEventListener('online', retryPending)
    return () => window.removeEventListener('online', retryPending)
  }, [retryPending])

  // ── HANDLERS ────────────────────────────────────────────────────────────────

  // Difficulty (1–4) saves immediately, so it can be set before or after submitting.
  // Tapping the selected level again clears it.
  const handleDifficultyChange = useCallback(async (value) => {
    const next = state.difficulty === value ? null : value
    setState(prev => ({ ...prev, difficulty: next }))
    setSaving(true)
    await persist('difficulty', async () => {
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

  // Duration: only local state — saved on submit
  const handleDurationChange = useCallback((durationMinutes) => {
    setState(prev => ({ ...prev, durationMinutes }))
  }, [])

  // Keep latest state available to async closures (debounced save, visibilitychange)
  const stateRef = useRef(null)
  stateRef.current = state

  // Persist current state's notes to DB (creates day row if missing)
  const persistNotes = useCallback(async () => {
    const st = stateRef.current
    if (!user || !st) return
    await persist('notes', async () => {
      const dayId = st.dayId ?? await ensureDay(st)
      await upsertDay(user.id, {
        date: st.date,
        day_type: st.dayType,
        duration_minutes: st.durationMinutes,
        notes: st.notes || null,
      })
      if (!st.dayId) {
        setState(prev => prev ? { ...prev, dayId } : prev)
      }
    })
  }, [user, ensureDay, persist])

  // Notes: optimistic local update + debounced DB save (~800ms idle)
  const notesTimerRef = useRef(null)
  const handleNotesChange = useCallback((notes) => {
    setState(prev => ({ ...prev, notes }))
    if (notesTimerRef.current) clearTimeout(notesTimerRef.current)
    notesTimerRef.current = setTimeout(() => {
      notesTimerRef.current = null
      persistNotes()
    }, 800)
  }, [persistNotes])

  // Flush pending notes-save when tab is backgrounded or page unmounts
  useEffect(() => {
    const flush = () => {
      if (notesTimerRef.current) {
        clearTimeout(notesTimerRef.current)
        notesTimerRef.current = null
        persistNotes()
      }
    }
    document.addEventListener('visibilitychange', flush)
    return () => {
      document.removeEventListener('visibilitychange', flush)
      flush()
    }
  }, [persistNotes])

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
    await persist('order', () => saveItemOrder(
      list.map((e, i) => ({ kind: e.kind, id: e.id, displayOrder: i, isAux: e.isAux })),
      withAux,
    ))
  }, [state, persist])

  // A new main item belongs above the auxiliary ones, but gets the highest order number.
  // Renumber so the stored order (which the Feed and copies follow) matches the screen.
  const keepMainAboveAux = useCallback((exercises, complexes) => {
    const items = orderedDayItems(exercises, complexes)
    if (!items.some(e => e.item.isAux)) return
    handleReorderItems(items.map(({ kind, item }) => ({ kind, id: item.id, isAux: !!item.isAux })))
  }, [handleReorderItems])

  // `aux` adds it below the Auxiliary line instead of to the main workout
  const handleAddExercise = useCallback(async ({ aux = false } = {}) => {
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
  }, [user, state, ensureDay, reportFailure, keepMainAboveAux])

  const handleUpdateExercise = useCallback(async (exerciseId, patch) => {
    const ex = state.exercises.find(e => e.id === exerciseId)
    if (!ex) return

    // Naming it pullups/pushups/crunches switches the exercise and its
    // untouched sets to bodyweight. Sets you've already set a weight on are left alone.
    let fullPatch = patch
    let bwSetIds = []
    if ('exerciseName' in patch && defaultsToBodyweight(patch.exerciseName) && ex.weightType !== 'bodyweight') {
      fullPatch = { ...patch, weightType: 'bodyweight', weightKg: null }
      bwSetIds = ex.sets.filter(hasDefaultWeight).map(s => s.id)
    }

    if ('exerciseName' in patch) askMuscles(patch.exerciseName)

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
      })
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
        getExerciseNames(user.id).then(setNames)
      }
    })
  }, [user, state, persist, askMuscles])

  const handleDeleteExercise = useCallback(async (exerciseId) => {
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
  const handleAddComplex = useCallback(async (template = null) => {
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
  }, [user, state, ensureDay, reportFailure, keepMainAboveAux])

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
  const handleAddExerciseToComplex = useCallback(async (complexId) => {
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
      getExerciseNames(user.id).then(setNames)
    } catch (e) { reportFailure("Couldn't add the exercise", e) }
    finally { setSaving(false) }
  }, [user, state, reportFailure])

  // Update an exercise inside a complex (name, weight, type, or its one set's reps/rounds)
  const handleUpdateComplexExercise = useCallback(async (complexId, exerciseId, patch) => {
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
    setState(prev => ({
      ...prev,
      complexes: prev.complexes.map(c =>
        c.id === complexId
          ? {
              ...c,
              exercises: c.exercises.map(ex =>
                ex.id === exerciseId
                  ? { ...ex, sets: ex.sets.map((s, i) => i === 0 ? { ...s, ...patch } : s) }
                  : ex
              ),
            }
          : c
      ),
    }))
    await persist(`complex-set:${exerciseId}`, async () => {
      const cx = state.complexes.find(c => c.id === complexId)
      const ex = cx?.exercises.find(e => e.id === exerciseId)
      const set = ex?.sets[0]
      if (!set) return
      const merged = { ...set, ...patch }
      await upsertSet(user.id, exerciseId, {
        id:          set.id,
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

  const handleAddSet = useCallback(async (exerciseId) => {
    try {
      const ex = state.exercises.find(e => e.id === exerciseId)
      if (!ex) return
      const setNumber = ex.sets.length + 1
      // New set inherits BOTH weight and type from the last set;
      // falls back to the exercise's defaults if no sets exist yet.
      // For first set on a non-BW exercise, default type is 'single'.
      const lastSet = ex.sets[ex.sets.length - 1]
      const defaultWeight = lastSet
        ? (lastSet.weightKg ?? ex.weightKg)
        : ex.weightKg
      const isBW = ex.weightType === 'bodyweight'
      const defaultType = isBW
        ? 'bodyweight'
        : lastSet
          ? (lastSet.weightType ?? ex.weightType ?? 'single')
          : 'single'
      // Rounds always start at 1 for a fresh set — user tracks rounds live
      const newSet = await upsertSet(user.id, exerciseId, {
        set_number: setNumber,
        reps: null,
        weight_kg: defaultWeight,
        weight_type: defaultType,
        rounds: 1,
      })
      setState(prev => ({
        ...prev,
        exercises: prev.exercises.map(e =>
          e.id === exerciseId
            ? { ...e, sets: [...e.sets, {
                id: newSet.id,
                setNumber: newSet.set_number,
                reps: null,
                weightKg: newSet.weight_kg ?? defaultWeight,
                weightType: newSet.weight_type ?? defaultType,
                rounds: newSet.rounds ?? 1,
              }] }
            : e
        ),
      }))
    } catch (e) { reportFailure("Couldn't add the set", e) }
  }, [user, state, reportFailure])

  const handleUpdateSet = useCallback(async (exerciseId, setId, patch) => {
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
        weight_kg:   merged.weightKg ?? null,
        weight_type: merged.weightType ?? null,
        rounds:      merged.rounds ?? 1,
      })
    })
  }, [user, state, persist])

  const handleDeleteSet = useCallback(async (exerciseId, setId) => {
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
    await persist('template-link', async () => {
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
      const day = await upsertDay(user.id, {
        date,
        day_type: state.dayType,
        duration_minutes: state.durationMinutes,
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
        exercises: prev.exercises.map(ex => ({
          ...ex,
          sets: ex.sets.filter(s => s.reps != null),
        })),
        complexes: prev.complexes.map(c => ({
          ...c,
          exercises: c.exercises.map(ex => ({
            ...ex,
            sets: ex.sets.filter(s => s.reps != null),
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
      await deleteDay(state.dayId)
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

  if (!state) return null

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
          {saving && (
            <span className="ml-auto text-xs text-gray-600">Saving…</span>
          )}
        </div>
      )}

      {/* Today indicator if no back button */}
      {!fromDashboard && (
        <div
          className="flex-shrink-0 px-4 pt-4 flex items-center justify-between"
          style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}
        >
          <p className="text-xs text-gray-500 uppercase tracking-wider">Today</p>
          {saving && <span className="text-xs text-gray-600">Saving…</span>}
        </div>
      )}

      {(pendingCount > 0 || actionError) && (
        <div className="flex-shrink-0 px-4 pt-2 space-y-2">
          {pendingCount > 0 && (
            <div className="rounded-xl bg-red-950 border border-red-900 px-3 py-2 flex items-center gap-2">
              <span className="text-xs text-red-300 flex-1">
                {pendingCount} change{pendingCount !== 1 ? 's' : ''} not saved. No connection?
              </span>
              <button
                type="button"
                onClick={retryPending}
                className="text-xs font-semibold text-red-200 bg-red-900 rounded-lg px-3 py-1.5 active:bg-red-800"
              >
                Retry
              </button>
            </div>
          )}
          {actionError && (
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
          )}
        </div>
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
        />
      </div>
    </div>
  )
}
