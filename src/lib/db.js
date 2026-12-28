import { supabase } from './supabase'
import {
  getPeriodStart, getPeriodEnd, getPeriodKey, shiftPeriod,
  formatPeriodLabel, formatPeriodShort, toDateStr, defaultsToBodyweight, excludedFromLoad, effectiveSetWeight,
} from './utils'
import { classify, classificationFromRow, addSets } from './muscles'
import {
  normalizeTemplateSession, complexSignature, nameKey, sanitizeStructure, structureFromSessions,
} from './workoutTemplates'

// ── USER SETTINGS ──────────────────────────────────────────────────────────────

export async function getSettings(userId) {
  const { data, error } = await supabase
    .from('user_settings')
    .select('*')
    .eq('user_id', userId)
    .single()
  if (error && error.code !== 'PGRST116') throw error
  return data
}

export async function upsertSettings(userId, { weekly_goal }) {
  const { data, error } = await supabase
    .from('user_settings')
    .upsert({ user_id: userId, weekly_goal }, { onConflict: 'user_id' })
    .select()
    .single()
  if (error) throw error
  return data
}

// Exercise names left out of the Suggest pool. Returns null when nothing was saved yet
// (or the column doesn't exist yet), so the caller can fall back to its defaults.
export async function getSuggestExcluded(userId) {
  const settings = await getSettings(userId)
  return Array.isArray(settings?.suggest_excluded) ? settings.suggest_excluded : null
}

export async function saveSuggestExcluded(userId, names) {
  const { error } = await supabase
    .from('user_settings')
    .upsert({ user_id: userId, suggest_excluded: names }, { onConflict: 'user_id' })
  if (error) throw error
}

// ── WORKOUT DAYS ────────────────────────────────────────────────────────────────

export async function getDaysForYear(userId, year) {
  const start = `${year}-01-01`
  const end   = `${year}-12-31`
  const { data, error } = await supabase
    .from('workout_days')
    .select('*')
    .eq('user_id', userId)
    .gte('date', start)
    .lte('date', end)
    .order('date', { ascending: true })
  if (error) throw error
  return data ?? []
}

export async function getDayFull(userId, date) {
  const { data: day, error: dayError } = await supabase
    .from('workout_days')
    .select('*')
    .eq('user_id', userId)
    .eq('date', date)
    .single()
  if (dayError && dayError.code === 'PGRST116') return null
  if (dayError) throw dayError

  const [{ data: exercises, error: exError }, { data: complexes, error: cxError }] = await Promise.all([
    supabase
      .from('workout_exercises')
      .select('*, exercise_sets(*)')
      .eq('workout_day_id', day.id)
      .order('display_order', { ascending: true }),
    supabase
      .from('workout_complexes')
      .select('*')
      .eq('workout_day_id', day.id)
      .order('display_order', { ascending: true }),
  ])
  if (exError) throw exError
  if (cxError) throw cxError

  return {
    ...day,
    exercises: exercises ?? [],
    complexes: complexes ?? [],
  }
}

export async function upsertDay(userId, { date, day_type, duration_minutes, notes, submitted, difficulty }) {
  const payload = { user_id: userId, date, day_type, duration_minutes, notes }
  if (submitted !== undefined) payload.submitted = submitted
  if (difficulty !== undefined) payload.difficulty = difficulty   // 1–4, or null to clear
  const { data, error } = await supabase
    .from('workout_days')
    .upsert(payload, { onConflict: 'user_id,date' })
    .select()
    .single()
  if (error) throw error
  return data
}

export async function deleteDay(dayId) {
  const { error } = await supabase
    .from('workout_days')
    .delete()
    .eq('id', dayId)
  if (error) throw error
}

// ── WORKOUT EXERCISES ───────────────────────────────────────────────────────────

export async function upsertExercise(userId, workoutDayId, exercise) {
  const { id, exercise_name, weight_kg, weight_type, display_order, complex_id, is_auxiliary } = exercise
  const payload = {
    user_id: userId,
    workout_day_id: workoutDayId,
    exercise_name,
    weight_kg,
    weight_type,
    display_order: display_order ?? 0,
  }
  if (complex_id !== undefined) payload.complex_id = complex_id
  if (is_auxiliary !== undefined) payload.is_auxiliary = is_auxiliary
  if (id) payload.id = id

  const { data, error } = await supabase
    .from('workout_exercises')
    .upsert(payload, { onConflict: 'id' })
    .select()
    .single()
  if (error) throw error
  return data
}

export async function deleteExercise(exerciseId) {
  const { error } = await supabase
    .from('workout_exercises')
    .delete()
    .eq('id', exerciseId)
  if (error) throw error
}

// ── COMPLEXES ───────────────────────────────────────────────────────────────────

export async function upsertComplex(userId, workoutDayId, complex) {
  const { id, rounds, display_order, is_auxiliary } = complex
  const payload = {
    user_id: userId,
    workout_day_id: workoutDayId,
    rounds: rounds ?? 1,
    display_order: display_order ?? 0,
  }
  if (is_auxiliary !== undefined) payload.is_auxiliary = is_auxiliary
  if (id) payload.id = id
  const { data, error } = await supabase
    .from('workout_complexes')
    .upsert(payload, { onConflict: 'id' })
    .select()
    .single()
  if (error) throw error
  return data
}

export async function deleteComplex(complexId) {
  // Cascades to workout_exercises rows (which cascade to exercise_sets)
  const { error } = await supabase
    .from('workout_complexes')
    .delete()
    .eq('id', complexId)
  if (error) throw error
}

// Write the Log's order after a drag. items: [{ kind: 'exercise' | 'complex', id,
// displayOrder, isAux }]. The auxiliary flag is only sent when `withAux` is set, so
// plain reordering never touches that column.
export async function saveItemOrder(items, withAux) {
  const results = await Promise.all(items.map(({ kind, id, displayOrder, isAux }) => {
    const patch = { display_order: displayOrder }
    if (withAux) patch.is_auxiliary = !!isAux
    return supabase
      .from(kind === 'complex' ? 'workout_complexes' : 'workout_exercises')
      .update(patch)
      .eq('id', id)
  }))
  const failed = results.find(r => r.error)
  if (failed) throw failed.error
}

