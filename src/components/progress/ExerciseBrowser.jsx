import { useState, useEffect, useCallback, useRef, useLayoutEffect } from 'react'
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { getExerciseCatalog, getExerciseHistory, renameExercise, deleteExerciseByName } from '../../lib/db'
import { useMuscles } from '../../context/MuscleContext'
import { MUSCLE_GROUPS, LEVELS, LEVEL_LABEL } from '../../lib/muscles'
import { formatSeconds, formatDay } from '../../lib/utils'
import MuscleEditor from '../muscles/MuscleEditor'
import Modal from '../workout/Modal'
import ActionMenu from '../workout/ActionMenu'
import ExerciseHistory from './ExerciseHistory'
import ComplexLibrary from './ComplexLibrary'

const GROUP_LABEL = Object.fromEntries(MUSCLE_GROUPS.map(g => [g.id, g.label]))

// One-line muscle summary: "Glutes, Hamstrings · 2nd Lower back · …"
function MuscleLine({ classification }) {
  if (!classification) {
    return <span className="text-[10px] text-yellow-600 bg-yellow-950/40 border border-yellow-900/50 rounded px-1.5 py-0.5">No muscles set</span>
  }
  if (classification.chain) {
    return (
      <span className="text-[11px] text-gray-400">
        One rep counts as{' '}
        {classification.chain.map(p => (p.reps > 1 ? `${p.reps} ${p.name}` : p.name)).join(' + ')}
      </span>
    )
  }
  if (classification.notCounted) {
    return <span className="text-[10px] text-purple-300 bg-purple-950/40 border border-purple-900/50 rounded px-1.5 py-0.5">Combo, not counted</span>
  }
  const parts = LEVELS
    .filter(level => classification[level].length > 0)
    .map(level => ({ level, names: classification[level].map(id => GROUP_LABEL[id]).join(', ') }))
  return (
    <span className="text-[11px] text-gray-400">
      {parts.map((p, i) => (
        <span key={p.level}>
          {i > 0 && <span className="text-gray-600"> · </span>}
          {i > 0 && <span className="text-gray-500">{LEVEL_LABEL[p.level]} </span>}
          <span className={i === 0 ? 'text-gray-300' : ''}>{p.names}</span>
        </span>
      ))}
    </span>
  )
}

const usageLine = (item) => [
  `${item.sessions} session${item.sessions !== 1 ? 's' : ''}`,
  item.totalReps > 0 && `${item.totalReps} reps`,
  item.totalSeconds > 0 && `${formatSeconds(item.totalSeconds)} total time`,
  item.lastDate && `last ${formatDay(item.lastDate)}`,
].filter(Boolean).join(' · ')

const SORTS = [
  { id: 'az',     label: 'A–Z' },
  { id: 'recent', label: 'Recent' },
  { id: 'most',   label: 'Most done' },
]

const MODES = [
  { id: 'exercises', label: 'Exercises' },
  { id: 'complexes', label: 'Complexes' },
]

