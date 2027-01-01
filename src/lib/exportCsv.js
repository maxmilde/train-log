// Turns everything you've logged into one spreadsheet file: one row per set.

import { effectiveSetWeight, difficultyFor, dayDifficulty } from './utils.js'

const COLUMNS = [
  'date', 'submitted', 'difficulty', 'duration_min', 'saved_workout', 'notes',
  'section', 'complex', 'complex_rounds', 'exercise', 'set',
  'reps', 'seconds', 'rounds', 'weight_type', 'weight_kg', 'total_reps', 'total_seconds',
]

const byOrder = (a, b) =>
  (a.is_auxiliary ? 1 : 0) - (b.is_auxiliary ? 1 : 0) || (a.display_order ?? 0) - (b.display_order ?? 0)

// data: { days, exercises (with exercise_sets), complexes, templates } raw rows
export function buildExportRows({ days, exercises, complexes, templates }) {
  const templateName = new Map((templates ?? []).map(t => [t.id, t.name]))
  const exercisesByDay = new Map()
  for (const ex of exercises ?? []) {
    if (!exercisesByDay.has(ex.workout_day_id)) exercisesByDay.set(ex.workout_day_id, [])
    exercisesByDay.get(ex.workout_day_id).push(ex)
  }
  const complexesByDay = new Map()
  for (const cx of complexes ?? []) {
    if (!complexesByDay.has(cx.workout_day_id)) complexesByDay.set(cx.workout_day_id, [])
    complexesByDay.get(cx.workout_day_id).push(cx)
  }

  const rows = []
  for (const day of [...(days ?? [])].sort((a, b) => a.date.localeCompare(b.date))) {
    const dayCols = {
      date: day.date,
      submitted: day.submitted ? 'yes' : 'no',
      difficulty: difficultyFor(dayDifficulty(day))?.label ?? '',
      duration_min: day.duration_minutes ?? '',
      saved_workout: templateName.get(day.template_id) ?? '',
      notes: day.notes ?? '',
    }
    const dayExercises = exercisesByDay.get(day.id) ?? []
    const dayComplexes = complexesByDay.get(day.id) ?? []
    // Top-level items in the order they were shown; complexes are numbered per day
    const items = [
      ...dayExercises.filter(ex => !ex.complex_id).map(row => ({ row, exercises: [row], complex: null })),
      ...dayComplexes.map(row => ({
        row,
        complex: row,
        exercises: dayExercises
          .filter(ex => ex.complex_id === row.id)
          .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0)),
      })),
    ].sort((a, b) => byOrder(a.row, b.row))

    let complexNo = 0
    let dayRows = 0
    for (const item of items) {
      if (item.complex) complexNo++
      const complexRounds = item.complex ? (item.complex.rounds ?? 0) : 1
      for (const ex of item.exercises) {
        const sets = (ex.exercise_sets ?? [])
          .filter(s => s.reps != null || s.duration_seconds != null)
          .sort((a, b) => (a.set_number ?? 0) - (b.set_number ?? 0))
        sets.forEach((s, i) => {
          const w = effectiveSetWeight(ex.weight_type, ex.weight_kg, s.weight_type, s.weight_kg)
          const rounds = s.rounds ?? 1
          rows.push({
            ...dayCols,
            section: item.row.is_auxiliary ? 'auxiliary' : 'main',
            complex: item.complex ? complexNo : '',
            complex_rounds: item.complex ? complexRounds : '',
            exercise: ex.exercise_name ?? '',
            set: i + 1,
            reps: s.reps ?? '',
            seconds: s.duration_seconds ?? '',
            rounds,
            weight_type: w.type,
            weight_kg: w.kg ?? '',
            total_reps: s.reps != null ? s.reps * rounds * complexRounds : '',
            total_seconds: s.duration_seconds != null ? s.duration_seconds * rounds * complexRounds : '',
          })
          dayRows++
        })
      }
    }
    // A day with only notes or a duration still gets its line
    if (dayRows === 0 && (day.notes || day.duration_minutes || day.submitted)) rows.push({ ...dayCols })
  }
  return rows
}

// Text that starts with = + - or @ would be run as a formula by Excel or Sheets when the
// file is opened (a note like "=HYPERLINK(...)"). A leading apostrophe makes it plain
// text. Numbers are left as numbers.
const cell = (value) => {
  let text = value == null ? '' : String(value)
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function toCsv(rows) {
  const lines = [COLUMNS.join(','), ...rows.map(r => COLUMNS.map(c => cell(r[c])).join(','))]
  // The BOM makes Excel read accents and symbols correctly
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}

// Hand the file to the phone's share sheet (Save to Files, AirDrop, mail…), or download
// it where sharing files isn't available. Call from a tap.
export async function saveCsvFile(csv, filename) {
  const file = new File([csv], filename, { type: 'text/csv' })
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Train Log export' })
      return
    } catch (e) {
      if (e?.name === 'AbortError') return   // closed the share sheet
    }
  }
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
