import { useSyncExternalStore } from 'react'
import { usePendingSaves } from '../../hooks/usePendingSaves'
import { retryPending } from '../../lib/saveQueue'
import { subscribeUpdate, updateReady, applyUpdate } from '../../lib/pwa'

// Shown above every screen: edits that haven't reached the database yet, and a new
// version of the app waiting to be switched to.
export default function StatusBanners() {
  const pending = usePendingSaves()
  const update = useSyncExternalStore(subscribeUpdate, updateReady)
  if (pending === 0 && !update) return null

  return (
    <div
      className="flex-shrink-0 px-4 pb-1 space-y-2"
      style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}
    >
      {pending > 0 && (
        <div className="rounded-xl bg-red-950 border border-red-900 px-3 py-2 flex items-center gap-2">
          <span className="text-xs text-red-300 flex-1">
            {pending} change{pending !== 1 ? 's' : ''} not saved yet. Keep the app open; it retries by itself.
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
      {update && (
        <div className="rounded-xl bg-gray-800 border border-green-800 px-3 py-2 flex items-center gap-2">
          <span className="text-xs text-gray-300 flex-1">A new version of Train Log is ready.</span>
          <button
            type="button"
            onClick={applyUpdate}
            className="text-xs font-semibold text-white bg-green-600 rounded-lg px-3 py-1.5 active:bg-green-500"
          >
            Update
          </button>
        </div>
      )}
    </div>
  )
}