// Volume analytics — returns everything the Volume tab needs for a granularity + reference date.
// Fetches ALL submitted sets ever, then aggregates client-side (fast enough for personal-use DBs).
export async function getVolumeAnalytics(userId, granularity, referenceDate) {
  const { data, error } = await supabase
    .from('workout_exercises')
    .select(`
      exercise_name, weight_kg, weight_type, complex_id,
      workout_days!inner(date, submitted),
      exercise_sets(reps, weight_kg, weight_type, rounds),
      workout_complexes(rounds)
    `)
    .eq('user_id', userId)
    .eq('workout_days.submitted', true)
  if (error) throw error

  // Flatten every set into (name, type, weight, date, effective_reps, load_kg_reps).
  const records = []
  for (const ex of data ?? []) {
    if (!ex.exercise_name) continue
    const day = ex.workout_days
    if (!day?.submitted) continue
    const complexRounds = ex.workout_complexes?.rounds ?? 1
    for (const set of ex.exercise_sets ?? []) {
      if (set.reps == null) continue
      const { type, kg, isBW } = effectiveSetWeight(ex.weight_type, ex.weight_kg, set.weight_type, set.weight_kg)
      const effReps = (set.reps ?? 0) * (set.rounds ?? 1) * complexRounds
      const load = isBW ? 0 : effReps * kg * (type === 'double' ? 2 : 1)
      records.push({
        name: ex.exercise_name,
        type,
        weight: kg,
        date: day.date,
        reps: effReps,
        load,
        isBW,
        rawReps: set.reps,
        setMultiplier: (set.rounds ?? 1) * complexRounds,
      })
    }
  }

  // Group by bucket (name, type, weight) → per-period + per-day accumulators
  const buckets = new Map()
  for (const r of records) {
    const bkey = `${r.name}|${r.type}|${r.weight ?? 'bw'}`
    if (!buckets.has(bkey)) {
      buckets.set(bkey, {
        name: r.name, type: r.type, weight: r.weight, isBW: r.isBW,
        periods: new Map(),  // periodKey -> { reps, load, dates:Set, periodDate }
        days:    new Map(),  // dateStr  -> { reps, load }
      })
    }
    const bucket = buckets.get(bkey)
    const pkey = getPeriodKey(granularity, r.date)
    if (!bucket.periods.has(pkey)) {
      bucket.periods.set(pkey, { reps: 0, load: 0, dates: new Set(), periodDate: getPeriodStart(granularity, r.date) })
    }
    const p = bucket.periods.get(pkey)
    p.reps += r.reps
    p.load += r.load
    p.dates.add(r.date)
    if (!bucket.days.has(r.date)) bucket.days.set(r.date, { reps: 0, load: 0 })
    const dEntry = bucket.days.get(r.date)
    dEntry.reps += r.reps
    dEntry.load += r.load
  }

  const currentKey = getPeriodKey(granularity, referenceDate)

  // Sets per exercise name in the current period (muscle map)
  const periodExerciseSets = new Map()
  for (const r of records) {
    if (getPeriodKey(granularity, r.date) !== currentKey) continue
    addSets(periodExerciseSets, r.name, r.rawReps, r.setMultiplier)
  }
  const currentStart = getPeriodStart(granularity, referenceDate)
  const currentEnd   = getPeriodEnd(granularity, referenceDate)
  const currentStartStr = toDateStr(currentStart)
  const currentEndStr   = toDateStr(currentEnd)

  // Build per-bucket + per-exercise views for THIS period
  const exerciseMap = new Map()
  for (const bucket of buckets.values()) {
    const current = bucket.periods.get(currentKey)
    if (!current || current.reps === 0) continue  // skip buckets with no activity in current period

    // Best period ever for this bucket (max reps for BW, max load for weighted)
    let bestPeriodEver = { key: null, reps: 0, load: 0, date: null }
    for (const [pkey, p] of bucket.periods) {
      const metric = bucket.isBW ? p.reps : p.load
      const bestMetric = bucket.isBW ? bestPeriodEver.reps : bestPeriodEver.load
      if (metric > bestMetric) {
        bestPeriodEver = { key: pkey, reps: p.reps, load: p.load, date: p.periodDate }
      }
    }

    // Best day within the current period for this bucket
    let bestDayInPeriod = { date: null, reps: 0 }
    for (const [date, dayData] of bucket.days) {
      if (date >= currentStartStr && date <= currentEndStr) {
        if (dayData.reps > bestDayInPeriod.reps) {
          bestDayInPeriod = { date, reps: dayData.reps }
        }
      }
    }

    // Sparkline data — last 8 periods (including current, may include zero-reps periods)
    const sparkline = []
    for (let i = 7; i >= 0; i--) {
      const dt = shiftPeriod(granularity, referenceDate, -i)
      const key = getPeriodKey(granularity, dt)
      const p = bucket.periods.get(key)
      sparkline.push({
        key,
        label: formatPeriodShort(granularity, dt),
        reps: p?.reps ?? 0,
        load: p?.load ?? 0,
        isCurrent: i === 0,
      })
    }

    const bucketResult = {
      name: bucket.name,
      type: bucket.type,
      weight: bucket.weight,
      isBW: bucket.isBW,
      currentReps: current.reps,
      currentLoad: current.load,
      currentSessions: current.dates.size,
      bestPeriodEver, // { key, reps, load, date }
      bestDayInPeriod,
      isNewPB: (bucket.isBW ? current.reps : current.load) >= (bucket.isBW ? bestPeriodEver.reps : bestPeriodEver.load) && current.reps > 0,
      sparkline,
    }

    if (!exerciseMap.has(bucket.name)) {
      exerciseMap.set(bucket.name, {
        name: bucket.name,
        totalReps: 0,
        totalLoad: 0,
        allBW: true,   // becomes false when any bucket is weighted
        heaviest: null, // { weight_type, weight_kg, reps }
        buckets: [],
      })
    }
    const exEntry = exerciseMap.get(bucket.name)
    exEntry.totalReps += bucketResult.currentReps
    exEntry.totalLoad += bucketResult.currentLoad
    if (!bucket.isBW) {
      exEntry.allBW = false
      // Track heaviest weighted bucket with activity
      if (!exEntry.heaviest || (bucket.weight ?? 0) > (exEntry.heaviest.weight_kg ?? 0)) {
        exEntry.heaviest = { weight_type: bucket.type, weight_kg: bucket.weight, reps: bucketResult.currentReps }
      }
    }
    exEntry.buckets.push(bucketResult)
  }

  // Sort each exercise's buckets by weight ascending (BW first, then light → heavy)
  for (const ex of exerciseMap.values()) {
    ex.buckets.sort((a, b) => {
      if (a.isBW && !b.isBW) return -1
      if (!a.isBW && b.isBW) return 1
      // Both weighted: sort by (type single before double), then by weight
      if (a.type !== b.type) return a.type === 'single' ? -1 : 1
      return (a.weight ?? 0) - (b.weight ?? 0)
    })
  }

  // Overall period totals + best-ever period (across all exercises).
  // Crunch reps count toward total reps, but their weight never adds to total load.
  const periodTotals = new Map()
  for (const bucket of buckets.values()) {
    const countsLoad = !excludedFromLoad(bucket.name)
    for (const [pkey, p] of bucket.periods) {
      if (!periodTotals.has(pkey)) {
        periodTotals.set(pkey, { reps: 0, load: 0, dates: new Set(), periodDate: p.periodDate })
      }
      const t = periodTotals.get(pkey)
      t.reps += p.reps
      if (countsLoad) t.load += p.load
      for (const d of p.dates) t.dates.add(d)
    }
  }
  const currentTotal = periodTotals.get(currentKey) ?? { reps: 0, load: 0, dates: new Set() }
  let bestPeriodTotalEver = { key: null, reps: 0, load: 0, date: null }
  for (const [pkey, t] of periodTotals) {
    if (t.load > bestPeriodTotalEver.load) {
      bestPeriodTotalEver = { key: pkey, reps: t.reps, load: t.load, date: t.periodDate }
    }
  }

  // Top chart — last 12 periods total load + reps
  const chart = []
  for (let i = 11; i >= 0; i--) {
    const dt = shiftPeriod(granularity, referenceDate, -i)
    const key = getPeriodKey(granularity, dt)
    const t = periodTotals.get(key)
    chart.push({
      key,
      label: formatPeriodShort(granularity, dt),
      reps: t?.reps ?? 0,
      load: t?.load ?? 0,
      sessions: t?.dates?.size ?? 0,
      isCurrent: i === 0,
    })
  }

  // Sort exercises by total reps done in the period (descending).
  // Reps is a universal measure — puts the most-done exercises on top regardless of
  // whether they're weighted or bodyweight.
  const exercises = [...exerciseMap.values()].sort((a, b) => b.totalReps - a.totalReps)

  return {
    granularity,
    referenceDate: toDateStr(new Date(referenceDate)),
    currentLabel: formatPeriodLabel(granularity, referenceDate),
    totals: {
      reps: currentTotal.reps,
      load: currentTotal.load,
      sessions: currentTotal.dates?.size ?? 0,
    },
    bestEver: bestPeriodTotalEver,
    chart,
    exercises,
    periodExerciseSets,
  }
}