// The Library's Exercises tab: every exercise you've logged (search, sort), and each
// one's own page with its bests, progress and history. Complexes have their own list,
// which also holds the old chains that were logged as one exercise.
export default function ExerciseBrowser() {
  const { user } = useAuth()
  const { lookup } = useMuscles()
  const [items, setItems] = useState(null)
  const [mode, setMode] = useState('exercises')
  const [sortId, setSortId] = useState('az')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(null)   // exercise name whose page is open

  const load = useCallback(async () => {
    if (!user) return
    try {
      setItems(await getExerciseCatalog(user.id))
    } catch (e) {
      console.error('Exercises load:', e)
      setItems(prev => prev ?? [])
    }
  }, [user])
  useEffect(() => { load() }, [load])

  // Opening an exercise starts at the top; coming back returns to where the list was
  const rootRef = useRef(null)
  const listScroll = useRef(0)
  const scroller = () => rootRef.current?.closest('.scroll-panel')
  function open(name) {
    listScroll.current = scroller()?.scrollTop ?? 0
    setSelected(name)
  }
  useLayoutEffect(() => {
    const el = scroller()
    if (el) el.scrollTop = selected ? 0 : listScroll.current
  }, [selected])

  if (!items) {
    return (
      <div className="flex justify-center py-12">
        <div className="animate-spin h-6 w-6 rounded-full border-2 border-green-500 border-t-transparent" />
      </div>
    )
  }

  if (selected) {
    return (
      <div ref={rootRef}>
        <ExerciseDetail
          name={selected}
          item={items.find(i => i.name === selected)}
          existingNames={items.map(i => i.name)}
          onBack={() => setSelected(null)}
          onRenamed={async (newName) => { await load(); setSelected(newName) }}
          onDeleted={async () => { await load(); setSelected(null) }}
        />
      </div>
    )
  }

  // Chains logged as one exercise ("Clean-Squat") are listed with the complexes
  const isChain = (item) => !!lookup(item.name)?.chain
  const chains = items.filter(isChain)
  const plain = items.filter(i => !isChain(i))
  const q = query.trim().toLowerCase()
  const shown = (q ? plain.filter(i => i.name.toLowerCase().includes(q)) : [...plain]).sort((a, b) => {
    if (sortId === 'recent') return (b.lastDate ?? '').localeCompare(a.lastDate ?? '') || a.name.localeCompare(b.name)
    if (sortId === 'most') return b.sessions - a.sessions || a.name.localeCompare(b.name)
    return a.name.localeCompare(b.name)
  })

  return (
    <div ref={rootRef} className="space-y-3">
      <div className="flex bg-gray-800 rounded-lg p-1 gap-1">
        {MODES.map(m => (
          <button
            key={m.id}
            type="button"
            onClick={() => setMode(m.id)}
            className={`flex-1 py-2 rounded-md text-xs font-medium transition-colors
              ${mode === m.id ? 'bg-green-600 text-white' : 'text-gray-400 active:text-gray-200'}`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {mode === 'complexes' ? (
        <ComplexLibrary
          chains={chains.map(item => ({ ...item, parts: lookup(item.name).chain, usage: usageLine(item) }))}
          onOpenChain={open}
        />
      ) : items.length === 0 ? (
        <p className="text-gray-600 text-sm text-center py-12">No exercises logged yet</p>
      ) : (
        <>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
              <input
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder={`Search ${plain.length} exercises…`}
                className="w-full rounded-lg bg-gray-800 border border-gray-700 pl-9 pr-9 py-2.5
                           text-base text-gray-100 placeholder-gray-600
                           focus:outline-none focus:border-green-500"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-1 top-1/2 -translate-y-1/2 p-2 text-gray-500 active:text-gray-300"
                  aria-label="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          <div className="flex bg-gray-800 rounded-lg p-1 gap-1">
            {SORTS.map(s => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSortId(s.id)}
                className={`flex-1 py-1.5 rounded-md text-xs font-medium transition-colors
                  ${sortId === s.id ? 'bg-gray-600 text-white' : 'text-gray-400 active:text-gray-200'}`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {shown.length === 0 && (
            <p className="text-gray-600 text-sm text-center py-8">No exercises matching “{query.trim()}”</p>
          )}

          <div className="space-y-2">
            {shown.map(item => (
              <button
                key={item.name}
                type="button"
                onClick={() => open(item.name)}
                className="w-full text-left bg-gray-800 rounded-xl px-4 py-3 flex items-center gap-3
                           active:bg-gray-700 transition-colors"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-100 truncate">{item.name}</p>
                  <p className="text-[11px] text-gray-500 mt-0.5">{usageLine(item)}</p>
                </div>
                <ChevronRight size={16} className="text-gray-600 flex-shrink-0" />
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

// One exercise's page: what it is (muscles, weights), its bests, progress and history,
// and the rarely needed actions (muscles, rename, delete) behind a menu.
function ExerciseDetail({ name, item, existingNames, onBack, onRenamed, onDeleted }) {
  const { user } = useAuth()
  const { lookup, refresh: refreshMuscles } = useMuscles()
  const [history, setHistory] = useState(null)
  const [editingMuscles, setEditingMuscles] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [newName, setNewName] = useState(name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const classification = lookup(name)

  useEffect(() => {
    if (!user) return
    let cancelled = false
    setHistory(null)
    getExerciseHistory(user.id, name)
      .then(h => { if (!cancelled) setHistory(h) })
      .catch(e => { console.error('Exercise history:', e); if (!cancelled) setHistory([]) })
    return () => { cancelled = true }
  }, [user, name])

  async function saveRename() {
    const target = newName.replace(/\s+/g, ' ').trim()
    if (!target || target === name) { setRenaming(false); return }
    if (existingNames.includes(target) &&
        !window.confirm(`"${target}" already exists. Merge "${name}" into it? Their histories are combined.`)) return
    setBusy(true)
    setError(null)
    try {
      await renameExercise(user.id, name, target)
      refreshMuscles().catch(e => console.error('Refresh muscle tags:', e))
      setRenaming(false)
      await onRenamed(target)
    } catch (e) {
      setError(`Couldn't rename: ${e.message}`)
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete() {
    if (!window.confirm(
      `Delete "${name}" and ALL its history? This removes every set you've logged for it and cannot be undone.`
    )) return
    setBusy(true)
    try {
      await deleteExerciseByName(user.id, name)
      refreshMuscles().catch(e => console.error('Refresh muscle tags:', e))
      await onDeleted()
    } catch (e) {
      setError(`Couldn't delete: ${e.message}`)
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1 -ml-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] pr-2 flex items-center gap-0.5 text-green-400 text-sm active:text-green-300 flex-shrink-0"
        >
          <ChevronLeft size={18} />
          Exercises
        </button>
        <span className="flex-1" />
        <ActionMenu
          label="Exercise options"
          items={[
            !classification?.chain && { label: 'Set muscles', onClick: () => setEditingMuscles(true) },
            { label: 'Rename or merge', onClick: () => { setNewName(name); setRenaming(true) } },
            { label: 'Delete with all its history', danger: true, onClick: handleDelete },
          ]}
        />
      </div>

      <div className="bg-gray-800 rounded-2xl px-4 py-3 space-y-1.5">
        <h3 className="text-lg font-bold text-gray-100 break-words">{name}</h3>
        {item && <p className="text-xs text-gray-500">{usageLine(item)}</p>}
        <div><MuscleLine classification={classification} /></div>
        {item?.configs.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-0.5">
            {item.configs.map(c => (
              <span key={c} className="text-[10px] bg-gray-700 text-gray-400 rounded px-1.5 py-0.5">{c}</span>
            ))}
          </div>
        )}
      </div>

      {error && (
        <p className="text-xs text-red-300 bg-red-950 border border-red-900 rounded-xl px-3 py-2">{error}</p>
      )}

      {history === null ? (
        <div className="flex justify-center py-8">
          <div className="animate-spin h-6 w-6 rounded-full border-2 border-green-500 border-t-transparent" />
        </div>
      ) : (
        <ExerciseHistory history={history} />
      )}

      {editingMuscles && <MuscleEditor name={name} onClose={() => setEditingMuscles(false)} />}
      {renaming && (
        <Modal title="Rename exercise" onClose={() => setRenaming(false)}>
          <div className="p-4 space-y-3">
            <input
              type="text"
              value={newName}
              autoFocus
              onChange={e => setNewName(e.target.value)}
              className="w-full rounded-lg bg-gray-800 border border-gray-700 px-3 py-2.5
                         text-base text-gray-100 focus:outline-none focus:border-green-500"
            />
            <button
              type="button"
              disabled={busy || !newName.trim()}
              onClick={saveRename}
              className="w-full py-2.5 rounded-lg bg-green-600 text-white text-sm font-semibold
                         active:bg-green-500 disabled:opacity-50"
            >
              {busy ? 'Saving…' : 'Save'}
            </button>
            <p className="text-[11px] text-gray-500">
              Renames it everywhere it was logged. Using the name of another exercise merges the two.
            </p>
          </div>
        </Modal>
      )}
    </div>
  )
}
