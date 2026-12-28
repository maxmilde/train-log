import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { startOfWeek } from 'date-fns'
import { BarChart2, Trophy, ChevronRight, ChevronLeft, Download } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import {
  getDaysInRange, getFirstYear, getSettings, upsertSettings, getVolumeAnalytics, getExportData,
} from '../lib/db'
import { calcGoalStats, isWorkoutDay, toDateStr } from '../lib/utils'
import { buildExportRows, toCsv, saveCsvFile } from '../lib/exportCsv'
import YearHeatmap from '../components/calendar/YearHeatmap'
import GoalTracker from '../components/dashboard/GoalTracker'
import DurationChart from '../components/dashboard/DurationChart'
import MonthlyChart from '../components/progress/Charts'

export default function DashboardPage() {
  const { user } = useAuth()
  const thisYear = new Date().getFullYear()

  // The goal cards always show now; the heatmap and charts follow the year picked
  const [viewYear, setViewYear]   = useState(thisYear)
  const [currentDays, setCurrentDays] = useState([])   // this year, plus the rest of this week
  const [pastYears, setPastYears] = useState({})       // year -> days, loaded when picked
  const [firstYear, setFirstYear] = useState(thisYear)
  const [settings, setSettings]   = useState({ weekly_goal: 4 })
  const [loading, setLoading]     = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [weekVolume, setWeekVolume] = useState(null)
  const navigate = useNavigate()

  const load = useCallback(() => {
    if (!user) return
    setLoading(true)
    setLoadError(false)
    // "This Week" can start in the previous year (the first days of January), so the
    // range begins at whichever comes first: this Monday or 1 January.
    const weekStart = toDateStr(startOfWeek(new Date(), { weekStartsOn: 1 }))
    const yearStart = `${thisYear}-01-01`
    Promise.all([
      getDaysInRange(user.id, weekStart < yearStart ? weekStart : yearStart, `${thisYear}-12-31`),
      getSettings(user.id),
    ]).then(([days, cfg]) => {
      setCurrentDays(days)
      if (cfg) setSettings(prev => ({ ...prev, ...cfg, weekly_goal: cfg.weekly_goal ?? prev.weekly_goal }))
      setLoading(false)
    }).catch(err => {
      console.error('Dashboard load error:', err)
      setLoadError(true)
      setLoading(false)
    })
    getFirstYear(user.id)
      .then(y => { if (y) setFirstYear(Math.min(y, thisYear)) })
      .catch(err => console.error('First year:', err))
    // Small volume teaser fetch (async, doesn't block Dashboard render)
    getVolumeAnalytics(user.id, 'week', new Date())
      .then(setWeekVolume)
      .catch(err => console.error('Volume teaser:', err))
  }, [user, thisYear])

  useEffect(() => { load() }, [load])

  // An earlier year is fetched the first time it's opened
  useEffect(() => {
    if (!user || viewYear === thisYear || pastYears[viewYear]) return
    let cancelled = false
    getDaysInRange(user.id, `${viewYear}-01-01`, `${viewYear}-12-31`)
      .then(days => { if (!cancelled) setPastYears(prev => ({ ...prev, [viewYear]: days })) })
      .catch(err => console.error('Year load error:', err))
    return () => { cancelled = true }
  }, [user, viewYear, thisYear, pastYears])

  const yearLoaded = viewYear === thisYear || !!pastYears[viewYear]
  const yearDays = viewYear === thisYear
    ? currentDays.filter(d => d.date.startsWith(`${thisYear}-`))
    : (pastYears[viewYear] ?? [])
  const dayMap = new Map(yearDays.map(d => [d.date, d]))
  const stats  = calcGoalStats(currentDays, settings.weekly_goal)

  async function handleGoalChange(newGoal) {
    setSettings(prev => ({ ...prev, weekly_goal: newGoal }))
    try {
      await upsertSettings(user.id, { weekly_goal: newGoal })
    } catch (err) {
      console.error('Failed to save goal:', err)
    }
  }

  // Totals for the Duration section: the same days the chart above them counts
  const workoutsWithDuration = yearDays.filter(d => isWorkoutDay(d) && d.submitted && d.duration_minutes)
  const totalMins = workoutsWithDuration.reduce((a, d) => a + d.duration_minutes, 0)
  const avgMin = workoutsWithDuration.length > 0
    ? Math.round(totalMins / workoutsWithDuration.length)
    : 0
  const totalHM = `${Math.floor(totalMins / 60)}:${String(totalMins % 60).padStart(2, '0')}`

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="animate-spin h-8 w-8 rounded-full border-2 border-green-500 border-t-transparent" />
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
        <p className="text-sm text-gray-400">Couldn't load your dashboard. Check your connection.</p>
        <button
          type="button"
          onClick={load}
          className="px-5 py-2.5 rounded-xl bg-green-600 text-white text-sm font-semibold active:bg-green-500"
        >
          Try again
        </button>
      </div>
    )
  }

  const canGoBack = viewYear > firstYear
  const canGoForward = viewYear < thisYear

  return (
    <div className="h-full overflow-y-auto scroll-panel">
      {/* Header */}
      <div
        className="px-4 pb-2 pt-4 flex items-center justify-between"
        style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}
      >
        <h1 className="text-xl font-bold text-gray-100">Train Log</h1>
      </div>

      {/* Goal tracker */}
      <GoalTracker
        stats={stats}
        weeklyGoal={settings.weekly_goal}
        onGoalChange={handleGoalChange}
      />

      {/* Divider */}
      <div className="mx-4 my-3 border-t border-gray-800" />

      {/* Year heatmap, with the year picker that also drives the charts below */}
      <div className="px-1">
        <div className="flex items-center justify-between px-3 mb-2">
          <p className="text-xs text-gray-500 uppercase tracking-wider">Year overview</p>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setViewYear(y => y - 1)}
              disabled={!canGoBack}
              className={`p-1.5 rounded-lg ${canGoBack ? 'text-gray-300 active:bg-gray-800' : 'text-gray-700'}`}
              aria-label="Previous year"
            >
              <ChevronLeft size={16} />
            </button>
            <span className="text-sm font-semibold text-gray-200 tabular-nums w-10 text-center">{viewYear}</span>
            <button
              type="button"
              onClick={() => setViewYear(y => y + 1)}
              disabled={!canGoForward}
              className={`p-1.5 rounded-lg ${canGoForward ? 'text-gray-300 active:bg-gray-800' : 'text-gray-700'}`}
              aria-label="Next year"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
        <div className={yearLoaded ? '' : 'opacity-40'}>
          <YearHeatmap year={viewYear} dayMap={dayMap} />
        </div>
      </div>

      {/* Volume teaser (this week) — links to Library › Volume */}
      {weekVolume && weekVolume.totals.reps > 0 && (
        <div className="px-4 mt-5">
          <VolumeTeaser data={weekVolume} onClick={() => navigate('/library')} />
        </div>
      )}

      {/* Duration section (moved from Progress > Duration) */}
      <div className="px-4 mt-5 space-y-3">
        <p className="text-xs text-gray-500 uppercase tracking-wider px-1">Duration · {viewYear}</p>
        <DurationChart days={yearDays} />
        <div className="grid grid-cols-2 gap-3">
          <StatCard label="Total time" value={totalHM} unit="hours" />
          <StatCard label="Avg duration" value={avgMin} unit="min / session" />
        </div>
      </div>

      {/* Monthly section (moved from Progress > Monthly) */}
      <div className="px-4 mt-5 space-y-3">
        <p className="text-xs text-gray-500 uppercase tracking-wider px-1">Monthly</p>
        <MonthlyChart days={yearDays} year={viewYear} />
      </div>

      <div className="px-4 mt-5 pb-6">
        <ExportData userId={user.id} />
      </div>
    </div>
  )
}