// Templates: distinct past complexes (by ordered exercise-name signature),
// most-recent version returned. Used by the "Load previous complex" picker.
export async function getComplexTemplates(userId) {
  const { data, error } = await supabase
    .from('workout_complexes')
    .select(`
      id, rounds, workout_day_id,
      workout_days(date, submitted),
      workout_exercises(id, exercise_name, weight_kg, weight_type, display_order, exercise_sets(reps, weight_kg, weight_type, rounds, set_number))
    `)
    .eq('user_id', userId)
  if (error) throw error

  // One session per submitted, non-empty complex
  const sessions = []
  for (const cx of data ?? []) {
    if (!cx.workout_days?.submitted) continue
    const exs = (cx.workout_exercises ?? [])
      .slice()
      .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0))
      .map(ex => {
        const s = (ex.exercise_sets ?? [])
          .slice()
          .sort((a, b) => (a.set_number ?? 0) - (b.set_number ?? 0))[0]
        return {
          name: ex.exercise_name ?? '',
          weight_kg: s?.weight_kg ?? ex.weight_kg ?? null,
          weight_type: s?.weight_type ?? ex.weight_type ?? 'single',
          reps: s?.reps ?? null,
        }
      })
      .filter(e => e.name && e.reps != null)
    if (exs.length === 0) continue
    const rounds = cx.rounds ?? 0
    sessions.push({
      date: cx.workout_days?.date ?? null,
      rounds,
      exercises: exs,
      totalReps: exs.reduce((sum, e) => sum + e.reps * rounds, 0),
      // Templates capture STRUCTURE + REPS only. Weight and rounds are deliberately
      // excluded so the same complex done at different loads dedupes into one entry —
      // you pick the template, then dial in kg and rounds for the session.
      signature: exs.map(e => `${e.name}|${e.reps}`).join('>'),
    })
  }

  // Group sessions by signature. The template's exercises come from the most recent
  // session; the full history and best session are kept for browsing.
  const bySig = new Map()
  for (const s of sessions) {
    if (!bySig.has(s.signature)) bySig.set(s.signature, [])
    bySig.get(s.signature).push(s)
  }
  const templates = [...bySig.entries()].map(([signature, list]) => {
    list.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
    const best = list.reduce((m, s) => (s.totalReps > m.totalReps ? s : m), list[0])
    return {
      signature,
      lastDate: list[0].date,
      exercises: list[0].exercises,
      sessions: list,
      best,
    }
  })
  return templates.sort((a, b) => (b.lastDate ?? '').localeCompare(a.lastDate ?? ''))
}

// Populate an existing (empty) complex with a template's exercises.
// Applies STRUCTURE + REPS only — weight defaults to 24kg single and rounds stay at 0,
// so you dial in the load and count rounds fresh for this session.
export async function applyComplexTemplate(userId, complexId, workoutDayId, template) {
  const { exercises } = template

  const created = []
  for (let i = 0; i < exercises.length; i++) {
    const tex = exercises[i]
    // Pullups/pushups/crunches start as bodyweight; everything else at the 24kg default
    const bw = defaultsToBodyweight(tex.name)
    const kg = bw ? null : 24
    const type = bw ? 'bodyweight' : 'single'
    const { data: newEx, error: exErr } = await supabase
      .from('workout_exercises')
      .insert({
        user_id: userId,
        workout_day_id: workoutDayId,
        exercise_name: tex.name,
        weight_kg: kg,
        weight_type: type,
        display_order: i,
        complex_id: complexId,
      })
      .select()
      .single()
    if (exErr) throw exErr
    const { data: newSet, error: setErr } = await supabase
      .from('exercise_sets')
      .insert({
        user_id: userId,
        workout_exercise_id: newEx.id,
        set_number: 1,
        reps: tex.reps,
        weight_kg: kg,
        weight_type: type,
        rounds: 1,
      })
      .select()
      .single()
    if (setErr) throw setErr
    created.push({ exercise: newEx, set: newSet })
  }
  // Rounds intentionally left as-is (0 for a freshly-added complex)
  return { exercises: created }
}

