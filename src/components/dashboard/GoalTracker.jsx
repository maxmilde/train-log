import { ChevronRight, Trophy } from 'lucide-react'
import { pct, difficultyFor, UNRATED_BG } from '../../lib/utils'
import { compareWithBest } from '../../lib/volumeCompare'

const TRACK_STYLES = {
  ahead:      { color: 'text-green-400',  dot: 'bg-green-400',  label: 'Ahead' },
  'on-track': { color: 'text-blue-400',   dot: 'bg-blue-400',   label: 'On track' },
  behind:     { color: 'text-orange-400', dot: 'bg-orange-400', label: 'Behind' },
}

const fmtLoad = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)))

// The top of the Dashboard: this week (days trained, volume and how it compares),
// this month and this year against the weekly goal, and the goal itself.
export default function GoalTracker({ stats, weeklyGoal, weekVolume, onOpenVolume, onGoalChange }) {
  const { week, month, year } = stats
  const track = TRACK_STYLES[year.track] ?? TRACK_STYLES['on-track']

  return (
    <div className="px-4 py-2 space-y-3">
      {/* This week: days, workouts and volume in one card; tap for the Volume tab */}
      <button
        type="button"
        onClick={onOpenVolume}
        className="w-full text-left bg-gray-800 rounded-xl p-3 active:bg-gray-700 transition-colors"
      >
        <div className="flex items-center justify-between mb-2">
          <p className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">This week</p>
          <ChevronRight size={14} className="text-gray-600" />
        </div>
        <div className="flex gap-1.5">
          {week.labels.map((d, i) => {
            // Done days take their difficulty colour, same as the heatmap
            const diff = difficultyFor(d.difficulty)
            const doneClass = diff ? `${diff.bg} ${diff.onBg}` : `${UNRATED_BG} text-white`
            return (
              <div key={i} className="flex flex-col items-center gap-1 flex-1">
                <span className="text-[10px] text-gray-500">{d.label}</span>
                <span
                  className={`
                    h-6 w-6 rounded-full flex items-center justify-center text-xs font-bold
                    ${d.done
                      ? doneClass
                      : d.isFuture
                        ? 'border border-gray-700 text-gray-700'
                        : 'border border-gray-600 text-gray-600'}
                  `}
                >
                  {d.done ? '✓' : ''}
                </span>
              </div>
            )
          })}
        </div>
        <p className="text-sm text-gray-100 mt-3 tabular-nums">
          <span className="font-semibold">{week.done}/{weeklyGoal} workouts</span>
          {weekVolume?.totals.reps > 0 && (
            <span className="text-gray-400">
              {' · '}{weekVolume.totals.reps} reps
              {weekVolume.totals.load > 0 && ` · ${fmtLoad(weekVolume.totals.load)} load`}
            </span>
          )}
        </p>
        <WeekComparison data={weekVolume} />
      </button>

      {/* This month + This year side by side */}
      <div className="grid grid-cols-2 gap-3">
        <Card title="This month">
          <ProgressBar value={month.done} max={month.goal} />
          <p className="text-xs text-gray-400 mt-1.5">
            {month.done}/{month.goal} <span className="text-gray-600">({pct(month.done, month.goal)}%)</span>
          </p>
        </Card>

        <Card title="This year">
          <ProgressBar value={year.done} max={year.expected} />
          <p className="text-xs text-gray-400 mt-1.5">
            {year.done}/{year.expected} <span className="text-gray-600">expected</span>
          </p>
          <div className="flex items-center gap-1 mt-1">
            <span className={`h-1.5 w-1.5 rounded-full ${track.dot}`} />
            <span className={`text-xs ${track.color}`}>{track.label}</span>
          </div>
        </Card>
      </div>

      {/* Goal setter */}
      <div className="flex items-center justify-between bg-gray-800 rounded-xl px-4 py-3">
        <span className="text-sm text-gray-300">Weekly goal</span>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onGoalChange(Math.max(1, weeklyGoal - 1))}
            aria-label="Fewer workouts a week"
            className="h-8 w-8 rounded-full bg-gray-700 text-gray-100 text-lg font-bold
                       flex items-center justify-center active:bg-gray-600"
          >
            −
          </button>
          <span className="text-lg font-bold text-green-400 w-6 text-center">{weeklyGoal}</span>
          <button
            type="button"
            onClick={() => onGoalChange(Math.min(7, weeklyGoal + 1))}
            aria-label="More workouts a week"
            className="h-8 w-8 rounded-full bg-gray-700 text-gray-100 text-lg font-bold
                       flex items-center justify-center active:bg-gray-600"
          >
            +
          </button>
        </div>
      </div>
    </div>
  )
}

// How this week's volume stands against the best week at the same point
function WeekComparison({ data }) {
  if (!data) return null
  const { totals, bestEver, elapsed } = data
  const useLoad = totals.load > 0 || (bestEver.load ?? 0) > 0
  const metric = (t) => (useLoad ? t?.load : t?.reps) ?? 0
  const result = compareWithBest({
    current: metric(totals), best: metric(bestEver), bestByNow: metric(bestEver.byNow), running: !!elapsed,
  })
  if (!result) return null
  const text = result.kind === 'best' ? 'New best week!'
    : result.kind === 'ahead' ? `Ahead of your best week, which had nothing by ${elapsed.label}`
    : result.kind === 'pace' ? `${result.pct}% of your best week by ${elapsed.label}`
    : `${result.pct}% of your best week`
  const good = result.kind === 'best' || result.kind === 'ahead' || result.pct >= 100
  return (
    <p className={`text-[11px] mt-0.5 flex items-center gap-1
      ${result.kind === 'best' ? 'text-yellow-500' : good ? 'text-green-400' : 'text-gray-500'}`}>
      {result.kind === 'best' && <Trophy size={11} />}
      {text}
    </p>
  )
}

function ProgressBar({ value, max }) {
  const w = pct(value, max)
  return (
    <div className="h-1.5 rounded-full bg-gray-700 overflow-hidden">
      <div
        className="h-full rounded-full bg-green-500 transition-all duration-500"
        style={{ width: `${w}%` }}
      />
    </div>
  )
}

function Card({ title, children }) {
  return (
    <div className="bg-gray-800 rounded-xl p-3">
      <p className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-2">{title}</p>
      {children}
    </div>
  )
}
