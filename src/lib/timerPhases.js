// The interval timer's phases and the order they follow each other in.

export const PHASE = { IDLE: 'idle', PRE: 'pre', WORK: 'work', REST: 'rest', DONE: 'done' }
export const MODE  = { INTERVALS: 'intervals', EMOM: 'emom' }

// What follows the phase that just ended: { phase, round, secs, cue }
// (cue: 'work' | 'rest' are spoken, 'emom' is a beep, null is silent)
export function nextPhase(phase, round, cfg) {
  if (phase === PHASE.PRE) {
    return { phase: PHASE.WORK, round: 1, secs: cfg.workSecs, cue: 'work' }
  }
  if (phase === PHASE.WORK && cfg.mode !== MODE.EMOM) {
    return { phase: PHASE.REST, round, secs: cfg.restSecs, cue: 'rest' }
  }
  // End of a round: an EMOM minute, or the rest after a work interval
  if (round + 1 > cfg.rounds) return { phase: PHASE.DONE, round, secs: 0, cue: null }
  return {
    phase: PHASE.WORK,
    round: round + 1,
    secs: cfg.workSecs,
    cue: cfg.mode === MODE.EMOM ? 'emom' : 'work',
  }
}

// Where a running timer stands at time `now`, given the phase it was last seen in.
// One phase may have ended, or many (the phone was locked): walk forward through them.
// clock: { phase, round, endsAt, running }. Returns { clock, cue, phaseMs } where cue
// belongs to the phase landed in and phaseMs is that phase's full length.
export function advanceClock(clock, cfg, now) {
  let c = clock
  let cue = null
  let phaseMs = 0
  while (c.running && now >= c.endsAt) {
    const next = nextPhase(c.phase, c.round, cfg)
    if (next.phase === PHASE.DONE) {
      return { clock: { phase: PHASE.DONE, round: c.round, endsAt: null, leftMs: 0, running: false }, cue: null, phaseMs: 0 }
    }
    phaseMs = next.secs * 1000
    c = { ...c, phase: next.phase, round: next.round, endsAt: c.endsAt + phaseMs }
    cue = next.cue
  }
  return { clock: c, cue, phaseMs }
}