// ── SAVED WORKOUTS (TEMPLATES) ────────────────────────────────────────────────
// A saved workout is a name plus a structure (which exercises, how many sets, main or
// auxiliary). Sessions of it are the workout_days linked via template_id; grey target
// reps and weights are derived from those sessions. Saved workouts from before
// structures were stored have none, and fall back to one derived from their sessions.

// PostgREST's "column not found": the structure column hasn't been added yet
const MISSING_COLUMN = new Set(['PGRST204', '42703'])

export async function getWorkoutTemplates(userId) {
  const { data, error } = await supabase
    .from('workout_templates')
    .select('*, workout_days(date, submitted)')
    .eq('user_id', userId)
  if (error) throw error
  return (data ?? [])
    .map(t => {
      const done = (t.workout_days ?? []).filter(d => d.submitted).map(d => d.date).sort()
      return {
        id: t.id,
        name: t.name,
        structure: sanitizeStructure(t.structure),
        sessions: done.length,
        lastDate: done[done.length - 1] ?? null,
      }
    })
    .sort((a, b) => (b.lastDate ?? '').localeCompare(a.lastDate ?? '') || a.name.localeCompare(b.name))
}

async function findTemplateByName(userId, name) {
  const { data, error } = await supabase
    .from('workout_templates')
    .select('id, name')
    .eq('user_id', userId)
  if (error) throw error
  return (data ?? []).find(t => t.name.toLowerCase() === name.toLowerCase()) ?? null
}

// Link a day to a saved workout by name (names match case-insensitively).
// A new name creates the saved workout with `structure`; an existing one is only
// linked, its structure untouched. `mustBeNew` refuses an existing name instead.
export async function saveDayAsTemplate(userId, dayId, name, structure = null, { mustBeNew = false } = {}) {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Give the workout a name')

  let template = await findTemplateByName(userId, trimmed)
  if (template && mustBeNew) throw new Error(`You already have a saved workout called "${template.name}"`)
  if (!template) {
    const insert = (row) => supabase.from('workout_templates').insert(row).select('id, name').single()
    let { data, error } = await insert({ user_id: userId, name: trimmed, structure })
    if (error && MISSING_COLUMN.has(error.code)) {
      ({ data, error } = await insert({ user_id: userId, name: trimmed }))
    }
    if (error) throw error
    template = data
  }

  const { error: linkErr } = await supabase
    .from('workout_days')
    .update({ template_id: template.id })
    .eq('id', dayId)
  if (linkErr) throw linkErr
  return template
}

// Rename a saved workout and/or replace its structure
export async function updateWorkoutTemplate(userId, templateId, { name, structure }) {
  const patch = {}
  if (name !== undefined) {
    const trimmed = name.trim()
    if (!trimmed) throw new Error('Give the workout a name')
    const clash = await findTemplateByName(userId, trimmed)
    if (clash && clash.id !== templateId) throw new Error(`You already have a saved workout called "${clash.name}"`)
    patch.name = trimmed
  }
  if (structure !== undefined) patch.structure = structure
  const { error } = await supabase.from('workout_templates').update(patch).eq('id', templateId)
  if (error) {
    if (MISSING_COLUMN.has(error.code)) throw new Error('The database is missing the new columns. Run the latest SQL from supabase-schema.sql first.')
    throw error
  }
}

export async function unlinkDayTemplate(dayId) {
  const { error } = await supabase
    .from('workout_days')
    .update({ template_id: null })
    .eq('id', dayId)
  if (error) throw error
}

// Deleting a saved workout keeps every logged session; they just stop being linked.
export async function deleteWorkoutTemplate(templateId) {
  const { error } = await supabase
    .from('workout_templates')
    .delete()
    .eq('id', templateId)
  if (error) throw error
}

// Submitted sessions of a saved workout, newest first, normalized for comparison.
export async function getTemplateSessions(userId, templateId, excludeDayId = null) {
  let query = supabase
    .from('workout_days')
    .select('id, date, submitted, duration_minutes, workout_exercises(*, exercise_sets(*)), workout_complexes(*)')
    .eq('user_id', userId)
    .eq('template_id', templateId)
    .eq('submitted', true)
    .order('date', { ascending: false })
  if (excludeDayId) query = query.neq('id', excludeDayId)
  const { data, error } = await query
  if (error) throw error
  return (data ?? [])
    .map(normalizeTemplateSession)
    .filter(s => s.exercises.length > 0 || s.complexes.length > 0)
}

// The saved structure of a workout, or the one derived from its sessions when
// it has none stored. Null if there is neither.
export async function getTemplateStructure(userId, templateId) {
  const { data, error } = await supabase
    .from('workout_templates')
    .select('*')
    .eq('id', templateId)
    .single()
  if (error) throw error
  const stored = sanitizeStructure(data.structure)
  if (stored) return stored
  return structureFromSessions(await getTemplateSessions(userId, templateId))
}

