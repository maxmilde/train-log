import { Bar } from 'react-chartjs-2'
import { buildMonthlyCount } from '../../lib/utils'

const CHART_OPTIONS = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: { display: false },
    tooltip: {
      callbacks: { label: ctx => `${ctx.parsed.y} workouts` }
    }
  },
  scales: {
    x: {
      ticks: { color: '#6b7280', font: { size: 10 } },
      grid:  { color: '#1f2937' },
    },
    y: {
      ticks: { color: '#6b7280', font: { size: 10 }, stepSize: 1 },
      grid:  { color: '#1f2937' },
      beginAtZero: true,
    }
  }
}

export default function MonthlyChart({ days, year }) {
  const { labels, values } = buildMonthlyCount(days, year)
  const total = values.reduce((a, b) => a + b, 0)

  const data = {
    labels,
    datasets: [{
      data: values,
      backgroundColor: values.map((v, i) => {
        const now = new Date()
        return i === now.getMonth() && year === now.getFullYear()
          ? '#22c55e'   // current month: bright green
          : '#166534'   // past months: dark green
      }),
      borderRadius: 4,
      borderSkipped: false,
    }]
  }

  const now = new Date()
  const months = year === now.getFullYear() ? now.getMonth() + 1 : 12
  const average = total > 0 ? Math.round((total / months) * 10) / 10 : 0

  return (
    <div className="bg-gray-800 rounded-xl p-4">
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <p className="text-xs text-gray-500 uppercase tracking-wider">Workouts per month</p>
        {total > 0 && (
          <p className="text-[11px] text-gray-500 tabular-nums">
            avg {average} · best {Math.max(...values)}
          </p>
        )}
      </div>
      {total === 0 ? (
        <p className="text-gray-600 text-sm text-center py-8">No workout data yet</p>
      ) : (
        <div style={{ height: 160 }}>
          <Bar data={data} options={CHART_OPTIONS} />
        </div>
      )}
    </div>
  )
}
