import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { startOfWeek } from 'date-fns'
import { ChevronRight, ChevronLeft, Settings } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import {
  getDaysInRange, getFirstYear, getSettings, upsertSettings, getVolumeAnalytics,
} from '../lib/db'
import { calcGoalStats, isWorkoutDay, toDateStr } from '../lib/utils'
import YearHeatmap from '../components/calendar/YearHeatmap'
import GoalTracker from '../components/dashboard/GoalTracker'
import SettingsSheet from '../components/dashboard/SettingsSheet'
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
  const [settings, setSettings]   = useState({ weekly_goal: null })   // null = no goal
  const [showSettings, setShowSettings] = useState(false)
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
      setSettings({ weekly_goal: cfg?.weekly_goal ?? null })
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
        <button
          type="button"
          onClick={() => setShowSettings(true)}
          aria-label="Settings"
          className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center text-gray-500 active:text-gray-200"
        >
          <Settings size={20} />
        </button>
      </div>

      {/* This week, month and year */}
      <GoalTracker
        stats={stats}
        weeklyGoal={settings.weekly_goal}
        weekVolume={weekVolume}
        onOpenVolume={() => navigate('/library')}
      />
      {showSettings && (
        <SettingsSheet
          weeklyGoal={settings.weekly_goal}
          onGoalChange={handleGoalChange}
          onClose={() => setShowSettings(false)}
        />
      )}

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

      {/* Duration and workouts per month, for the year picked above */}
      <div className="px-4 mt-5 space-y-3 pb-6">
        <p className="text-xs text-gray-500 uppercase tracking-wider px-1">Trends · {viewYear}</p>
        <DurationChart days={yearDays} />
        <div className="grid grid-cols-2 gap-3">
          <StatCard label="Total time">
            <Amount value={Math.floor(totalMins / 60)} unit="h" />{' '}
            <Amount value={String(totalMins % 60).padStart(2, '0')} unit="min" />
          </StatCard>
          <StatCard label="Average session">
            <Amount value={avgMin} unit="min" />
          </StatCard>
        </div>
        <MonthlyChart days={yearDays} year={viewYear} />
      </div>
    </div>
  )
}

function StatCard({ label, children }) {
  return (
    <div className="bg-gray-800 rounded-xl p-4">
      <p className="text-[10px] text-gray-500 uppercase tracking-wider mb-1">{label}</p>
      <p className="text-gray-100 tabular-nums">{children}</p>
    </div>
  )
}

// A big number with its unit small beside it: 92 h 07 min
function Amount({ value, unit }) {
  return (
    <>
      <span className="text-2xl font-bold">{value}</span>
      <span className="text-xs text-gray-500 ml-1">{unit}</span>
    </>
  )
}