// Build a saved workout into a day from its structure. Weights come from the most
// recent session that has each exercise (default weight if it has never been done).
// Reps start empty for normal sets; complexes keep their per-round reps and
// start at 0 rounds. The day is linked to the template so targets and the summary
// comparison survive a reload.
export async function loadTemplateIntoDay(userId, dayId, templateId, startOrder = 0) {
  const [{ data: template, error: tErr }, sessions] = await Promise.all([
    supabase.from('workout_templates').select('*').eq('id', templateId).single(),
    getTemplateSessions(userId, templateId, dayId),
  ])
  if (tErr) throw tErr
  const structure = sanitizeStructure(template.structure) ?? structureFromSessions(sessions)
  if (!structure) {
    throw new Error('This saved workout is empty. Add exercises to it, or submit a session of it, first.')
  }

  // Most recent appearance of each exercise slot / complex, sessions being newest first
  const lastExercise = new Map()
  const lastComplex = new Map()
  for (const session of sessions) {
    const seen = new Map()
    for (const ex of session.exercises) {
      const base = nameKey(ex.name)
      const n = seen.get(base) ?? 0
      seen.set(base, n + 1)
      const slot = `${base}#${n}`
      if (!lastExercise.has(slot)) lastExercise.set(slot, ex)
    }
    const seenCx = new Map()
    for (const cx of session.complexes) {
      const sig = complexSignature(cx.exercises.map(e => e.name))
      const n = seenCx.get(sig) ?? 0
      seenCx.set(sig, n + 1)
      const slot = `${sig}#${n}`
      if (!lastComplex.has(slot)) lastComplex.set(slot, cx)
    }
  }
  const defaultWeight = (name) => defaultsToBodyweight(name)
    ? { weightKg: null, weightType: 'bodyweight' }
    : { weightKg: 24, weightType: 'single' }
  // Only sent when true, so loading works before the auxiliary column exists
  const auxField = (item) => (item.aux ? { is_auxiliary: true } : {})

  const occ = new Map()
  const occCx = new Map()
  let order = startOrder

  for (const item of structure.items) {
    if (item.kind === 'exercise') {
      const base = nameKey(item.name)
      const n = occ.get(base) ?? 0
      occ.set(base, n + 1)
      const prev = lastExercise.get(`${base}#${n}`)
      const weightFor = (i) => prev?.sets[i] ?? prev?.sets[prev.sets.length - 1] ?? defaultWeight(item.name)
      const first = weightFor(0)

      const { data: newEx, error: exErr } = await supabase
        .from('workout_exercises')
        .insert({
          user_id: userId,
          workout_day_id: dayId,
          exercise_name: item.name,
          weight_kg: first.weightKg,
          weight_type: first.weightType,
          display_order: order++,
          ...auxField(item),
        })
        .select('id')
        .single()
      if (exErr) throw exErr

      const setRows = Array.from({ length: item.sets }, (_, i) => {
        const w = weightFor(i)
        return {
          user_id: userId,
          workout_exercise_id: newEx.id,
          set_number: i + 1,
          reps: null,
          weight_kg: w.weightKg,
          weight_type: w.weightType,
          rounds: 1,
        }
      })
      const { error: setErr } = await supabase.from('exercise_sets').insert(setRows)
      if (setErr) throw setErr
    } else {
      const sig = complexSignature(item.exercises.map(e => e.name))
      const n = occCx.get(sig) ?? 0
      occCx.set(sig, n + 1)
      const prev = lastComplex.get(`${sig}#${n}`)

      const { data: newCx, error: cxErr } = await supabase
        .from('workout_complexes')
        .insert({ user_id: userId, workout_day_id: dayId, rounds: 0, display_order: order++, ...auxField(item) })
        .select('id')
        .single()
      if (cxErr) throw cxErr

      for (let i = 0; i < item.exercises.length; i++) {
        const e = item.exercises[i]
        const w = prev?.exercises[i] ?? defaultWeight(e.name)
        const { data: newEx, error: exErr } = await supabase
          .from('workout_exercises')
          .insert({
            user_id: userId,
            workout_day_id: dayId,
            exercise_name: e.name,
            weight_kg: w.weightKg,
            weight_type: w.weightType,
            display_order: i,
            complex_id: newCx.id,
          })
          .select('id')
          .single()
        if (exErr) throw exErr
        const { error: setErr } = await supabase.from('exercise_sets').insert({
          user_id: userId,
          workout_exercise_id: newEx.id,
          set_number: 1,
          reps: e.reps,
          weight_kg: w.weightKg,
          weight_type: w.weightType,
          rounds: 1,
        })
        if (setErr) throw setErr
      }
    }
  }

  const { error: linkErr } = await supabase
    .from('workout_days')
    .update({ template_id: templateId })
    .eq('id', dayId)
  if (linkErr) throw linkErr
}

// ── EXERCISE SETS ───────────────────────────────────────────────────────────────

export async function upsertSet(userId, workoutExerciseId, set) {
  const { id, set_number, reps, duration_seconds, weight_kg, weight_type, rounds } = set
  const payload = {
    user_id: userId,
    workout_exercise_id: workoutExerciseId,
    set_number,
    reps,
    duration_seconds,
  }
  if (weight_kg   !== undefined) payload.weight_kg = weight_kg
  if (weight_type !== undefined) payload.weight_type = weight_type
  if (rounds      !== undefined) payload.rounds = rounds
  if (id) payload.id = id

  const { data, error } = await supabase
    .from('exercise_sets')
    .upsert(payload, { onConflict: 'id' })
    .select()
    .single()
  if (error) throw error
  return data
}

// Remove empty (reps = null) sets from this workout day to keep displays clean.
// Used on Submit so trailing blank set rows don't pollute the feed/history.
export async function deleteEmptySetsForDay(userId, dayId) {
  // Fetch exercise IDs for the day
  const { data: exs, error: exErr } = await supabase
    .from('workout_exercises')
    .select('id')
    .eq('user_id', userId)
    .eq('workout_day_id', dayId)
  if (exErr) throw exErr
  const ids = (exs ?? []).map(e => e.id)
  if (ids.length === 0) return
  const { error } = await supabase
    .from('exercise_sets')
    .delete()
    .in('workout_exercise_id', ids)
    .is('reps', null)
  if (error) throw error
}

export async function deleteSet(setId) {
  const { error } = await supabase
    .from('exercise_sets')
    .delete()
    .eq('id', setId)
  if (error) throw error
}

// ── AUTOCOMPLETE & PERSONAL BESTS ──────────────────────────────────────────────

export async function getExerciseNames(userId) {
  const { data, error } = await supabase
    .from('workout_exercises')
    .select('exercise_name')
    .eq('user_id', userId)
    .order('exercise_name')
  if (error) throw error
  const names = [...new Set((data ?? []).map(r => r.exercise_name).filter(Boolean))]
  return names.sort()
}

