import { useState, useEffect, useCallback, useMemo } from 'react'
import { Bar } from 'react-chartjs-2'
import { ChevronLeft, ChevronRight, Trophy, TrendingUp, TrendingDown, BarChart2 } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { getVolumeAnalytics } from '../../lib/db'
import { useMuscles } from '../../context/MuscleContext'
import { muscleSets } from '../../lib/muscles'
import MuscleCard from '../muscles/MuscleCard'
import MuscleEditor from '../muscles/MuscleEditor'
import { shiftPeriod, getPeriodKey, formatDay, weightLabelFor } from '../../lib/utils'
import { compareWithBest } from '../../lib/volumeCompare'

const GRANULARITIES = [
  { id: 'day',   label: 'Day' },
  { id: 'week',  label: 'Week' },
  { id: 'month', label: 'Month' },
]

// Load numbers can get very large — format 8420 → "8.4k"
function fmtLoad(n) {
  if (!n || n === 0) return '0'
  if (n < 1000) return String(Math.round(n))
  if (n < 10000) return (n / 1000).toFixed(1) + 'k'
  return Math.round(n / 1000) + 'k'
}
function bucketLabel(b) {
  if (b.isBW) return 'BW'
  if (b.type === 'vest') return 'Vest'
  return b.type === 'double' ? `2×${b.weight}kg` : `${b.weight}kg`
}

// "62% of your best week by Tuesday" / "75% of best week" / trophy
function Comparison({ result, granularity, elapsed, detail, short = false }) {
  if (!result) return null
  const your = short ? '' : 'your '
  if (result.kind === 'best') {
    return (
      <span className="text-yellow-500 font-semibold flex items-center gap-1">
        <Trophy size={short ? 11 : 14} /> New best {granularity}!
      </span>
    )
  }
  if (result.kind === 'ahead') {
    return <span className="text-green-400">Ahead of {your}best {granularity}, which had nothing by {elapsed.label}</span>
  }
  const good = result.pct >= (result.kind === 'pace' ? 100 : 90)
  return (
    <span className={good ? 'text-green-400' : short ? 'text-gray-500' : 'text-gray-400'}>
      {result.pct}% of {your}best {granularity}{result.kind === 'pace' ? ` by ${elapsed.label}` : ''}
      {detail && <span className="text-gray-500"> ({detail})</span>}
    </span>
  )
}

