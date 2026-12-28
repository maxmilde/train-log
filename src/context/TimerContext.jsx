import { createContext, useContext, useState, useCallback, useRef, useEffect } from 'react'
import { useInterval } from '../hooks/useInterval'
import { speak } from '../lib/speech'
import { PHASE, MODE, advanceClock } from '../lib/timerPhases'

const DEFAULTS = { workSecs: 40, restSecs: 20, rounds: 10, mode: MODE.INTERVALS }
const PRE_SECS = 5
const TICK_MS = 200
// A cue is only played if its phase started this recently. After the phone was locked
// for a while the timer jumps ahead silently instead of reading out everything it missed.
const CUE_WINDOW_MS = 1500

// The last settings used are kept on this device, so the timer opens the way you left it
const CONFIG_KEY = 'timer-config'
function cleanConfig(raw) {
  const secs = (v, fallback) => (Number.isFinite(Number(v)) && Number(v) >= 1 ? Math.round(Number(v)) : fallback)
  return {
    workSecs: secs(raw?.workSecs, DEFAULTS.workSecs),
    restSecs: secs(raw?.restSecs, DEFAULTS.restSecs),
    rounds: secs(raw?.rounds, DEFAULTS.rounds),
    mode: raw?.mode === MODE.EMOM ? MODE.EMOM : MODE.INTERVALS,
  }
}
function readConfig() {
  try { return cleanConfig(JSON.parse(localStorage.getItem(CONFIG_KEY))) } catch { return DEFAULTS }
}
function storeConfig(config) {
  try { localStorage.setItem(CONFIG_KEY, JSON.stringify(config)) } catch { /* private mode */ }
}

const IDLE_CLOCK = { phase: PHASE.IDLE, round: 1, endsAt: null, leftMs: null, running: false }

const TimerContext = createContext(null)

export function useTimer() {
  return useContext(TimerContext)
}

// iOS only plays sound that was started from a tap. The Start (and Resume) tap opens one
// audio output and says a silent word, which lets the later cues play on their own.
let audioCtx = null
function unlockAudio() {
  if (typeof window === 'undefined') return
  try {
    const AC = window.AudioContext || window.webkitAudioContext
    if (AC) {
      audioCtx = audioCtx ?? new AC()
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {})
    }
    if ('speechSynthesis' in window) {
      const silent = new SpeechSynthesisUtterance(' ')
      silent.volume = 0
      window.speechSynthesis.speak(silent)
    }
  } catch (e) {
    // no sound available: the timer still runs
  }
}

// Brief synthesized "next round" cue for EMOM transitions
function emomCue() {
  const ctx = audioCtx
  if (!ctx) return
  try {
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.connect(gain); gain.connect(ctx.destination)
    osc.type = 'sine'
    osc.frequency.value = 880
    gain.gain.setValueAtTime(0.001, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.4, ctx.currentTime + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18)
    osc.start()
    osc.stop(ctx.currentTime + 0.2)
  } catch (e) {
    // ignore — audio context not available
  }
}