// Download everything as a spreadsheet. Two taps on purpose: the first gathers the data,
// the second hands the finished file to the phone (which only allows that from a tap).
function ExportData({ userId }) {
  const [state, setState] = useState({ step: 'idle' })   // idle | loading | ready | error

  async function prepare() {
    setState({ step: 'loading' })
    try {
      const rows = buildExportRows(await getExportData(userId))
      setState({ step: 'ready', csv: toCsv(rows), count: rows.length })
    } catch (e) {
      console.error('Export:', e)
      setState({ step: 'error' })
    }
  }

  const ready = state.step === 'ready'
  return (
    <div className="bg-gray-800 rounded-xl p-4 space-y-2">
      <p className="text-[10px] text-gray-500 uppercase tracking-wider">Your data</p>
      <button
        type="button"
        disabled={state.step === 'loading'}
        onClick={ready
          ? () => saveCsvFile(state.csv, `train-log-${toDateStr(new Date())}.csv`)
          : prepare}
        className={`w-full py-3 rounded-xl text-sm font-medium flex items-center justify-center gap-2
                    disabled:opacity-50 transition-colors
                    ${ready ? 'bg-green-600 text-white active:bg-green-500' : 'bg-gray-700 text-gray-200 active:bg-gray-600'}`}
      >
        <Download size={14} />
        {state.step === 'loading' ? 'Preparing…'
          : ready ? `Save file (${state.count} rows)`
          : 'Export everything as a spreadsheet'}
      </button>
      <p className="text-[11px] text-gray-500">
        {state.step === 'error'
          ? "Couldn't prepare the file. Check your connection and try again."
          : 'A CSV file with one row per set, for Excel, Numbers or a backup.'}
      </p>
    </div>
  )
}

function StatCard({ label, value, unit }) {
  return (
    <div className="bg-gray-800 rounded-xl p-4">
      <p className="text-[10px] text-gray-500 uppercase tracking-wider mb-1">{label}</p>
      <p className="text-2xl font-bold text-gray-100">{value}</p>
      <p className="text-xs text-gray-600">{unit}</p>
    </div>
  )
}

function VolumeTeaser({ data, onClick }) {
  const { totals, bestEver } = data
  const bestMetric = bestEver.load > 0 ? bestEver.load : bestEver.reps
  const currentMetric = totals.load > 0 ? totals.load : totals.reps
  const pctOfBest = bestMetric > 0 ? Math.round((currentMetric / bestMetric) * 100) : 0
  const isBestEver = pctOfBest >= 100 && currentMetric > 0

  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full bg-gray-800 rounded-xl p-4 flex items-center gap-3
                 active:bg-gray-750 transition-colors text-left"
    >
      <div className="p-2 rounded-lg bg-green-900/40">
        <BarChart2 size={18} className="text-green-400" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-[10px] text-gray-500 uppercase tracking-wider">This week</p>
        <p className="text-lg font-bold text-gray-100 tabular-nums">
          {totals.reps} reps
          {totals.load > 0 && <span className="text-sm text-gray-400 font-medium ml-2">· {totals.load >= 1000 ? (totals.load / 1000).toFixed(1) + 'k' : totals.load} load</span>}
        </p>
        {bestMetric > 0 && (
          <p className={`text-[11px] mt-0.5 flex items-center gap-1 ${isBestEver ? 'text-yellow-500' : pctOfBest >= 90 ? 'text-green-400' : 'text-gray-500'}`}>
            {isBestEver && <Trophy size={11} />}
            {isBestEver ? 'New best week!' : `${pctOfBest}% of best week`}
          </p>
        )}
      </div>
      <ChevronRight size={16} className="text-gray-600 flex-shrink-0" />
    </button>
  )
}