export default function VolumeAnalytics() {
  const { user } = useAuth()
  const [granularity, setGranularity] = useState('week')
  const [refDate, setRefDate] = useState(() => new Date())
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const { saved } = useMuscles()
  const [classifying, setClassifying] = useState(null)

  const load = useCallback(async () => {
    if (!user) return
    setLoading(true)
    setError(null)
    try {
      const d = await getVolumeAnalytics(user.id, granularity, refDate)
      setData(d)
    } catch (e) {
      console.error('Volume analytics:', e)
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [user, granularity, refDate])

  useEffect(() => { load() }, [load])

  const navigate = (delta) => setRefDate(shiftPeriod(granularity, refDate, delta))
  const goToNow  = () => setRefDate(new Date())

  // "Now" = the reference period matches today's period at the current granularity.
  const isNow = useMemo(() => {
    if (!data) return true
    const todayKey   = getPeriodKey(data.granularity, new Date())
    const currentKey = data.chart.find(c => c.isCurrent)?.key
    return todayKey === currentKey
  }, [data])

  if (loading && !data) {
    return (
      <div className="flex justify-center py-12">
        <div className="animate-spin h-6 w-6 rounded-full border-2 border-green-500 border-t-transparent" />
      </div>
    )
  }
  if (error) {
    return <div className="bg-red-950 border border-red-900 rounded-xl px-4 py-3 text-red-300 text-sm">{error}</div>
  }
  if (!data) return null

  const { totals, bestEver, chart, exercises, elapsed } = data
  // Load when there is any, reps for an all-bodyweight history
  const useLoad = totals.load > 0 || (bestEver.load ?? 0) > 0
  const metric = (t) => (useLoad ? t?.load : t?.reps) ?? 0
  const fmtMetric = (n) => (useLoad ? `${fmtLoad(n)} load` : `${n} reps`)
  const overall = compareWithBest({
    current: metric(totals), best: metric(bestEver), bestByNow: metric(bestEver.byNow), running: !!elapsed,
  })
  const overallDetail = overall?.kind === 'pace'
    ? `it had ${fmtMetric(metric(bestEver.byNow))} by then, ${fmtMetric(metric(bestEver))} in all · ${granularity} of ${formatDay(bestEver.date)}`
    : overall?.kind === 'full'
      ? `${fmtMetric(metric(bestEver))}, ${granularity} of ${formatDay(bestEver.date)}`
      : null

  return (
    <div className="space-y-4">
      {/* Granularity toggle */}
      <div className="flex bg-gray-800 rounded-xl p-1 gap-1">
        {GRANULARITIES.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            onClick={() => setGranularity(id)}
            className={`flex-1 py-2.5 rounded-lg text-sm font-medium transition-colors
              ${granularity === id ? 'bg-green-600 text-white' : 'text-gray-400 active:text-gray-200'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Period navigator */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="p-2 rounded-lg bg-gray-800 active:bg-gray-700 text-gray-300"
          aria-label="Previous period"
        >
          <ChevronLeft size={18} />
        </button>
        <div className="flex-1 text-center">
          <p className="text-sm font-medium text-gray-100">{data.currentLabel}</p>
          {!isNow && (
            <button
              type="button"
              onClick={goToNow}
              className="text-[11px] text-blue-400 active:text-blue-300 mt-0.5"
            >
              Jump to now
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => navigate(1)}
          disabled={isNow}
          className={`p-2 rounded-lg text-gray-300
            ${isNow ? 'bg-gray-800 opacity-40 cursor-default' : 'bg-gray-800 active:bg-gray-700'}`}
          aria-label="Next period"
        >
          <ChevronRight size={18} />
        </button>
      </div>

      {/* Overall summary */}
      <div className="bg-gray-800 rounded-2xl p-4 space-y-2">
        <div className="flex items-baseline gap-2">
          <p className="text-3xl font-bold text-gray-100 tabular-nums">{totals.reps}</p>
          <p className="text-sm text-gray-500">reps</p>
          {useLoad && (
            <>
              <span className="text-gray-700 mx-1">·</span>
              <p className="text-lg font-semibold text-gray-200 tabular-nums">{fmtLoad(totals.load)}</p>
              <p className="text-xs text-gray-500">load</p>
            </>
          )}
        </div>
        <p className="text-xs text-gray-500">
          {totals.sessions} session{totals.sessions !== 1 ? 's' : ''}
        </p>
        {overall && (
          <p className="text-xs pt-1">
            <Comparison result={overall} granularity={granularity} elapsed={elapsed} detail={overallDetail} />
          </p>
        )}
      </div>

      {/* Big chart — last 12 periods */}
      <div className="bg-gray-800 rounded-2xl p-4">
        <p className="text-[10px] text-gray-500 uppercase tracking-wider mb-2">
          Last 12 {granularity === 'day' ? 'days' : granularity === 'week' ? 'weeks' : 'months'} · {useLoad ? 'load' : 'reps'}
        </p>
        <div style={{ height: 160 }}>
          <TopChart chart={chart} useLoad={useLoad} bestEver={useLoad ? bestEver.load : bestEver.reps} />
        </div>
      </div>

      {/* Muscle map for the same period */}
      <MuscleSection
        data={data}
        saved={saved}
        periodName={isNow
          ? (data.granularity === 'day' ? 'today' : `this ${data.granularity}`)
          : `in ${data.currentLabel}`}
        onClassify={setClassifying}
      />
      {classifying && <MuscleEditor name={classifying} onClose={() => setClassifying(null)} />}

      {/* Per-exercise sections */}
      {exercises.length === 0 && (
        <div className="bg-gray-800 rounded-xl p-6 text-center">
          <BarChart2 size={24} className="text-gray-600 mx-auto mb-2" />
          <p className="text-gray-500 text-sm">Nothing logged this {granularity}.</p>
        </div>
      )}

      {exercises.map(ex => (
        <ExerciseSection key={ex.name} exercise={ex} granularity={granularity} elapsed={elapsed} />
      ))}
    </div>
  )
}

function MuscleSection({ data, saved, periodName, onClassify }) {
  const { sets, unclassified } = useMemo(
    () => muscleSets(data.periodExerciseSets, saved),
    [data, saved]
  )
  return (
    <div className="bg-gray-800 rounded-2xl p-4 space-y-2">
      <p className="text-[10px] text-gray-500 uppercase tracking-wider">Muscles · sets {periodName}</p>
      <MuscleCard
        sets={sets}
        unclassified={unclassified}
        untrainedLabel={periodName}
        onClassify={onClassify}
        emptyText={`Nothing logged ${periodName}.`}
      />
    </div>
  )
}

// One exercise in the period: its total on the name line, then a row per weight
// (trend of the last 8 periods, reps at that weight, and how that compares with its best).
function ExerciseSection({ exercise, granularity, elapsed }) {
  const { name, totalReps, totalLoad, allBW, buckets } = exercise
  const several = buckets.length > 1

  return (
    <div className="bg-gray-800 rounded-2xl px-4 py-3 space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-semibold text-gray-100 min-w-0 break-words">{name}</p>
        <p className="text-xs text-gray-400 tabular-nums flex-shrink-0">
          {totalReps} reps
          {!allBW && <span className="text-gray-500"> · {fmtLoad(totalLoad)} load</span>}
        </p>
      </div>
      <div className="space-y-2">
        {buckets.map((b, i) => (
          <BucketRow key={i} bucket={b} granularity={granularity} elapsed={elapsed} showReps={several} />
        ))}
      </div>
    </div>
  )
}

function BucketRow({ bucket, granularity, elapsed, showReps }) {
  const { isBW, currentReps, bestPeriodEver, bestDayInPeriod, sparkline } = bucket
  const useLoad = !isBW
  const metric = (t) => (useLoad ? t?.load : t?.reps) ?? 0
  const bestMetric = metric(bestPeriodEver)
  const result = compareWithBest({
    current: useLoad ? bucket.currentLoad : currentReps,
    best: bestMetric,
    bestByNow: metric(bestPeriodEver.byNow),
    running: !!elapsed,
  })
  const detail = result?.kind === 'full'
    ? `${useLoad ? `${fmtLoad(bestPeriodEver.load)} load` : `${bestPeriodEver.reps} reps`}, ${formatDay(bestPeriodEver.date)}`
    : null
  // Worth a line only when the period's reps came from more than one day
  const showBestDay = granularity !== 'day' && bucket.currentSessions > 1 && bestDayInPeriod.reps > 0

  return (
    <div>
      <div className="flex items-center gap-3">
        <p className="text-xs text-blue-400 w-16 flex-shrink-0">{bucketLabel(bucket)}</p>
        <Sparkline data={sparkline} useLoad={useLoad} max={bestMetric} className="flex-1" />
        {showReps && <p className="text-sm text-gray-100 tabular-nums w-12 text-right">{currentReps}</p>}
      </div>
      <p className="text-[11px] pl-[76px] mt-1">
        {result
          ? <Comparison result={result} granularity={granularity} elapsed={elapsed} detail={detail} short />
          : <span className="text-gray-600">first time at this weight</span>}
        {showBestDay && (
          <span className="text-gray-500">
            {' · '}best day {bestDayInPeriod.reps} ({formatDay(bestDayInPeriod.date, { weekday: true })})
          </span>
        )}
      </p>
    </div>
  )
}

function Sparkline({ data, useLoad, max: propMax, className = '' }) {
  const values = data.map(d => useLoad ? d.load : d.reps)
  // Prefer an explicit max (e.g., bucket's all-time best) so proportions stay
  // stable as the user navigates periods.
  const max = Math.max(1, propMax ?? Math.max(...values))
  return (
    <div className={`flex items-end gap-0.5 h-6 ${className}`}>
      {data.map((d, i) => {
        const v = useLoad ? d.load : d.reps
        const h = Math.max(2, Math.round((v / max) * 22))
        return (
          <div
            key={i}
            className={`flex-1 rounded-sm ${d.isCurrent ? 'bg-green-500' : v > 0 ? 'bg-gray-600' : 'bg-gray-800'}`}
            style={{ height: `${h}px` }}
            title={`${d.label}: ${v}${useLoad ? ' load' : ' reps'}`}
          />
        )
      })}
    </div>
  )
}

function TopChart({ chart, useLoad, bestEver }) {
  const values = chart.map(c => useLoad ? c.load : c.reps)
  const labels = chart.map(c => c.label)
  const colors = chart.map(c => c.isCurrent ? '#22c55e' : '#166534')
  const data = {
    labels,
    datasets: [
      {
        data: values,
        backgroundColor: colors,
        borderRadius: 4,
        borderSkipped: false,
      },
    ],
  }
  const options = {
    responsive: true,
    maintainAspectRatio: false,
    // No animation — otherwise navigating periods makes bars appear to "inflate/deflate".
    animation: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: ctx => useLoad ? `${fmtLoad(ctx.parsed.y)} load` : `${ctx.parsed.y} reps`,
        },
      },
    },
    scales: {
      x: { ticks: { color: '#6b7280', font: { size: 9 } }, grid: { color: '#1f2937' } },
      y: {
        ticks: {
          color: '#6b7280',
          font: { size: 9 },
          callback: (v) => useLoad ? fmtLoad(v) : v,
        },
        grid: { color: '#1f2937' },
        beginAtZero: true,
        // Hard-cap Y at your all-time best (with a little headroom). This keeps the
        // scale stable across period navigation so bar heights are comparable at a glance.
        max: bestEver && bestEver > 0 ? bestEver * 1.05 : undefined,
      },
    },
  }
  return <Bar data={data} options={options} />
}