// Get usage stats for the past N days, used by the suggestion engine.
// Returns: [{ name, sessions, totalReps, lastDate }] across all logged exercises (submitted only).
// Also returns avgWorkoutSize: rounded average exercise count per workout day.
export async function getSuggestionStats(userId, daysBack = 30) {
  const since = new Date()
  since.setDate(since.getDate() - daysBack)
  const sinceStr = since.toISOString().split('T')[0]

  // 1) Fetch ALL exercises (for the catalog of names + their typical configs)
  const { data: allExs, error: allErr } = await supabase
    .from('workout_exercises')
    .select('exercise_name, weight_kg, weight_type, complex_id, workout_days(date, submitted), exercise_sets(reps, rounds), workout_complexes(rounds)')
    .eq('user_id', userId)
  if (allErr) throw allErr

  // Aggregate into per-name buckets
  const stats = new Map()

  for (const ex of allExs ?? []) {
    const name = ex.exercise_name
    if (!name) continue
    const day = ex.workout_days
    if (!day?.submitted) continue
    if (!stats.has(name)) {
      stats.set(name, {
        name,
        // ALL-TIME
        allSessions: 0,
        // RECENT (within daysBack)
        recentSessions: 0,
        recentReps: 0,
        lastDate: null,
        // Most-used config (latest)
        weight_kg: ex.weight_kg,
        weight_type: ex.weight_type,
      })
    }
    const s = stats.get(name)
    s.allSessions += 1
    if (!s.lastDate || day.date > s.lastDate) {
      s.lastDate = day.date
      s.weight_kg = ex.weight_kg
      s.weight_type = ex.weight_type
    }
    if (day.date >= sinceStr) {
      const complexRounds = ex.workout_complexes?.rounds ?? 1
      s.recentSessions += 1
      s.recentReps += (ex.exercise_sets ?? [])
        .reduce((a, ss) => a + (ss.reps ?? 0) * (ss.rounds ?? 1) * complexRounds, 0)
    }
  }

  // 2) Fetch workout day count + exercise counts to compute avg workout size
  const { data: dayCounts, error: dcErr } = await supabase
    .from('workout_days')
    .select('id, workout_exercises(id)')
    .eq('user_id', userId)
    .eq('submitted', true)
    .eq('day_type', 'workout')
  if (dcErr) throw dcErr

  const sizes = (dayCounts ?? [])
    .map(d => (d.workout_exercises ?? []).length)
    .filter(n => n > 0)
  const avgWorkoutSize = sizes.length > 0
    ? Math.max(2, Math.round(sizes.reduce((a, b) => a + b, 0) / sizes.length))
    : 4

  return {
    exercises: [...stats.values()].sort((a, b) => a.name.localeCompare(b.name)),
    avgWorkoutSize,
  }
}

// The day row for a date, created as an empty workout if it doesn't exist yet
async function getOrCreateDay(userId, date) {
  const { data: existing, error: findErr } = await supabase
    .from('workout_days')
    .select('*')
    .eq('user_id', userId)
    .eq('date', date)
    .maybeSingle()
  if (findErr) throw findErr
  if (existing) return existing
  const { data, error } = await supabase
    .from('workout_days')
    .insert({ user_id: userId, date, day_type: 'workout' })
    .select()
    .single()
  if (error) throw error
  return data
}

// Create a new workout day from a list of suggested exercises (just names + most-recent weight config).
// suggestions: [{ name, weight_kg, weight_type }]. Appends to existing if today already has any.
export async function createWorkoutFromSuggestions(userId, targetDate, suggestions) {
  if (!suggestions || suggestions.length === 0) throw new Error('No suggestions provided')

  const targetDay = await getOrCreateDay(userId, targetDate)

  const { data: existingExs } = await supabase
    .from('workout_exercises')
    .select('display_order')
    .eq('user_id', userId)
    .eq('workout_day_id', targetDay.id)
  const baseOrder = (existingExs ?? []).reduce((m, e) => Math.max(m, e.display_order ?? 0), -1) + 1

  const rows = suggestions.map((s, i) => ({
    user_id: userId,
    workout_day_id: targetDay.id,
    exercise_name: s.name,
    weight_kg: s.weight_kg ?? null,
    weight_type: s.weight_type ?? 'single',
    display_order: baseOrder + i,
  }))
  const { error: insErr } = await supabase.from('workout_exercises').insert(rows)
  if (insErr) throw insErr

  return targetDay
}

