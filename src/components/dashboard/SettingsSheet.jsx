import { useState } from 'react'
import { Download, LogOut } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { getExportData } from '../../lib/db'
import { buildExportRows, toCsv, saveCsvFile } from '../../lib/exportCsv'
import { toDateStr } from '../../lib/utils'
import { pendingCount } from '../../lib/saveQueue'
import Modal from '../workout/Modal'

// The things you set once or need rarely, behind the gear on the Dashboard:
// an optional weekly goal, a download of everything you've logged, and signing out.
export default function SettingsSheet({ weeklyGoal, onGoalChange, onClose }) {
  const { user, signOut } = useAuth()
  const hasGoal = weeklyGoal > 0

  function handleSignOut() {
    const unsaved = pendingCount()
    if (unsaved > 0 &&
        !window.confirm(`${unsaved} change${unsaved !== 1 ? 's are' : ' is'} not saved yet and would be lost. Sign out anyway?`)) return
    signOut()
  }

  return (
    <Modal title="Settings" onClose={onClose}>
      <div className="overflow-y-auto p-4 space-y-5">
        {/* Weekly goal */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm text-gray-200">Weekly goal</p>
              <p className="text-[11px] text-gray-500 mt-0.5">
                {hasGoal
                  ? 'This week, month and year are measured against it.'
                  : 'Off: the Dashboard just counts your workouts.'}
              </p>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={() => onGoalChange(hasGoal && weeklyGoal > 1 ? weeklyGoal - 1 : null)}
                disabled={!hasGoal}
                aria-label="Fewer workouts a week"
                className="h-9 w-9 rounded-full bg-gray-700 text-gray-100 text-lg font-bold
                           flex items-center justify-center active:bg-gray-600 disabled:opacity-30"
              >
                −
              </button>
              <span className={`w-8 text-center font-bold tabular-nums ${hasGoal ? 'text-lg text-green-400' : 'text-sm text-gray-500'}`}>
                {hasGoal ? weeklyGoal : 'Off'}
              </span>
              <button
                type="button"
                onClick={() => onGoalChange(hasGoal ? Math.min(7, weeklyGoal + 1) : 1)}
                disabled={weeklyGoal >= 7}
                aria-label="More workouts a week"
                className="h-9 w-9 rounded-full bg-gray-700 text-gray-100 text-lg font-bold
                           flex items-center justify-center active:bg-gray-600 disabled:opacity-30"
              >
                +
              </button>
            </div>
          </div>
        </section>

        <section className="space-y-2 pt-4 border-t border-gray-800">
          <p className="text-sm text-gray-200">Your data</p>
          <ExportData userId={user.id} />
        </section>

        <section className="space-y-2 pt-4 border-t border-gray-800">
          <p className="text-[11px] text-gray-500 break-all">Signed in as {user.email}</p>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full py-3 rounded-xl bg-gray-800 text-gray-200 text-sm font-medium
                       flex items-center justify-center gap-2 active:bg-gray-700"
          >
            <LogOut size={14} />
            Sign out
          </button>
        </section>
      </div>
    </Modal>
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
    <>
      <button
        type="button"
        disabled={state.step === 'loading'}
        onClick={ready
          ? () => saveCsvFile(state.csv, `train-log-${toDateStr(new Date())}.csv`)
          : prepare}
        className={`w-full py-3 rounded-xl text-sm font-medium flex items-center justify-center gap-2
                    disabled:opacity-50 transition-colors
                    ${ready ? 'bg-green-600 text-white active:bg-green-500' : 'bg-gray-800 text-gray-200 active:bg-gray-700'}`}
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
    </>
  )
}
