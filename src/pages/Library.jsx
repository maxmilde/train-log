import { useState } from 'react'
import WorkoutFeed from '../components/progress/WorkoutFeed'
import ExerciseBrowser from '../components/progress/ExerciseBrowser'
import WorkoutSuggest from '../components/progress/WorkoutSuggest'
import VolumeAnalytics from '../components/progress/VolumeAnalytics'

const VIEWS = [
  { id: 'volume',    label: 'Volume' },
  { id: 'exercises', label: 'Exercises' },
  { id: 'feed',      label: 'Feed' },
  { id: 'suggest',   label: 'Suggest' },
]

// The tab you were on, kept while the app is open
let lastView = 'volume'

export default function LibraryPage() {
  const [activeView, setActiveView] = useState(lastView)
  const show = (id) => { lastView = id; setActiveView(id) }

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Header */}
      <div
        className="flex-shrink-0 px-4 pt-4 pb-3"
        style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}
      >
        <h2 className="text-xl font-bold text-gray-100 mb-3">Library</h2>

        <div className="flex bg-gray-800 rounded-xl p-1 gap-1">
          {VIEWS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => show(id)}
              className={`flex-1 py-2.5 rounded-lg text-sm font-medium transition-colors
                ${activeView === id
                  ? 'bg-green-600 text-white'
                  : 'text-gray-400 hover:text-gray-300'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto scroll-panel px-4 pb-6">
        {activeView === 'volume' && <VolumeAnalytics />}
        {activeView === 'exercises' && <ExerciseBrowser />}
        {activeView === 'feed' && <WorkoutFeed />}
        {activeView === 'suggest' && <WorkoutSuggest />}
      </div>
    </div>
  )
}