// Copy a previous workout's structure (top-level exercises + complexes with their inner
// exercises) to a target date. Does NOT copy logged reps/sets. Appends if the target
// day already has content.
export async function copyWorkoutToDate(userId, sourceDayId, targetDate) {
  // Read source exercises (both top-level and complex-linked)
  const { data: sourceExs, error: srcErr } = await supabase
    .from('workout_exercises')
    .select('id, exercise_name, weight_kg, weight_type, display_order, complex_id, exercise_sets(reps, weight_kg, weight_type, rounds, set_number)')
    .eq('user_id', userId)
    .eq('workout_day_id', sourceDayId)
    .order('display_order', { ascending: true })
  if (srcErr) throw srcErr

  // Read source complexes
  const { data: sourceCxs, error: cxErr } = await supabase
    .from('workout_complexes')
    .select('id, rounds, display_order')
    .eq('user_id', userId)
    .eq('workout_day_id', sourceDayId)
    .order('display_order', { ascending: true })
  if (cxErr) throw cxErr

  if ((!sourceExs || sourceExs.length === 0) && (!sourceCxs || sourceCxs.length === 0)) {
    throw new Error('Source workout has nothing to copy')
  }

  const targetDay = await getOrCreateDay(userId, targetDate)

  // Compute base display order across BOTH tables so appended content follows any existing rows
  const [{ data: existingExs }, { data: existingCxs }] = await Promise.all([
    supabase.from('workout_exercises').select('display_order').eq('user_id', userId).eq('workout_day_id', targetDay.id),
    supabase.from('workout_complexes').select('display_order').eq('user_id', userId).eq('workout_day_id', targetDay.id),
  ])
  const existingMax = Math.max(
    (existingExs ?? []).reduce((m, e) => Math.max(m, e.display_order ?? 0), -1),
    (existingCxs ?? []).reduce((m, c) => Math.max(m, c.display_order ?? 0), -1),
  )
  const baseOrder = existingMax + 1

  // 1) Copy top-level exercises (complex_id IS NULL)
  const topLevel = (sourceExs ?? []).filter(e => !e.complex_id)
  if (topLevel.length > 0) {
    const rows = topLevel.map((ex, i) => ({
      user_id: userId,
      workout_day_id: targetDay.id,
      exercise_name: ex.exercise_name,
      weight_kg: ex.weight_kg,
      weight_type: ex.weight_type,
      display_order: baseOrder + i,
    }))
    const { error: insErr } = await supabase.from('workout_exercises').insert(rows)
    if (insErr) throw insErr
  }

  // 2) Copy each complex: create the complex row, then insert its inner exercises + one implicit set per exercise
  const complexOffset = baseOrder + topLevel.length
  for (let cxIdx = 0; cxIdx < (sourceCxs ?? []).length; cxIdx++) {
    const srcCx = sourceCxs[cxIdx]
    const { data: newCx, error: newCxErr } = await supabase
      .from('workout_complexes')
      .insert({
        user_id: userId,
        workout_day_id: targetDay.id,
        rounds: srcCx.rounds ?? 1,
        display_order: complexOffset + cxIdx,
      })
      .select()
      .single()
    if (newCxErr) throw newCxErr

    // Exercises that belonged to this source complex
    const cxExercises = (sourceExs ?? []).filter(e => e.complex_id === srcCx.id)
    for (let exIdx = 0; exIdx < cxExercises.length; exIdx++) {
      const srcEx = cxExercises[exIdx]
      // Insert the exercise
      const { data: newEx, error: exInsErr } = await supabase
        .from('workout_exercises')
        .insert({
          user_id: userId,
          workout_day_id: targetDay.id,
          exercise_name: srcEx.exercise_name,
          weight_kg: srcEx.weight_kg,
          weight_type: srcEx.weight_type,
          display_order: exIdx,
          complex_id: newCx.id,
        })
        .select()
        .single()
      if (exInsErr) throw exInsErr

      // Copy the ONE implicit set structure (name/weight only — NOT reps).
      // Prefer set_number=1 from the source; fall back to sensible defaults.
      const templateSet = (srcEx.exercise_sets ?? [])
        .slice()
        .sort((a, b) => (a.set_number ?? 0) - (b.set_number ?? 0))[0]
      const { error: setInsErr } = await supabase
        .from('exercise_sets')
        .insert({
          user_id: userId,
          workout_exercise_id: newEx.id,
          set_number: 1,
          reps: null,
          weight_kg: templateSet?.weight_kg ?? srcEx.weight_kg,
          weight_type: templateSet?.weight_type ?? srcEx.weight_type,
          rounds: 1,
        })
      if (setInsErr) throw setInsErr
    }
  }

  return targetDay
}