export function TimerProvider({ children }) {
  const [config, setConfig] = useState(readConfig)
  // The timer runs on the clock, not on counted ticks: a running phase ends at `endsAt`
  // (a time of day), a paused one has `leftMs` to go. So it stays right when the phone
  // locks or the app is in the background, where ticks stop.
  const [clock, setClock]   = useState(IDLE_CLOCK)
  const [, setShownSecs]    = useState(0)   // re-renders once per displayed second
  const [pulse, setPulse]   = useState(0)   // bumps to flash on EMOM transition

  const clockRef  = useRef(clock)
  const configRef = useRef(config)
  clockRef.current  = clock
  configRef.current = config

  const applyClock = useCallback((next) => {
    clockRef.current = next
    setClock(next)
  }, [])

  const tick = useCallback(() => {
    let c = clockRef.current
    if (!c.running) return
    const now = Date.now()
    if (now < c.endsAt) {
      setShownSecs(Math.ceil((c.endsAt - now) / 1000))
      return
    }

    // One phase ended, or several if the phone was locked: walk forward to where we are
    const advanced = advanceClock(c, configRef.current, now)
    const { cue, phaseMs } = advanced
    c = advanced.clock
    applyClock(c)

    if (cue && c.running && now - (c.endsAt - phaseMs) < CUE_WINDOW_MS) {
      if (cue === 'emom') {
        emomCue()
        setPulse(p => p + 1)
      } else {
        speak(cue === 'work' ? 'Work' : 'Rest')
      }
    }
  }, [applyClock])

  useInterval(tick, clock.running ? TICK_MS : null)

  // While it runs: keep the screen on (a locked phone freezes the page and its sound),
  // and catch up the moment the app comes back to the foreground.
  useEffect(() => {
    if (!clock.running) return
    let lock = null
    let stopped = false
    const keepAwake = async () => {
      if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return
      if (lock && !lock.released) return
      try {
        const acquired = await navigator.wakeLock.request('screen')
        if (stopped) acquired.release().catch(() => {})
        else lock = acquired
      } catch (e) {
        // low battery or not supported: the timer still runs
      }
    }
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return
      keepAwake()
      tick()
    }
    keepAwake()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stopped = true
      document.removeEventListener('visibilitychange', onVisibility)
      lock?.release().catch(() => {})
    }
  }, [clock.running, tick])

  const start = useCallback(() => {
    unlockAudio()
    // 5-sec silent pre-countdown before the first round
    applyClock({ phase: PHASE.PRE, round: 1, endsAt: Date.now() + PRE_SECS * 1000, leftMs: null, running: true })
  }, [applyClock])

  const pauseResume = useCallback(() => {
    const c = clockRef.current
    if (c.phase === PHASE.IDLE || c.phase === PHASE.DONE) return
    if (c.running) {
      applyClock({ ...c, running: false, leftMs: Math.max(0, c.endsAt - Date.now()), endsAt: null })
    } else {
      unlockAudio()
      applyClock({ ...c, running: true, endsAt: Date.now() + (c.leftMs ?? 0), leftMs: null })
    }
  }, [applyClock])

  const reset = useCallback(() => {
    if (typeof window !== 'undefined') window.speechSynthesis?.cancel()
    applyClock(IDLE_CLOCK)
  }, [applyClock])

  // Update config; if user changes work/rest time mid-session,
  // also move the CURRENT phase's end by the difference so the change feels live.
  const updateConfig = useCallback((field, value) => {
    const v = field === 'mode'
      ? (value === MODE.EMOM ? MODE.EMOM : MODE.INTERVALS)
      : Math.max(1, Number(value) || 1)
    const old = configRef.current[field]
    const next = { ...configRef.current, [field]: v }
    configRef.current = next
    setConfig(next)
    storeConfig(next)

    const c = clockRef.current
    const deltaMs = (typeof v === 'number' && typeof old === 'number') ? (v - old) * 1000 : 0
    const livePhase = (field === 'workSecs' && c.phase === PHASE.WORK) ||
                      (field === 'restSecs' && c.phase === PHASE.REST)
    if (deltaMs === 0 || !livePhase) return
    // Never less than a second left, so shortening a phase can't skip it outright
    if (c.running) applyClock({ ...c, endsAt: Math.max(Date.now() + 1000, c.endsAt + deltaMs) })
    else applyClock({ ...c, leftMs: Math.max(1000, (c.leftMs ?? 0) + deltaMs) })
  }, [applyClock])

  // Load a whole preset at once (only offered while the timer isn't running)
  const applyConfig = useCallback((raw) => {
    const next = cleanConfig(raw)
    configRef.current = next
    setConfig(next)
    storeConfig(next)
  }, [])

  const { phase, running } = clock
  const remaining =
    phase === PHASE.IDLE ? config.workSecs
    : phase === PHASE.DONE ? 0
    : running ? Math.max(0, Math.ceil((clock.endsAt - Date.now()) / 1000))
    : Math.ceil((clock.leftMs ?? 0) / 1000)
  const isActive = phase === PHASE.WORK || phase === PHASE.REST || phase === PHASE.PRE

  return (
    <TimerContext.Provider value={{
      config, phase, remaining, currentRound: clock.round, running, isActive, pulse,
      start, pauseResume, reset, updateConfig, applyConfig,
      PHASE, MODE,
    }}>
      {children}
    </TimerContext.Provider>
  )
}
