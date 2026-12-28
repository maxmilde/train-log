import { useState, useMemo } from 'react'
import { Bar } from 'react-chartjs-2'
import {
  weightLabelFor, repsAreParSide, effectiveSetWeight, formatSeconds, formatDay,
} from '../../lib/utils'
import { weightsUsed, progressPoints, personalBests } from '../../lib/exerciseProgress'

// Timed exercises (planks, carries) hold seconds where others hold reps
function amountLabel(amount, weightType, timed = false) {
  if (amount == null) return '—'
  if (timed) return formatSeconds(amount)
  return repsAreParSide(weightType) ? `${amount}/${amount}` : `${amount}`
}

// One exercise's personal bests, progress over time and full history.
// `history` comes from getExerciseHistory (oldest first).
export default function ExerciseHistory({ history }) {
  const timed = history.some(e => e.timed)
  const pbList = useMemo(() => personalBests(history), [history])

  if (history.length === 0) {
    return <p className="text-gray-600 text-sm text-center py-12">Nothing logged for this exercise yet</p>
  }

  return (
    <div className="space-y-4">
      <ProgressChart history={history} timed={timed} />

      {/* Personal bests — one card per weight */}
      {pbList.length > 0 && (
        <div className="space-y-2">
          <p className="text-[10px] text-blue-400 uppercase tracking-wider font-semibold px-1">Personal bests</p>
          {pbList.map((pb, idx) => (
            <div key={idx} className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3 space-y-1.5">
              <p className="text-blue-300 text-xs font-semibold">{weightLabelFor(pb.weight_type, pb.weight_kg)}</p>
              <div className="flex justify-between items-baseline">
                <p className="text-blue-200 text-sm">
                  {pb.timed ? 'Most time in a day' : 'Most in a day'}:{' '}
                  <span className="font-bold">
                    {amountLabel(pb.maxTotal, pb.weight_type, pb.timed)}{pb.timed ? '' : ' reps'}
                  </span>
                </p>
                <p className="text-blue-500 text-[11px]">{formatDay(pb.totalDate)}</p>
              </div>
              <div className="flex justify-between items-baseline">
                <p className="text-blue-200 text-sm">
                  {pb.timed ? 'Longest' : 'Best set'}:{' '}
                  <span className="font-bold">{amountLabel(pb.maxSet, pb.weight_type, pb.timed)}</span>
                </p>
                <p className="text-blue-500 text-[11px]">{formatDay(pb.setDate)}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Every time it was logged, newest first */}
      <div className="space-y-2">
        <p className="text-xs text-gray-500 uppercase tracking-wider px-1">History</p>
        {[...history].reverse().map((entry, i) => <HistoryEntry key={i} entry={entry} />)}
      </div>
    </div>
  )
}

function HistoryEntry({ entry }) {
  const total = entry.sets.reduce(
    (sum, s) => sum + (s.reps ?? 0) * (s.rounds ?? 1) * (s.complex_rounds ?? 1), 0)
  // The weight shown is the one each set was really done at (it lives on the set)
  const weightOf = (s) => effectiveSetWeight(entry.weight_type, entry.weight_kg, s.weight_type, s.weight_kg)
  let previous = null

  return (
    <div className="bg-gray-800 rounded-xl px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm text-gray-100 font-medium">
          {entry.timed ? `${formatSeconds(total)} total` : `${total} reps`}
          <span className="text-gray-500 font-normal">
            {' · '}{entry.sets.length} set{entry.sets.length !== 1 ? 's' : ''}
            {/* Inside a complex each round repeats the set */}
            {entry.in_complex && ` × ${entry.complex_rounds} round${entry.complex_rounds !== 1 ? 's' : ''} in a complex`}
          </span>
        </p>
        <p className="text-xs text-gray-500 flex-shrink-0">{formatDay(entry.date, { weekday: true })}</p>
      </div>

      {/* Set by set; the weight is named where it changes */}
      <div className="flex gap-1.5 mt-2 flex-wrap">
        {entry.sets.map((s, si) => {
          const w = weightOf(s)
          const label = weightLabelFor(w.type, w.kg)
          const showLabel = label !== previous
          previous = label
          const rounds = s.rounds ?? 1
          return (
            <span key={si} className="contents">
              {showLabel && (
                <span className="text-[11px] text-blue-400 bg-blue-950/40 border border-blue-900/50 rounded-md px-1.5 py-0.5">
                  {label}
                </span>
              )}
              <span className="text-[11px] bg-gray-700 text-gray-200 rounded-md px-1.5 py-0.5 tabular-nums">
                {amountLabel(s.reps, w.type, entry.timed)}
                {rounds > 1 && <span className="text-green-400">×{rounds}</span>}
              </span>
            </span>
          )
        })}
      </div>
    </div>
  )
}

// Bars: what you did each day. Line: the best single set that day.
function ProgressChart({ history, timed }) {
  const weights = useMemo(() => weightsUsed(history), [history])
  const [picked, setPicked] = useState(null)   // a weight key, or null for all weights
  const onlyKey = weights.some(w => w.key === picked) ? picked : null
  const points = useMemo(() => progressPoints(history, onlyKey), [history, onlyKey])

  if (progressPoints(history).length < 2) return null   // one day isn't a trend

  const unit = timed ? 'sec' : 'reps'
  const data = {
    labels: points.map(p => formatDay(p.date)),
    datasets: [
      {
        type: 'line',
        label: timed ? 'Longest' : 'Best set',
        data: points.map(p => p.best),
        borderColor: '#60a5fa',
        backgroundColor: '#60a5fa',
        borderWidth: 2,
        pointRadius: points.length > 40 ? 0 : 2,
        tension: 0.25,
      },
      {
        type: 'bar',
        label: 'Day total',
        data: points.map(p => p.total),
        backgroundColor: '#166534',
        borderRadius: 3,
        borderSkipped: false,
      },
    ],
  }
  const options = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: ctx => `${ctx.dataset.label}: ${timed ? formatSeconds(ctx.parsed.y) : ctx.parsed.y}`,
        },
      },
    },
    scales: {
      x: { ticks: { color: '#6b7280', font: { size: 9 }, maxTicksLimit: 6, maxRotation: 0 }, grid: { display: false } },
      y: { ticks: { color: '#6b7280', font: { size: 9 } }, grid: { color: '#1f2937' }, beginAtZero: true },
    },
  }

  const chip = (key, label) => (
    <button
      key={key ?? 'all'}
      type="button"
      onClick={() => setPicked(key)}
      aria-pressed={onlyKey === key}
      className={`text-[11px] rounded-md px-2 py-1 flex-shrink-0 transition-colors
        ${onlyKey === key ? 'bg-green-700 text-white' : 'bg-gray-700 text-gray-400 active:text-gray-200'}`}
    >
      {label}
    </button>
  )

  return (
    <div className="bg-gray-800 rounded-2xl p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[10px] text-gray-500 uppercase tracking-wider">Progress · {unit} per day</p>
        <p className="text-[10px] text-gray-500 flex items-center gap-3">
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-green-800" />day total</span>
          <span className="flex items-center gap-1"><span className="h-0.5 w-3 bg-blue-400" />{timed ? 'longest' : 'best set'}</span>
        </p>
      </div>
      {/* One weight at a time, when it's been done at several */}
      {weights.length > 1 && (
        <div className="flex gap-1.5 overflow-x-auto scrollbar-none">
          {chip(null, 'All weights')}
          {weights.map(w => chip(w.key, w.label))}
        </div>
      )}
      <div style={{ height: 170 }}>
        {points.length > 0
          ? <Bar data={data} options={options} />
          : <p className="text-gray-600 text-sm text-center pt-12">Nothing at this weight</p>}
      </div>
    </div>
  )
}
