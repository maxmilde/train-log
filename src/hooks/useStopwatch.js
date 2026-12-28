import { useState, useEffect, useCallback } from 'react'

// A session stopwatch for one day's Log, with pause. What's kept (on the phone) is when
// it last started running and the time banked before that, so it keeps counting through
// tab switches, a locked screen, or the app being closed, and stays put while paused.
//   clock = { runningSince: ms timestamp or null (paused), bankedMs }, or null (not started)
const storageKey = (date) => `stopwatch:${date}`

export function parseClock(raw) {
  if (!raw) return null
  // Older versions stored just the start time
  if (/^\d+$/.test(raw)) return Number(raw) > 0 ? { runningSince: Number(raw), bankedMs: 0 } : null
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    return {
      runningSince: Number(parsed.runningSince) > 0 ? Number(parsed.runningSince) : null,
      bankedMs: Number(parsed.bankedMs) > 0 ? Number(parsed.bankedMs) : 0,
    }
  } catch { return null }
}

export function elapsedMs(clock, now = Date.now()) {
  if (!clock) return 0
  return clock.bankedMs + (clock.runningSince ? Math.max(0, now - clock.runningSince) : 0)
}

function readClock(date) {
  try { return parseClock(localStorage.getItem(storageKey(date))) } catch { return null }
}

export function useStopwatch(date) {
  const [clock, setClock] = useState(() => readClock(date))

  const save = useCallback((next) => {
    try {
      if (next) localStorage.setItem(storageKey(date), JSON.stringify(next))
      else localStorage.removeItem(storageKey(date))
    } catch { /* private mode */ }
    setClock(next)
  }, [date])

  const start = useCallback(() => save({ runningSince: Date.now(), bankedMs: 0 }), [save])
  const discard = useCallback(() => save(null), [save])

  // Pausing banks the time so far; resuming counts on from there
  const pause = useCallback(() => {
    const current = readClock(date) ?? clock
    if (current?.runningSince) save({ runningSince: null, bankedMs: elapsedMs(current) })
  }, [date, clock, save])
  const resume = useCallback(() => {
    const current = readClock(date) ?? clock
    if (current && !current.runningSince) save({ runningSince: Date.now(), bankedMs: current.bankedMs })
  }, [date, clock, save])

  // Stops it and returns the session length in whole minutes (at least 1)
  const stop = useCallback(() => {
    const current = readClock(date) ?? clock
    save(null)
    return current ? Math.max(1, Math.round(elapsedMs(current) / 60000)) : null
  }, [date, clock, save])

  return {
    clock,
    active: !!clock,                              // started, running or paused
    paused: !!clock && !clock.runningSince,
    start, pause, resume, stop, discard,
  }
}

// The time as text, redrawn every second while it runs. Its own component so that only
// these few characters update, not the whole Log around them.
export function StopwatchClock({ clock }) {
  const [, setBeat] = useState(0)
  const runningSince = clock?.runningSince ?? null
  useEffect(() => {
    if (!runningSince) return
    const id = setInterval(() => setBeat(n => n + 1), 1000)
    return () => clearInterval(id)
  }, [runningSince])
  return formatClock(Math.floor(elapsedMs(clock) / 1000))
}

// 754 -> "12:34", 4500 -> "1:15:00"
export function formatClock(totalSecs) {
  const h = Math.floor(totalSecs / 3600)
  const m = Math.floor((totalSecs % 3600) / 60)
  const s = String(totalSecs % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}
