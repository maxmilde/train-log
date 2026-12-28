import { useState, useEffect, useCallback } from 'react'

// A session stopwatch for one day's Log. Only the start time is kept (on the phone), so
// it keeps counting through tab switches, a locked screen, or the app being closed.
const storageKey = (date) => `stopwatch:${date}`

function readStart(date) {
  try {
    const t = Number(localStorage.getItem(storageKey(date)))
    return t > 0 ? t : null
  } catch { return null }
}

export function useStopwatch(date) {
  const [startedAt, setStartedAt] = useState(() => readStart(date))

  const start = useCallback(() => {
    const now = Date.now()
    try { localStorage.setItem(storageKey(date), String(now)) } catch { /* private mode */ }
    setStartedAt(now)
  }, [date])

  const discard = useCallback(() => {
    try { localStorage.removeItem(storageKey(date)) } catch { /* private mode */ }
    setStartedAt(null)
  }, [date])

  // Stops it and returns the session length in whole minutes (at least 1)
  const stop = useCallback(() => {
    const began = readStart(date) ?? startedAt
    discard()
    return began ? Math.max(1, Math.round((Date.now() - began) / 60000)) : null
  }, [date, startedAt, discard])

  return { startedAt, running: !!startedAt, start, stop, discard }
}

// The running time as text, redrawn every second. Its own component so that only these
// few characters update, not the whole Log around them.
export function StopwatchClock({ startedAt }) {
  const [, setBeat] = useState(0)
  useEffect(() => {
    if (!startedAt) return
    const id = setInterval(() => setBeat(n => n + 1), 1000)
    return () => clearInterval(id)
  }, [startedAt])
  return formatClock(startedAt ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : 0)
}

// 754 -> "12:34", 4500 -> "1:15:00"
export function formatClock(totalSecs) {
  const h = Math.floor(totalSecs / 3600)
  const m = Math.floor((totalSecs % 3600) / 60)
  const s = String(totalSecs % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}