// Catalog: list all unique exercises with usage stats.
// Skips exercise instances that have zero non-empty sets so they don't inflate counts.
export async function getExerciseCatalog(userId) {
  const { data, error } = await supabase
    .from('workout_exercises')
    .select('exercise_name, weight_type, weight_kg, complex_id, workout_days(date, submitted), exercise_sets(reps, rounds), workout_complexes(rounds)')
    .eq('user_id', userId)
  if (error) throw error

  const map = new Map()
  for (const ex of data ?? []) {
    const name = ex.exercise_name
    if (!name) continue
    const day = ex.workout_days
    if (!day?.submitted) continue
    const nonEmptySets = (ex.exercise_sets ?? []).filter(s => s.reps != null)
    if (nonEmptySets.length === 0) continue
    const complexRounds = ex.workout_complexes?.rounds ?? 1
    if (!map.has(name)) {
      map.set(name, { name, sessions: 0, lastDate: null, totalReps: 0, configs: new Set() })
    }
    const entry = map.get(name)
    entry.sessions += 1
    if (!entry.lastDate || day.date > entry.lastDate) entry.lastDate = day.date
    entry.totalReps += nonEmptySets.reduce(
      (a, s) => a + ((s.reps ?? 0) * (s.rounds ?? 1) * complexRounds),
      0
    )
    if (ex.weight_type === 'bodyweight') entry.configs.add('BW')
    else if (ex.weight_type === 'double') entry.configs.add(`2×${ex.weight_kg}kg`)
    else entry.configs.add(`${ex.weight_kg}kg`)
  }
  return [...map.values()]
    .map(e => ({ ...e, configs: [...e.configs] }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

// Rename exercise across ALL of the user's workout_exercises rows
export async function renameExercise(userId, oldName, newName) {
  if (!oldName || !newName || oldName === newName) return
  const { error } = await supabase
    .from('workout_exercises')
    .update({ exercise_name: newName })
    .eq('user_id', userId)
    .eq('exercise_name', oldName)
  if (error) throw error
  try {
    await renameExerciseMuscles(userId, oldName, newName)
  } catch (e) { console.error('Rename muscle tags:', e) }
}

// Delete ALL workout_exercises rows for this user with the given name.
// exercise_sets cascade-delete via FK. workout_days are NOT deleted.
export async function deleteExerciseByName(userId, name) {
  const { error } = await supabase
    .from('workout_exercises')
    .delete()
    .eq('user_id', userId)
    .eq('exercise_name', name)
  if (error) throw error
  // Only forget the muscles if no other spelling of the name is still logged
  try {
    if (!(await isNameStillLogged(userId, name))) await deleteExerciseMuscles(userId, name)
  } catch (e) { console.error('Delete muscle tags:', e) }
}

// ── MUSCLE MAP ──────────────────────────────────────────────────────────────────
// Saved muscle classifications (overrides of the built-in ones in lib/muscles.js).
// If the exercise_muscles table hasn't been created yet, reads return nothing and
// writes throw a clear message, so the rest of the app keeps working.

const MISSING_TABLE = new Set(['42P01', 'PGRST205'])
const missingTableError = () =>
  new Error('Muscle tags need a one-time database update: run supabase-muscle-map.sql in Supabase')

export async function getExerciseMuscles(userId) {
  const { data, error } = await supabase
    .from('exercise_muscles')
    .select('name_key, primary_muscles, secondary_muscles, tertiary_muscles, quaternary_muscles, not_counted')
    .eq('user_id', userId)
  if (error) {
    if (MISSING_TABLE.has(error.code)) return []
    throw error
  }
  return data ?? []
}

export async function saveExerciseMuscles(userId, name, { primary, secondary, tertiary, quaternary, notCounted }) {
  const row = {
    user_id: userId,
    name_key: nameKey(name),
    primary_muscles: primary,
    secondary_muscles: secondary,
    tertiary_muscles: tertiary,
    quaternary_muscles: quaternary,
    not_counted: notCounted,
    updated_at: new Date().toISOString(),
  }
  const { data, error } = await supabase
    .from('exercise_muscles')
    .upsert(row, { onConflict: 'user_id,name_key' })
    .select('name_key, primary_muscles, secondary_muscles, tertiary_muscles, quaternary_muscles, not_counted')
    .single()
  if (error) throw MISSING_TABLE.has(error.code) ? missingTableError() : error
  return data
}

async function deleteExerciseMuscles(userId, name) {
  const { error } = await supabase
    .from('exercise_muscles')
    .delete()
    .eq('user_id', userId)
    .eq('name_key', nameKey(name))
  if (error && !MISSING_TABLE.has(error.code)) throw error
}

// Is any spelling of this name (same nameKey) still logged?
async function isNameStillLogged(userId, name) {
  const key = nameKey(name)
  return (await getExerciseNames(userId)).some(n => nameKey(n) === key)
}

// Give the new name the old name's muscles (saved or built-in), unless the new name
// already has its own (e.g. merging into an existing exercise). The old name keeps its
// row while another spelling of it is still logged.
async function renameExerciseMuscles(userId, oldName, newName) {
  const oldKey = nameKey(oldName)
  const newKey = nameKey(newName)
  if (oldKey === newKey) return
  const { data, error } = await supabase
    .from('exercise_muscles')
    .select('*')
    .eq('user_id', userId)
    .in('name_key', [oldKey, newKey])
  if (error) {
    if (MISSING_TABLE.has(error.code)) return
    throw error
  }
  const saved = new Map((data ?? []).map(r => [r.name_key, classificationFromRow(r)]))
  const source = classify(oldName, saved)
  if (source && !classify(newName, saved)) {
    await saveExerciseMuscles(userId, newName, source)
  }
  if (saved.has(oldKey) && !(await isNameStillLogged(userId, oldName))) {
    await deleteExerciseMuscles(userId, oldName)
  }
}

// PBs respect per-set type+weight overrides AND the rounds multiplier:
//   - Each set's effective type/weight = per-set override or exercise default
//   - "max single set" = best per-round reps (e.g. 10 x 5 rounds → best = 10, not 50)
//   - "max session total volume" = sum of (reps * rounds) across matching sets
//   - Empty sets (reps == null) skipped
export async function getPersonalBest(userId, exerciseName, weightType, weightKg) {
  if (!exerciseName) return null
  // Also fetch parent complex's rounds so complex-linked exercises get their multiplier.
  const { data, error } = await supabase
    .from('workout_exercises')
    .select('id, weight_kg, weight_type, complex_id, exercise_sets(reps, weight_kg, weight_type, rounds), workout_complexes(rounds)')
    .eq('user_id', userId)
    .eq('exercise_name', exerciseName)
  if (error) throw error
  if (!data || data.length === 0) return null

  let maxTotalReps = 0
  let maxSingleSetReps = 0

  for (const ex of data) {
    const exDefaultType   = ex.weight_type
    const exDefaultWeight = ex.weight_kg
    const complexRounds   = ex.workout_complexes?.rounds ?? 1
    const matchingSets = (ex.exercise_sets ?? []).filter(s => {
      if (s.reps == null) return false
      const eType = s.weight_type ?? exDefaultType
      if (eType !== weightType) return false
      if (weightType === 'bodyweight') return true
      const eWeight = s.weight_kg ?? exDefaultWeight
      return eWeight === weightKg
    })
    if (matchingSets.length === 0) continue
    // Session total = sum(reps * per-set rounds * complex rounds)
    const sessionTotal = matchingSets.reduce(
      (sum, s) => sum + ((s.reps ?? 0) * (s.rounds ?? 1) * complexRounds),
      0
    )
    // Best single set = max(reps) — per-round, NOT multiplied by rounds
    const sessionMax = Math.max(...matchingSets.map(s => s.reps ?? 0))
    if (sessionTotal > maxTotalReps) maxTotalReps = sessionTotal
    if (sessionMax > maxSingleSetReps) maxSingleSetReps = sessionMax
  }

  return {
    maxTotalReps,
    maxSingleSetReps,
    weight_kg: weightKg ?? null,
    weight_type: weightType ?? 'single',
  }
}

export async function getWorkoutFeed(userId, { limit = 20, offset = 0 } = {}) {
  const { data, error } = await supabase
    .from('workout_days')
    .select(`
      *,
      workout_exercises(exercise_name, weight_kg, weight_type, complex_id, display_order, exercise_sets(reps, weight_kg, weight_type, set_number, rounds)),
      workout_complexes(id, rounds, display_order)
    `)
    .eq('user_id', userId)
    .eq('submitted', true)
    .order('date', { ascending: false })
    .range(offset, offset + limit - 1)
  if (error) throw error
  return data ?? []
}

export async function getExerciseHistory(userId, exerciseName) {
  if (!exerciseName) return []
  const { data, error } = await supabase
    .from('workout_exercises')
    .select('id, weight_kg, weight_type, complex_id, workout_days(date), exercise_sets(set_number, reps, weight_kg, weight_type, rounds), workout_complexes(rounds)')
    .eq('user_id', userId)
    .eq('exercise_name', exerciseName)
    .order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []).map(ex => {
    const complexRounds = ex.workout_complexes?.rounds ?? 1
    return {
      date: ex.workout_days?.date,
      weight_kg: ex.weight_kg,
      weight_type: ex.weight_type,
      complex_rounds: complexRounds,
      sets: (ex.exercise_sets ?? [])
        .filter(s => s.reps != null)
        .map(s => ({
          ...s,
          rounds: s.rounds ?? 1,
          complex_rounds: complexRounds,
          effective_weight_kg: s.weight_kg ?? ex.weight_kg,
          effective_weight_type: s.weight_type ?? ex.weight_type,
        })),
    }
  })
  // Drop entries with no date or zero non-empty sets — these are orphan
  // exercise rows from sessions where nothing was actually logged.
  .filter(e => e.date && e.sets.length > 0)
}
